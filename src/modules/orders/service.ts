// From a closed deal to an order: Accounts uploads the bank's list of payments received, the salesperson claims the ones that belong to
// their won deals, and the first claim on a deal creates its order. The customer is told, Production and Support see the order, and the
// salesperson gets a welcome call to make. Later stages (BOM, design approval, manufacturing, dispatch) build on the same order.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { localDateString, inr } from '../../lib/time.ts';
import { parseTable, excelSerialToDate } from '../../lib/tabular.ts';
import { scopeFor, deptCode, isExecutive } from '../../lib/scope.ts';
import { sendWhatsApp, waLink, waNumber } from '../../lib/whatsapp.ts';
import type { Employee } from '../people/model.ts';
import { isAccounts } from '../money/service.ts';
import { createTask } from '../tasks/service.ts';
import { winDeal } from '../sales/service.ts';

// ---------- who may do what ----------
const SEES_ALL = new Set(['PRD', 'SUP', 'ACC']); const SALES = new Set(['SAL', 'PRE']);
/** Orders are open to Sales (their own and their team's), Production, Support, Accounts and the people who run the company. */
export function canSeeOrders(app: App, u: Employee): boolean { const c = deptCode(app.db, u); return isExecutive(u) || SEES_ALL.has(c) || SALES.has(c); }
export const seesAllOrders = (app: App, u: Employee): boolean => isExecutive(u) || SEES_ALL.has(deptCode(app.db, u));
export const canUpload = (app: App, u: Employee): boolean => isAccounts(app, u);
export const canClaim = (app: App, u: Employee): boolean => isExecutive(u) || SALES.has(deptCode(app.db, u));
function owners(app: App, u: Employee): Set<string> | null { return seesAllOrders(app, u) ? null : scopeFor(app.db, u).people; }

// ---------- step 2: the bank's list of payments ----------
export interface Payment { id: string; batch_id: string; paid_on: string; amount: number; mode: string; reference: string; payer: string; description: string; status: 'unclaimed' | 'part' | 'claimed' | 'ignored'; claimed_amount: number; ignore_reason: string; created_at: string; left: number }
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const COLS = { date: ['valuedate', 'transactiondate', 'txndate', 'trandate', 'date', 'postingdate'], ref: ['instrumentsid', 'instrumentid', 'chequeno', 'chqno', 'refno', 'referenceno', 'reference', 'utr', 'transactionid'], desc: ['description', 'narration', 'particulars', 'remarks', 'transactionremarks', 'details'], credit: ['creditamountinr', 'creditamount', 'credit', 'deposit', 'depositamt', 'cr', 'amountreceived', 'amount'], payer: ['payer', 'party', 'customer', 'receivedfrom', 'name'], mode: ['mode', 'paymentmode', 'type'] };
const MODES = ['NEFT', 'RTGS', 'IMPS', 'UPI', 'INFT', 'CHQ', 'CHEQUE', 'CASH', 'CLG', 'ACH', 'NACH', 'BIL'];
function isoDate(v: string): string {
  const s = v.trim(); if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  let m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/.exec(s); if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = /^(\d{1,2})[\s\-\/]([A-Za-z]{3})[A-Za-z]*[\s\-\/,]+(\d{2,4})/.exec(s); if (m) { const i = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase()); if (i >= 0) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(i + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToDate(Number(s));
  return '';
}
const money = (v: string): number => { const n = Number((v || '').replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : 0; };
/** Read the way of paying, the bank reference and the payer's name out of a bank narration such as "NEFT-YESIG63…-DEEPA JEWELLERS LIMITED-…" or "MMT/IMPS/6335…/0/PRAKASHJEW/Bank of Baroda". */
export function readNarration(desc: string): { mode: string; reference: string; payer: string } {
  const parts = desc.split(/[\/\-|]+/).map((p) => p.trim()).filter(Boolean); const up = parts.map((p) => p.toUpperCase());
  const mode = MODES.find((m) => up.some((p) => p === m || p.startsWith(`${m} `))) || '';
  const isRef = (p: string): boolean => p.replace(/\s/g, '').length >= 8 && (p.match(/\d/g) || []).length >= 5 && !/\s/.test(p.trim());
  const ri = parts.findIndex(isRef); const reference = ri >= 0 ? parts[ri] : '';
  const named = (p: string): boolean => /[A-Za-z]{3}/.test(p) && (p.match(/\d/g) || []).length <= 2 && !MODES.includes(p.toUpperCase()) && !/^(MMT|INF|OTHER|INTERNA.*|TRANSFER|TRF|BY|TO|FROM)$/i.test(p);
  const payer = parts.slice(ri + 1).find(named) || parts.find(named) || '';
  return { mode: mode === 'INFT' ? 'Bank transfer' : mode === 'CHQ' || mode === 'CLG' ? 'Cheque' : mode, reference, payer: payer.replace(/\s+/g, ' ') };
}
export interface UploadResult { added: number; duplicates: number; skipped: number; total: number; amount: number; batch: string }
/** Load a bank statement or Accounts' own sheet. Only money coming in is taken; a row already loaded is skipped. */
export function uploadPayments(app: App, actor: Employee, filename: string, buf: Buffer): UploadResult {
  if (!canUpload(app, actor)) throw new HttpError(403, 'Only Accounts can upload the payments sheet.');
  const t = parseTable(filename, buf); const all = [t.headers, ...t.rows];
  // A bank's file often has a few lines above the table: find the line that holds the column names.
  const hi = all.slice(0, 40).findIndex((r) => { const n = r.map(norm); return n.some((h) => COLS.date.includes(h)) && n.some((h) => COLS.credit.includes(h)); });
  if (hi < 0) throw new HttpError(400, 'This file has no column for the date and the amount received. It needs columns such as Value Date, Description and Credit Amount.');
  const head = all[hi].map(norm); const col = (k: keyof typeof COLS): number => { for (const a of COLS[k]) { const i = head.indexOf(a); if (i >= 0) return i; } return -1; };
  const ci = { date: col('date'), ref: col('ref'), desc: col('desc'), credit: col('credit'), payer: col('payer'), mode: col('mode') };
  const batch = app.db.nextId('PB'); const at = new Date().toISOString(); const out: UploadResult = { added: 0, duplicates: 0, skipped: 0, total: 0, amount: 0, batch };
  for (const r of all.slice(hi + 1)) {
    if (!r.some((c) => (c || '').trim())) continue; out.total++;
    const date = isoDate(r[ci.date] || ''); const amount = money(r[ci.credit] || ''); if (!date || amount <= 0) { out.skipped++; continue; }
    const desc = (ci.desc >= 0 ? r[ci.desc] || '' : '').replace(/\s+/g, ' ').trim(); const read = readNarration(desc);
    const reference = ((ci.ref >= 0 ? r[ci.ref] || '' : '').trim() || read.reference).slice(0, 80); const payer = ((ci.payer >= 0 ? r[ci.payer] || '' : '').trim() || read.payer).slice(0, 120); const mode = ((ci.mode >= 0 ? r[ci.mode] || '' : '').trim() || read.mode).slice(0, 30);
    const key = `${date}|${amount.toFixed(2)}|${norm(reference || desc)}`;
    if (app.db.get('SELECT id FROM payments_received WHERE dedupe_key = ?', [key])) { out.duplicates++; continue; }
    app.db.run('INSERT INTO payments_received (id, batch_id, paid_on, amount, mode, reference, payer, description, dedupe_key, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [app.db.nextId('PAY'), batch, date, amount, mode, reference, payer, desc.slice(0, 400), key, actor.id, at]);
    out.added++; out.amount += amount;
  }
  audit(app.db, { entity: 'payments_upload', entityId: batch, action: 'uploaded', after: { file: filename, added: out.added, duplicates: out.duplicates, skipped: out.skipped }, actorId: actor.id });
  if (out.added) for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'SAL' AND e.status = 'active'")) app.notify.send({ employeeId: e.id, title: `${out.added} new payment${out.added === 1 ? '' : 's'} to claim`, body: `${inr(out.amount)} received. Claim the ones that belong to your deals.`, link: '/orders/payments', kind: 'info', email: false });
  return out;
}
const PAY = "SELECT p.*, ROUND(p.amount - p.claimed_amount, 2) AS left FROM payments_received p";
export function listPayments(app: App, f: { status?: 'open' | 'claimed' | 'ignored' | 'all'; q?: string } = {}): Payment[] {
  const where: string[] = []; const p: (string | number)[] = [];
  if (!f.status || f.status === 'open') where.push("p.status IN ('unclaimed', 'part')"); else if (f.status !== 'all') where.push('p.status = ?'), p.push(f.status);
  if (f.q) { where.push('(p.payer LIKE ? OR p.description LIKE ? OR p.reference LIKE ?)'); p.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  return app.db.all<Payment>(`${PAY} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.paid_on DESC, p.id DESC LIMIT 500`, p);
}
export const getPayment = (app: App, id: string): Payment | undefined => app.db.get<Payment>(`${PAY} WHERE p.id = ?`, [id]);
export function paymentTotals(app: App): { open: number; openAmount: number } { const r = app.db.get<{ n: number; v: number }>("SELECT COUNT(*) AS n, COALESCE(SUM(amount - claimed_amount), 0) AS v FROM payments_received WHERE status IN ('unclaimed', 'part')"); return { open: r?.n || 0, openAmount: r?.v || 0 }; }
/** A payment that is not for a deal (a refund, a loan, a transfer between the company's own accounts) is set aside by Accounts so nobody claims it. */
export function ignorePayment(app: App, actor: Employee, id: string, reason: string): void {
  if (!canUpload(app, actor)) throw new HttpError(403, 'Only Accounts can set a payment aside.'); const p = getPayment(app, id); if (!p) throw new HttpError(404, 'That payment is not on record.');
  if (p.claimed_amount > 0) throw new HttpError(409, 'Part of this payment is already claimed. Undo the claim first.'); if (reason.trim().length < 3) throw new HttpError(400, 'Say why this is not a customer payment.');
  app.db.run("UPDATE payments_received SET status = 'ignored', ignore_reason = ? WHERE id = ?", [reason.trim(), id]); audit(app.db, { entity: 'payment_received', entityId: id, action: 'set_aside', after: { reason }, actorId: actor.id });
}
export function restorePayment(app: App, actor: Employee, id: string): void { if (!canUpload(app, actor)) throw new HttpError(403, 'Only Accounts can do this.'); app.db.run("UPDATE payments_received SET status = 'unclaimed', ignore_reason = '' WHERE id = ? AND status = 'ignored'", [id]); }

// ---------- step 3: the salesperson claims ----------
// The bank does not say who paid, so the salesperson says it: which customer, and which of that customer's unpaid estimates the money is for.
export interface ClaimCustomer { id: string; name: string; city: string; estimates: number; likely: number }
export interface UnpaidEstimate { id: string; number: string; version: number; estimate_date: string; subject: string; status: string; total: number; paid: number; balance: number; deal_id: string; deal_title: string; deal_stage: string; owner: string; customer_id: string; customer: string }
const UNPAID = `SELECT e.id, e.number, e.version, e.estimate_date, e.subject, e.status, e.total, e.deal_id, e.customer_id, c.name AS customer, d.title AS deal_title, d.stage AS deal_stage, w.full_name AS owner,
  COALESCE((SELECT SUM(amount) FROM payment_claims pc WHERE pc.estimate_id = e.id AND pc.undone_at IS NULL), 0) AS paid, 0 AS balance
  FROM estimates e JOIN deals d ON d.id = e.deal_id JOIN customers c ON c.id = e.customer_id JOIN employees w ON w.id = d.owner_id
  WHERE e.status IN ('final', 'sent', 'accepted') AND d.stage <> 'lost' AND e.total > 0`;
function unpaid(app: App, u: Employee, extra = '', params: string[] = []): UnpaidEstimate[] {
  const own = isExecutive(u) ? null : scopeFor(app.db, u).people; const who = own ? ` AND d.owner_id IN (${[...own].map(() => '?').join(',')})` : '';
  return app.db.all<UnpaidEstimate>(`${UNPAID}${who}${extra} ORDER BY e.estimate_date DESC, e.version DESC LIMIT 600`, [...(own ? [...own] : []), ...params]).map((e) => ({ ...e, balance: Math.round((e.total - e.paid) * 100) / 100 })).filter((e) => e.balance > 0.5);
}
/** The estimates of one customer that are not fully paid, newest first: what the salesperson scrolls through when claiming. */
export const unpaidEstimates = (app: App, u: Employee, customerId: string): UnpaidEstimate[] => unpaid(app, u, ' AND e.customer_id = ?', [customerId]);
/** Customers who have an unpaid estimate with this person (or their team), the ones whose name looks like the payer first. */
export function claimCustomers(app: App, u: Employee, payer = ''): ClaimCustomer[] {
  const by = new Map<string, ClaimCustomer>(); const p = norm(payer);
  for (const e of unpaid(app, u)) { const c = by.get(e.customer_id) || { id: e.customer_id, name: e.customer, city: '', estimates: 0, likely: 0 }; c.estimates++; by.set(e.customer_id, c); }
  for (const c of by.values()) { const n = norm(c.name); const head = Math.min(8, n.length, p.length); c.likely = p.length >= 4 && n.length >= 4 && (n.includes(p) || p.includes(n) || (head >= 6 && n.slice(0, head) === p.slice(0, head))) ? 1 : 0; }
  return [...by.values()].sort((a, b) => b.likely - a.likely || a.name.localeCompare(b.name));
}
/**
 * Claim a payment for one estimate. When the customer has more than one unpaid estimate the salesperson must confirm the choice
 * (confirmed: true); with only one there is nothing to confirm. A deal that is still open is closed as won by the claim.
 */
export function claimPayment(app: App, actor: Employee, paymentId: string, input: { estimateId: string; amount?: number; note?: string; confirmed?: boolean }): { order: Order; created: boolean; pending: Promise<void> } {
  if (!canClaim(app, actor)) throw new HttpError(403, 'Payments are claimed by the sales team.');
  const p = getPayment(app, paymentId); if (!p) throw new HttpError(404, 'That payment is not on record.');
  if (p.status === 'ignored') throw new HttpError(409, 'Accounts has set this payment aside.'); if (p.left <= 0) throw new HttpError(409, 'This payment is already fully claimed.');
  const est = unpaid(app, actor, ' AND e.id = ?', [input.estimateId || ''])[0]; if (!est) throw new HttpError(400, 'Choose the customer and one of their unpaid estimates.');
  const others = unpaidEstimates(app, actor, est.customer_id).length;
  if (others > 1 && !input.confirmed) throw new HttpError(409, `${est.customer} has ${others} unpaid estimates. Tick the box to confirm that ${est.number} is the one this payment is for.`);
  const amount = Math.round((input.amount ?? Math.min(p.left, est.balance)) * 100) / 100; if (!(amount > 0)) throw new HttpError(400, 'Enter the amount that belongs to this estimate.');
  if (amount > p.left + 0.005) throw new HttpError(400, `Only ${inr(p.left)} of this payment is left to claim.`);
  // Money received closes the deal: the payment is the advance the Won step asks for. A discount still waiting for approval stops it.
  if (est.deal_stage !== 'won') { app.db.run('UPDATE deals SET po_received = 1 WHERE id = ?', [est.deal_id]); winDeal(app, actor, est.deal_id); }
  const at = new Date().toISOString(); let order = orderOfDeal(app, est.deal_id); const created = !order;
  if (!order) order = createOrder(app, actor, est.deal_id, est.id);
  const claimed = Math.round((p.claimed_amount + amount) * 100) / 100;
  app.db.run('INSERT INTO payment_claims (id, payment_id, deal_id, order_id, estimate_id, amount, note, claimed_by, claimed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [app.db.nextId('PC'), p.id, est.deal_id, order.id, est.id, amount, (input.note || '').trim().slice(0, 300), actor.id, at]);
  app.db.run('UPDATE payments_received SET claimed_amount = ?, status = ?, payer = CASE WHEN payer = \'\' THEN ? ELSE payer END WHERE id = ?', [claimed, claimed >= p.amount - 0.005 ? 'claimed' : 'part', est.customer, p.id]);
  audit(app.db, { entity: 'order', entityId: order.id, action: 'payment_claimed', after: { payment: p.id, amount, estimate: est.number, customer: est.customer }, actorId: actor.id });
  for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'ACC' AND e.status = 'active'")) if (e.id !== actor.id) app.notify.send({ employeeId: e.id, title: `${actor.full_name} claimed ${inr(amount)}`, body: `${est.customer}, estimate ${est.number}, payment of ${p.paid_on}. Order ${order.id}.`, link: `/orders/${order.id}`, kind: 'info', email: false });
  return { order: getOrder(app, order.id)!, created, pending: created ? announceOrder(app, actor, order.id) : Promise.resolve() };
}
/** Accounts or an executive can undo a wrong claim; the money goes back to the list for the right person to claim. The order stays. */
export function undoClaim(app: App, actor: Employee, claimId: string, reason: string): void {
  if (!canUpload(app, actor)) throw new HttpError(403, 'Only Accounts can undo a claim.'); if (reason.trim().length < 3) throw new HttpError(400, 'Say why the claim is wrong.');
  const c = app.db.get<{ id: string; payment_id: string; amount: number; order_id: string; claimed_by: string; undone_at: string | null }>('SELECT * FROM payment_claims WHERE id = ?', [claimId]); if (!c || c.undone_at) throw new HttpError(404, 'That claim is not on record.');
  const p = getPayment(app, c.payment_id)!; const claimed = Math.max(0, Math.round((p.claimed_amount - c.amount) * 100) / 100);
  app.db.run('UPDATE payment_claims SET undone_at = ?, undone_by = ?, undo_reason = ? WHERE id = ?', [new Date().toISOString(), actor.id, reason.trim(), claimId]);
  app.db.run('UPDATE payments_received SET claimed_amount = ?, status = ? WHERE id = ?', [claimed, claimed > 0 ? 'part' : 'unclaimed', p.id]);
  audit(app.db, { entity: 'order', entityId: c.order_id, action: 'claim_undone', after: { payment: p.id, amount: c.amount, reason }, actorId: actor.id });
  if (c.claimed_by !== actor.id) app.notify.send({ employeeId: c.claimed_by, title: `Your claim of ${inr(c.amount)} was undone`, body: reason.trim(), link: `/orders/${c.order_id}`, kind: 'warn', email: false });
}

// ---------- step 4 and 5: the order ----------
export const ORDER_STAGES = ['placed', 'design', 'production', 'ready', 'dispatched', 'delivered', 'closed'] as const; export type OrderStage = typeof ORDER_STAGES[number];
export const STAGE_NAME: Record<OrderStage, string> = { placed: 'Order placed', design: 'Design approval', production: 'In production', ready: 'Ready to dispatch', dispatched: 'Dispatched', delivered: 'Delivered', closed: 'Closed' };
export interface Order { id: string; deal_id: string; customer_id: string; owner_id: string; value: number; stage: OrderStage; welcome_call_at: string | null; welcome_call_by: string | null; welcome_task_id: string | null; notes: string; created_at: string; updated_at: string;
  customer: string; contact_name: string; phone: string; email: string; city: string; owner: string; deal_title: string; received: number; balance: number; caller: string | null; estimate_id: string | null; estimate_number: string | null }
export interface OrderLine { id: number; name: string; qty: number; unit: string; price: number }
const ORD = `SELECT o.*, c.name AS customer, c.contact_name, c.phone, c.email, c.city, e.full_name AS owner, d.title AS deal_title, w.full_name AS caller, (SELECT number FROM estimates x WHERE x.id = o.estimate_id) AS estimate_number,
  COALESCE((SELECT SUM(amount) FROM payment_claims pc WHERE pc.order_id = o.id AND pc.undone_at IS NULL), 0) AS received, 0 AS balance
  FROM orders o JOIN customers c ON c.id = o.customer_id JOIN employees e ON e.id = o.owner_id JOIN deals d ON d.id = o.deal_id LEFT JOIN employees w ON w.id = o.welcome_call_by`;
const fill = (o: Order | undefined): Order | undefined => { if (o) { o.stage = liveStage(o); o.balance = Math.max(0, Math.round((o.value - o.received) * 100) / 100); } return o; };
let stageOf: (o: Order) => OrderStage = (o) => o.stage; const liveStage = (o: Order): OrderStage => stageOf(o);
export const getOrder = (app: App, id: string): Order | undefined => { bind(app); return fill(app.db.get<Order>(`${ORD} WHERE o.id = ?`, [id])); };
export const orderOfDeal = (app: App, dealId: string): Order | undefined => { bind(app); return fill(app.db.get<Order>(`${ORD} WHERE o.deal_id = ?`, [dealId])); };
/** Until the later steps are built on the order itself, its stage follows its production jobs: the least advanced job decides. */
function bind(app: App): void {
  stageOf = (o) => {
    if (o.stage === 'closed') return 'closed'; const own = ORDER_STAGES.indexOf(o.stage); const jobs = app.db.all<{ stage: string }>("SELECT stage FROM work_orders WHERE order_id = ? AND kind = 'order'", [o.id]); if (!jobs.length) return o.stage;
    const rank: Record<string, number> = { queued: 0, in_production: 2, qc: 2, packed: 3, dispatched: 4, delivered: 5 }; const least = Math.min(...jobs.map((j) => rank[j.stage] ?? 0));
    // The order's own steps (design, manufacturing) and its production jobs both move it on: whichever is further along shows.
    const fromJobs = least === 0 ? (jobs.some((j) => (rank[j.stage] ?? 0) > 0) ? 2 : 0) : least; return ORDER_STAGES[Math.max(own, fromJobs)];
  };
}
export function requireOrder(app: App, u: Employee, id: string): Order {
  const o = getOrder(app, id); if (!o) throw new HttpError(404, `Order ${id} is not on record.`); const own = owners(app, u);
  if (!canSeeOrders(app, u) || (own && !own.has(o.owner_id))) throw new HttpError(403, 'This order belongs to another team.'); return o;
}
export function listOrders(app: App, u: Employee, f: { q?: string; open?: boolean } = {}): Order[] {
  if (!canSeeOrders(app, u)) return []; bind(app); const own = owners(app, u); const where: string[] = []; const p: string[] = [];
  if (own) { where.push(`o.owner_id IN (${[...own].map(() => '?').join(',')})`); p.push(...own); }
  if (f.q) { where.push('(c.name LIKE ? OR o.id LIKE ? OR d.title LIKE ?)'); p.push(`%${f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  const rows = app.db.all<Order>(`${ORD} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY o.created_at DESC LIMIT 400`, p).map((o) => fill(o)!);
  return f.open ? rows.filter((o) => o.stage !== 'closed' && o.stage !== 'delivered') : rows;
}
export const orderLines = (app: App, id: string): OrderLine[] => app.db.all<OrderLine>('SELECT id, name, qty, unit, price FROM order_lines WHERE order_id = ? ORDER BY position, id', [id]);
export interface OrderClaim { id: string; amount: number; claimed_at: string; by: string; paid_on: string; payer: string; mode: string; reference: string; undone_at: string | null; undo_reason: string; note: string; estimate_number: string | null }
export const orderClaims = (app: App, id: string): OrderClaim[] => app.db.all<OrderClaim>('SELECT pc.id, pc.amount, pc.claimed_at, pc.undone_at, pc.undo_reason, pc.note, (SELECT number FROM estimates x WHERE x.id = pc.estimate_id) AS estimate_number, e.full_name AS by, p.paid_on, p.payer, p.mode, p.reference FROM payment_claims pc JOIN payments_received p ON p.id = pc.payment_id JOIN employees e ON e.id = pc.claimed_by WHERE pc.order_id = ? ORDER BY pc.claimed_at', [id]);
export interface OrderMessage { id: string; kind: string; channel: 'email' | 'whatsapp'; to_addr: string; body: string; status: 'sent' | 'to_send' | 'failed' | 'no_address'; detail: string; created_at: string; sent_at: string | null }
export const orderMessages = (app: App, id: string): OrderMessage[] => app.db.all<OrderMessage>('SELECT * FROM order_messages WHERE order_id = ? ORDER BY created_at, id', [id]);
export const orderJobs = (app: App, id: string): { id: string; product: string; qty: number; stage: string; promised_date: string | null }[] => app.db.all('SELECT id, product, qty, stage, promised_date FROM work_orders WHERE order_id = ? ORDER BY created_at', [id]);

function createOrder(app: App, actor: Employee, dealId: string, estimateId: string): Order {
  const d = app.db.get<{ id: string; customer_id: string; owner_id: string; title: string; value: number; discount_pct: number }>('SELECT id, customer_id, owner_id, title, value, discount_pct FROM deals WHERE id = ?', [dealId])!;
  const id = app.db.nextId('ORD'); const at = new Date().toISOString();
  // The lines and the value come from the estimate the salesperson chose when claiming.
  const est = app.db.get<{ id: string; total: number }>('SELECT id, total FROM estimates WHERE id = ?', [estimateId]);
  // The order's value is what the customer has to pay: the estimate's total with tax when there is one, otherwise the deal's value after discount.
  const value = est && est.total > 0 ? Math.round(est.total * 100) / 100 : Math.round(d.value * (1 - (d.discount_pct || 0) / 100) * 100) / 100;
  app.db.run('INSERT INTO orders (id, deal_id, estimate_id, customer_id, owner_id, value, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, d.id, estimateId, d.customer_id, d.owner_id, value, actor.id, at, at]);
  const items = est ? app.db.all<{ product_id: string | null; name: string; qty: number; unit: string; rate: number }>('SELECT product_id, name, qty, unit, rate FROM estimate_items WHERE estimate_id = ? ORDER BY position', [est.id]) : [];
  if (items.length) items.forEach((it, i) => app.db.run('INSERT INTO order_lines (order_id, position, product_id, name, qty, unit, price) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, i + 1, it.product_id, it.name, it.qty, it.unit, it.rate || 0]));
  else app.db.run('INSERT INTO order_lines (order_id, position, name, qty, price) VALUES (?, 1, ?, 1, ?)', [id, d.title || 'Order', value]);
  // Production jobs made when the deal was won now belong to this order.
  app.db.run('UPDATE work_orders SET order_id = ? WHERE deal_id = ? AND order_id IS NULL', [id, d.id]);
  audit(app.db, { entity: 'order', entityId: id, action: 'created', after: { deal: d.id, value }, actorId: actor.id });
  return getOrder(app, id)!;
}
const firstName = (s: string): string => (s || '').trim().split(/\s+/)[0] || '';
export function placedText(o: Order, lines: OrderLine[]): string {
  const items = lines.slice(0, 6).map((l) => `${l.name}${l.qty !== 1 ? ` × ${l.qty}` : ''}`).join(', ') + (lines.length > 6 ? ` and ${lines.length - 6} more` : '');
  return `Dear ${firstName(o.contact_name) || 'Customer'}, thank you for your order with Loyal String (Sparkle RFID). Your order ${o.id} is placed: ${items}. ${firstName(o.owner)} from our team will call you shortly, and we will keep you posted at every step.`;
}
/** Tell the customer (email, and WhatsApp when the business number is set up), show the order to Production and Support, and give the salesperson the welcome call. */
async function announceOrder(app: App, actor: Employee, id: string): Promise<void> {
  const o = getOrder(app, id)!; const lines = orderLines(app, id); const text = placedText(o, lines); const at = new Date().toISOString();
  const task = createTask(app, actor, { title: `Welcome call: ${o.customer} (${o.id})`, details: `Call ${o.contact_name || o.customer}${o.phone ? ` on ${o.phone}` : ''} to welcome them and confirm the order. Tick "Welcome call done" on the order after the call.`, assigneeId: o.owner_id, dueAt: at, link: `/orders/${o.id}` });
  app.db.run('UPDATE orders SET welcome_task_id = ? WHERE id = ?', [task.id, id]);
  for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code IN ('PRD', 'SUP') AND e.status = 'active'")) app.notify.send({ employeeId: e.id, title: `New order ${o.id}: ${o.customer}`, body: `${lines.length} line${lines.length === 1 ? '' : 's'} · ${o.owner}`, link: `/orders/${o.id}`, kind: 'info', email: false });
  await sendOrderMessage(app, o, 'order_placed', 'email', `Your order ${o.id} with Loyal String is placed`, text);
  await sendOrderMessage(app, o, 'order_placed', 'whatsapp', '', text, { name: process.env.WHATSAPP_TPL_ORDER_PLACED || 'order_placed', params: [firstName(o.contact_name) || 'Customer', o.id, lines.slice(0, 4).map((l) => l.name).join(', ').slice(0, 200), firstName(o.owner)] });
}
/** Send one message about an order and keep a record of it, whatever happens: sent, waiting to be sent by hand, failed, or no address. */
export async function sendOrderMessage(app: App, o: Order, kind: string, channel: 'email' | 'whatsapp', subject: string, text: string, tpl?: { name: string; params: string[] }): Promise<OrderMessage> {
  const id = app.db.nextId('OM'); const at = new Date().toISOString(); let status: OrderMessage['status'] = 'failed'; let detail = ''; let to = '';
  // Every message carries the customer's own tracking link, except the design link, which has its own.
  if (kind !== 'design_approval') text = `${text} Track your order: ${trackLink(app, o.id)}`;
  if (channel === 'email') {
    to = (o.email || '').trim();
    if (!/^\S+@\S+\.\S+$/.test(to)) { status = 'no_address'; detail = 'The customer has no email address on record.'; }
    else { try { const r = await app.mailer.send({ to, subject, text }); status = r.ok ? 'sent' : 'failed'; detail = r.detail; } catch (e) { detail = (e as Error).message; } }
  } else {
    to = waNumber(o.phone);
    if (!to) { status = 'no_address'; detail = 'The customer has no mobile number on record.'; }
    else { const r = await sendWhatsApp(o.phone, { name: tpl?.name || kind, params: tpl?.params || [text] }); status = r.status === 'sent' ? 'sent' : r.status === 'not_set_up' ? 'to_send' : 'failed'; detail = r.detail; }
  }
  app.db.run('INSERT INTO order_messages (id, order_id, kind, channel, to_addr, body, status, detail, created_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, o.id, kind, channel, to, text, status, detail.slice(0, 300), at, status === 'sent' ? at : null]);
  return app.db.get<OrderMessage>('SELECT * FROM order_messages WHERE id = ?', [id])!;
}
/** A WhatsApp message waiting to be sent by hand: the link opens WhatsApp with the text typed, and this marks it sent. */
export const handLink = (m: OrderMessage): string => waLink(m.to_addr, m.body);
export function markSentByHand(app: App, actor: Employee, o: Order, messageId: string): void {
  app.db.run("UPDATE order_messages SET status = 'sent', sent_at = ?, sent_by = ?, detail = ? WHERE id = ? AND order_id = ? AND status IN ('to_send', 'failed')", [new Date().toISOString(), actor.id, `Sent by ${actor.full_name} from their own WhatsApp.`, messageId, o.id]);
}
export function welcomeCallDone(app: App, actor: Employee, o: Order, note: string): void {
  if (o.welcome_call_at) return; const at = new Date().toISOString();
  app.db.run('UPDATE orders SET welcome_call_at = ?, welcome_call_by = ?, notes = CASE WHEN ? = \'\' THEN notes ELSE ? END, updated_at = ? WHERE id = ?', [at, actor.id, note.trim(), note.trim(), at, o.id]);
  if (o.welcome_task_id) app.db.run("UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ? AND status = 'open'", [at, o.welcome_task_id]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'welcome_call', after: { note }, actorId: actor.id });
}
export const today = (): string => localDateString(new Date());

// ---------- the customer's tracking page ----------
import { randomBytes } from 'node:crypto';
/** The private link a customer uses to see where their order stands. Made the first time it is needed and never changed. */
export function trackToken(app: App, orderId: string): string {
  const have = app.db.get<{ t: string | null }>('SELECT track_token AS t FROM orders WHERE id = ?', [orderId])?.t; if (have) return have;
  const t = randomBytes(16).toString('base64url'); app.db.run('UPDATE orders SET track_token = ? WHERE id = ?', [t, orderId]); return t;
}
export const trackLink = (app: App, orderId: string): string => `${app.cfg.baseUrl}/t/${trackToken(app, orderId)}`;
export const orderByTrackToken = (app: App, token: string): Order | undefined => { const r = token ? app.db.get<{ id: string }>('SELECT id FROM orders WHERE track_token = ?', [token]) : undefined; return r ? getOrder(app, r.id) : undefined; };
