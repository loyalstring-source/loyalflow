// Steps 11 to 15 on an order: full payment (the salesperson confirms, Accounts verifies), dispatch with insurance,
// shipment status to the customer and Support, the implementation plan, and the delivery that closes the order.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { isExecutive, deptCode } from '../../lib/scope.ts';
import { roleOf } from '../../lib/roles.ts';
import { getSetting } from '../../lib/settings.ts';
import { localDateString, inr } from '../../lib/time.ts';
import type { Employee } from '../people/model.ts';
import { createTask } from '../tasks/service.ts';
import { getOrder, canClaim, type Order } from './service.ts';
import { making, canMake, tell } from './making.ts';

export interface Shipping {
  pay_confirmed_at: string | null; pay_note: string; pay_verified_at: string | null; pay_back_note: string; override_at: string | null; override_reason: string; override_task_id: string | null;
  dispatched_at: string | null; ship_mode: string; carrier: string; tracking_no: string; tracking_url: string; invoice_no: string; packages: number; insured: number; insured_value: number; insurer: string; policy_no: string; no_insurance_reason: string;
  expected_on: string | null; pack_photo: string; ship_note: string; ship_status: string; impl_on: string | null; impl_mode: string; impl_person: string | null; impl_note: string; impl_planned_at: string | null;
  delivered_at: string | null; received_by: string; delivery_note: string; delivery_photo: string;
  confirmer: string | null; verifier: string | null; overrider: string | null; dispatcher: string | null; impl_name: string | null; impl_planner: string | null; deliverer: string | null; override_asked: number;
}
const COLS = 'pay_confirmed_at, pay_note, pay_verified_at, pay_back_note, override_at, override_reason, override_task_id, dispatched_at, ship_mode, carrier, tracking_no, tracking_url, invoice_no, packages, insured, insured_value, insurer, policy_no, no_insurance_reason, expected_on, pack_photo, ship_note, ship_status, impl_on, impl_mode, impl_person, impl_note, impl_planned_at, delivered_at, received_by, delivery_note, delivery_photo';
export const shipping = (app: App, id: string): Shipping => app.db.get<Shipping>(`SELECT ${COLS.split(', ').map((c) => `o.${c}`).join(', ')}, a.full_name AS confirmer, b.full_name AS verifier, c.full_name AS overrider, d.full_name AS dispatcher, e.full_name AS impl_name, f.full_name AS impl_planner, g.full_name AS deliverer,
  (SELECT COUNT(*) FROM tasks t WHERE t.id = o.override_task_id AND t.status = 'open') AS override_asked
  FROM orders o LEFT JOIN employees a ON a.id = o.pay_confirmed_by LEFT JOIN employees b ON b.id = o.pay_verified_by LEFT JOIN employees c ON c.id = o.override_by LEFT JOIN employees d ON d.id = o.dispatched_by LEFT JOIN employees e ON e.id = o.impl_person LEFT JOIN employees f ON f.id = o.impl_planned_by LEFT JOIN employees g ON g.id = o.delivered_by WHERE o.id = ?`, [id])!;
export interface ShipUpdate { id: number; status: string; note: string; at: string; by: string | null }
export const shipUpdates = (app: App, id: string): ShipUpdate[] => app.db.all<ShipUpdate>('SELECT u.id, u.status, u.note, u.at, e.full_name AS by FROM order_ship_updates u LEFT JOIN employees e ON e.id = u.by_id WHERE u.order_id = ? ORDER BY u.id', [id]);

export const SHIP_MODES: Record<string, string> = { courier: 'Courier', cha: 'CHA (export)', transport: 'Transport', hand: 'Delivered by our person' };
export const SHIP_STATUS: Record<string, string> = { in_transit: 'In transit', customs: 'At customs', out_for_delivery: 'Out for delivery', held: 'Held up', delivered: 'Delivered to the customer', returned: 'Coming back to us' };
export const IMPL_MODES: Record<string, string> = { onsite: 'At the customer\'s place', remote: 'Remote (online)' };

const now = (): string => new Date().toISOString();
const first = (s: string): string => (s || '').trim().split(/\s+/)[0] || 'Customer';
const set = (app: App, id: string, sql: string, p: (string | number | null)[]): void => { app.db.run(`UPDATE orders SET ${sql}, updated_at = ? WHERE id = ?`, [...p, now(), id]); };
const dept = (app: App, code: string): string[] => app.db.all<{ id: string }>('SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = ? AND e.status = \'active\'', [code]).map((e) => e.id);
const note = (app: App, ids: Iterable<string>, o: Order, title: string, body = '', kind: 'info' | 'warn' | 'success' = 'info', skip = ''): void => { for (const id of new Set(ids)) if (id && id !== skip) app.notify.send({ employeeId: id, title, body, link: `/orders/${o.id}`, kind, email: false }); };
const closeTask = (app: App, id: string | null | undefined): void => { if (id) app.db.run("UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ? AND status = 'open'", [now(), id]); };

// ---------- who may do what ----------
export const isSupport = (app: App, u: Employee): boolean => deptCode(app.db, u) === 'SUP';
/** Accounts people verify the payment. The COO can too, since the COO can let an order go anyway. */
export const canVerify = (app: App, u: Employee): boolean => deptCode(app.db, u) === 'ACC' || u.id === getSetting(app.db, 'company').cooId;
/** Letting an order go before full payment: the COO, and anyone whose role is given "Orders and dispatch: Manage" in Settings, Roles. */
export const canOverride = (app: App, u: Employee): boolean => u.id === getSetting(app.db, 'company').cooId || roleOf(app.db, u).perms.orders === 'manage';
export const canConfirmPay = (app: App, u: Employee, o: Order): boolean => u.id === o.owner_id || canClaim(app, u);
export const canPlan = (app: App, u: Employee): boolean => isExecutive(u) || isSupport(app, u) || canClaim(app, u);
export const canShipNote = (app: App, u: Employee, o: Order): boolean => canMake(app, u) || isSupport(app, u) || u.id === o.owner_id;

// ---------- step 11: full payment ----------
/** The salesperson says the customer has settled in full. If the claimed money is short of the order value, they must say why (TDS, a discount, a credit note). */
export function confirmPayment(app: App, actor: Employee, o: Order, why: string): void {
  if (!canConfirmPay(app, actor, o)) throw new HttpError(403, 'Full payment is confirmed by the salesperson.'); const s = shipping(app, o.id); if (s.pay_verified_at) return;
  if (o.balance > 0.5 && why.trim().length < 5) throw new HttpError(400, `${inr(o.balance)} of this order is not claimed yet. Claim the remaining payment first, or say why the order is settled without it.`);
  closeTask(app, app.db.get<{ pay_task_id: string | null }>('SELECT pay_task_id FROM orders WHERE id = ?', [o.id])?.pay_task_id);
  const acc = getSetting(app.db, 'company').accountsOwnerId || dept(app, 'ACC')[0] || null;
  const task = createTask(app, actor, { title: `Verify full payment: ${o.customer} (${o.id})`, details: `${actor.full_name} says this order is paid in full: ${inr(o.received)} claimed of ${inr(o.value)}.${why.trim() ? ` Note: ${why.trim()}` : ''} Check it against the bank and press "Payment verified" on the order.`, assigneeId: acc, dueAt: now(), link: `/orders/${o.id}` });
  set(app, o.id, "pay_confirmed_at = ?, pay_confirmed_by = ?, pay_note = ?, pay_back_note = '', pay_task_id = ?", [now(), actor.id, why.trim().slice(0, 300), task.id]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'payment_confirmed', after: { received: o.received, value: o.value, note: why }, actorId: actor.id });
  note(app, dept(app, 'ACC'), o, `Full payment to verify: ${o.customer} (${o.id})`, `${actor.full_name} confirmed it. ${inr(o.received)} of ${inr(o.value)}.`, 'info', acc || '');
}
/** Accounts checks the money against the bank: verified, or sent back to the salesperson with the reason. */
export function verifyPayment(app: App, actor: Employee, o: Order, ok: boolean, why: string): void {
  if (!canVerify(app, actor)) throw new HttpError(403, 'Full payment is verified by Accounts.'); const s = shipping(app, o.id); if (s.pay_verified_at) return;
  if (!s.pay_confirmed_at) throw new HttpError(409, 'The salesperson has not confirmed full payment yet.'); const row = app.db.get<{ pay_task_id: string | null; pay_confirmed_by: string | null }>('SELECT pay_task_id, pay_confirmed_by FROM orders WHERE id = ?', [o.id])!;
  if (!ok) {
    if (why.trim().length < 5) throw new HttpError(400, 'Say what is not settled, so the salesperson can follow it up.');
    set(app, o.id, 'pay_confirmed_at = NULL, pay_confirmed_by = NULL, pay_back_note = ?, pay_task_id = NULL', [why.trim().slice(0, 300)]); closeTask(app, row.pay_task_id);
    audit(app.db, { entity: 'order', entityId: o.id, action: 'payment_sent_back', after: { note: why }, actorId: actor.id });
    note(app, [o.owner_id, row.pay_confirmed_by || ''], o, `Payment not settled yet: ${o.customer} (${o.id})`, why.trim(), 'warn'); return;
  }
  set(app, o.id, 'pay_verified_at = ?, pay_verified_by = ?', [now(), actor.id]); closeTask(app, row.pay_task_id);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'payment_verified', after: { received: o.received, value: o.value }, actorId: actor.id });
  note(app, [o.owner_id, ...dept(app, 'PRD')], o, `Full payment verified: ${o.customer} (${o.id})`, 'The order can be dispatched once it is ready.', 'success', actor.id);
}
/** Anyone on the order can ask for it to go before full payment. The request goes to the COO as an approval. */
export function askOverride(app: App, actor: Employee, o: Order, why: string): void {
  const s = shipping(app, o.id); if (s.pay_verified_at || s.override_at || s.dispatched_at) return; if (s.override_asked) throw new HttpError(409, 'This has already been asked. It is waiting for the COO.');
  if (why.trim().length < 10) throw new HttpError(400, 'Say why this order should go before full payment.');
  const task = createTask(app, actor, { kind: 'approval', type: 'dispatch', title: `Dispatch before full payment: ${o.customer} (${o.id})`, details: `${inr(o.received)} received of ${inr(o.value)}; ${inr(o.balance)} to come. Reason: ${why.trim()}`, amount: o.balance, assigneeId: getSetting(app.db, 'company').cooId, requesterId: actor.id, payload: { orderId: o.id, reason: why.trim() }, link: `/orders/${o.id}` });
  set(app, o.id, 'override_task_id = ?', [task.id]); audit(app.db, { entity: 'order', entityId: o.id, action: 'override_asked', after: { reason: why }, actorId: actor.id });
}
/** The COO (or someone given the right in Roles) lets the order go before full payment. The reason stays on the order. */
export function allowDispatch(app: App, actor: Employee, o: Order, why: string, fromTask = false): void {
  if (!canOverride(app, actor)) throw new HttpError(403, 'Only the COO, or a person given this right in Settings, Roles, can allow dispatch before full payment.');
  const s = shipping(app, o.id); if (s.override_at || s.pay_verified_at) return; if (why.trim().length < 5) throw new HttpError(400, 'Say why this order may go before full payment.');
  const row = app.db.get<{ override_task_id: string | null }>('SELECT override_task_id FROM orders WHERE id = ?', [o.id])!;
  set(app, o.id, 'override_at = ?, override_by = ?, override_reason = ?', [now(), actor.id, why.trim().slice(0, 300)]);
  if (!fromTask && row.override_task_id) app.db.run("UPDATE tasks SET status = 'approved', decided_at = ?, decided_by = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status = 'open'", [now(), actor.id, why.trim(), now(), row.override_task_id]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'dispatch_allowed_before_payment', after: { balance: o.balance, reason: why }, actorId: actor.id });
  note(app, [o.owner_id, ...dept(app, 'PRD'), ...dept(app, 'ACC')], o, `Dispatch allowed before full payment: ${o.customer} (${o.id})`, `${actor.full_name}: ${why.trim()}. ${inr(o.balance)} is still to come.`, 'warn', actor.id);
}
/** Called when the approval task is decided in Approvals. */
export function overrideDecided(app: App, actor: Employee, orderId: string, decision: 'approved' | 'declined', why: string, reason: string): void {
  const o = getOrder(app, orderId); if (!o) return;
  if (decision === 'approved') allowDispatch(app, actor, o, why.trim().length >= 5 ? why : reason || 'Approved', true);
  else { if (!canOverride(app, actor)) throw new HttpError(403, 'This request is decided by the COO.'); audit(app.db, { entity: 'order', entityId: o.id, action: 'override_declined', after: { note: why }, actorId: actor.id }); }
}
export const payCleared = (s: Shipping): boolean => !!s.pay_verified_at || !!s.override_at;

// ---------- step 12: dispatch with insurance ----------
const folder = (app: App): string => join(app.cfg.dataDir, 'vault', 'dispatch'); const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
type Upload = { base64: string; name: string } | null;
function keep(app: App, o: Order, tag: string, file: Upload): string {
  if (!file?.base64) return ''; const ext = (file.name.split('.').pop() || '').toLowerCase(); if (!TYPES[ext]) throw new HttpError(400, 'Attach a picture (JPG, PNG, WebP) or a PDF.');
  const buf = Buffer.from(file.base64.includes(',') ? file.base64.slice(file.base64.indexOf(',') + 1) : file.base64, 'base64'); if (!buf.length) throw new HttpError(400, 'The file is empty.'); if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'The file is larger than 8 MB.');
  mkdirSync(folder(app), { recursive: true }); const name = `${o.id}-${tag}-${Date.now()}.${ext}`; writeFileSync(join(folder(app), name), buf); return name;
}
export function shipFile(app: App, orderId: string, which: 'packing' | 'delivery'): { body: Buffer; type: string } | null {
  const s = shipping(app, orderId); const f = which === 'packing' ? s.pack_photo : s.delivery_photo; const p = f ? join(folder(app), f) : ''; if (!p || !p.startsWith(folder(app)) || !existsSync(p)) return null;
  return { body: readFileSync(p), type: TYPES[(f.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' };
}
/** Names to offer when typing the courier: DTDC, and whoever has carried an order before. */
export const carriers = (app: App): string[] => [...new Set(['DTDC', ...app.db.all<{ carrier: string }>("SELECT DISTINCT carrier FROM orders WHERE carrier <> '' ORDER BY carrier").map((r) => r.carrier)])];
export interface DispatchInput { mode: string; carrier: string; trackingNo: string; trackingUrl?: string; invoiceNo: string; packages?: number; insured: boolean; insuredValue?: number; insurer?: string; policyNo?: string; noInsuranceReason?: string; expectedOn?: string; note?: string }
/** Why this order cannot be dispatched right now, or '' when it can. */
export function dispatchBlock(app: App, o: Order): string {
  const s = shipping(app, o.id); const m = making(app, o.id); if (s.dispatched_at) return 'This order has already been dispatched.';
  if (m.started_at && !m.binding_at) return 'Manufacturing is not finished: laser marking and data binding come first.';
  if (!payCleared(s)) return s.pay_confirmed_at ? 'Accounts has not verified the full payment yet.' : 'Full payment is not confirmed by the salesperson and verified by Accounts yet.';
  return '';
}
export async function dispatchOrder(app: App, actor: Employee, o: Order, input: DispatchInput, photo: Upload = null): Promise<void> {
  if (!canMake(app, actor)) throw new HttpError(403, 'Dispatch is entered by Production.'); const block = dispatchBlock(app, o); if (block) throw new HttpError(409, block);
  const mode = SHIP_MODES[input.mode] ? input.mode : ''; if (!mode) throw new HttpError(400, 'Choose how the order is going.');
  const carrier = (input.carrier || '').trim().slice(0, 80); if (mode !== 'hand' && carrier.length < 2) throw new HttpError(400, mode === 'cha' ? 'Enter the name of the CHA.' : 'Enter the name of the courier or transporter.');
  const tracking = (input.trackingNo || '').trim().slice(0, 60); if (mode !== 'hand' && tracking.length < 3) throw new HttpError(400, mode === 'cha' ? 'Enter the shipping bill or airway bill number.' : 'Enter the tracking (consignment) number.');
  const invoice = (input.invoiceNo || '').trim().slice(0, 40); if (invoice.length < 2) throw new HttpError(400, 'Enter the invoice number that goes with the goods.');
  const url = (input.trackingUrl || '').trim().slice(0, 300); if (url && !/^https?:\/\/\S+$/i.test(url)) throw new HttpError(400, 'The tracking link should start with https://');
  const value = Math.round((Number(input.insuredValue) || 0) * 100) / 100; const insurer = (input.insurer || '').trim().slice(0, 80); const why = (input.noInsuranceReason || '').trim().slice(0, 300);
  if (input.insured) { if (!(value > 0)) throw new HttpError(400, 'Enter the value the goods are insured for.'); if (insurer.length < 2) throw new HttpError(400, 'Enter the insurance company (or "courier" if the courier insures it).'); }
  else if (why.length < 5) throw new HttpError(400, 'Orders go with insurance. If this one is going without, say why.');
  const expected = /^\d{4}-\d{2}-\d{2}$/.test(input.expectedOn || '') ? input.expectedOn! : null; const file = keep(app, o, 'packing', photo); const at = now();
  set(app, o.id, "dispatched_at = ?, dispatched_by = ?, ship_mode = ?, carrier = ?, tracking_no = ?, tracking_url = ?, invoice_no = ?, packages = ?, insured = ?, insured_value = ?, insurer = ?, policy_no = ?, no_insurance_reason = ?, expected_on = ?, pack_photo = ?, ship_note = ?, ship_status = 'in_transit', stage = 'dispatched'",
    [at, actor.id, mode, carrier, tracking, url, invoice, Math.max(1, Math.round(Number(input.packages) || 1)), input.insured ? 1 : 0, input.insured ? value : 0, input.insured ? insurer : '', input.insured ? (input.policyNo || '').trim().slice(0, 60) : '', input.insured ? '' : why, expected, file, (input.note || '').trim().slice(0, 300)]);
  app.db.run('INSERT INTO order_ship_updates (order_id, status, note, by_id, at) VALUES (?, ?, ?, ?, ?)', [o.id, 'dispatched', mode === 'hand' ? 'Sent with our person' : `${carrier}, ${tracking}`, actor.id, at]);
  // The production jobs of this order leave with it, so the Production board and its on-time figures stay right.
  app.db.run("UPDATE work_orders SET stage = 'dispatched', dispatched_at = COALESCE(dispatched_at, ?), courier = ?, consignment = ?, invoice_ref = ?, updated_at = ? WHERE order_id = ? AND stage NOT IN ('dispatched', 'delivered')", [at, carrier, tracking, invoice, at, o.id]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'dispatched', after: { mode, carrier, tracking, invoice, insured: input.insured, value, beforeFullPayment: !shipping(app, o.id).pay_verified_at }, actorId: actor.id });
  const how = mode === 'hand' ? 'with our own person' : `by ${carrier}, ${mode === 'cha' ? 'reference' : 'tracking number'} ${tracking}`;
  // Step 13: Support hears of every dispatch, and so does the salesperson.
  note(app, [o.owner_id, ...dept(app, 'SUP')], o, `Dispatched: ${o.customer} (${o.id})`, `Sent ${how}.${expected ? ` Expected ${expected}.` : ''} Plan the implementation with the customer.`, 'info', actor.id);
  // Step 14: one task each for the salesperson and Support to agree the implementation with the customer.
  const lead = app.db.get<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'SUP' AND e.status = 'active' ORDER BY CASE e.functional_role WHEN 'hod' THEN 0 WHEN 'team_lead' THEN 1 ELSE 2 END, e.id LIMIT 1")?.id;
  const tasks = [...new Set([o.owner_id, lead || ''])].filter(Boolean).map((id) => createTask(app, actor, { title: `Plan implementation: ${o.customer} (${o.id})`, details: `The goods have left ${how}. Speak to ${o.contact_name || o.customer}${o.phone ? ` on ${o.phone}` : ''}, agree the date, and enter the plan on the order.`, assigneeId: id, dueAt: at, link: `/orders/${o.id}` }).id);
  set(app, o.id, 'impl_tasks = ?', [tasks.join(',')]);
  const link = url ? ` Track it here: ${url}` : '';
  await tell(app, o, 'order_dispatched', `Your order ${o.id} has been dispatched`, `Dear ${first(o.contact_name)}, your order ${o.id} has been dispatched ${how}.${expected ? ` It should reach you by ${expected}.` : ''}${link} Our team will call you to plan the implementation.`, [first(o.contact_name), o.id, mode === 'hand' ? 'Our own person' : carrier, tracking || '-', expected || 'shortly']);
}

// ---------- step 13: shipment status ----------
export async function shipUpdate(app: App, actor: Employee, o: Order, status: string, text: string): Promise<void> {
  if (!canShipNote(app, actor, o)) throw new HttpError(403, 'Shipment status is entered by Production, Support or the salesperson.'); const s = shipping(app, o.id);
  if (!s.dispatched_at) throw new HttpError(409, 'This order has not been dispatched yet.'); if (!SHIP_STATUS[status]) throw new HttpError(400, 'Choose the shipment status.');
  if ((status === 'held' || status === 'returned') && text.trim().length < 5) throw new HttpError(400, 'Say what has happened to the shipment.');
  const at = now(); app.db.run('INSERT INTO order_ship_updates (order_id, status, note, by_id, at) VALUES (?, ?, ?, ?, ?)', [o.id, status, text.trim().slice(0, 300), actor.id, at]); set(app, o.id, 'ship_status = ?', [status]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'shipment_status', after: { status, note: text }, actorId: actor.id });
  note(app, [o.owner_id, ...dept(app, 'SUP'), ...(status === 'held' || status === 'returned' ? dept(app, 'PRD') : [])], o, `Shipment ${SHIP_STATUS[status].toLowerCase()}: ${o.customer} (${o.id})`, text.trim(), status === 'held' || status === 'returned' ? 'warn' : 'info', actor.id);
  const line = status === 'returned' ? 'is on its way back to us. We will call you' : status === 'held' ? 'is held up on the way. We are following it up and will keep you posted' : status === 'delivered' ? 'shows as delivered. Please tell us if it has not reached you' : `is now: ${SHIP_STATUS[status].toLowerCase()}`;
  await tell(app, o, 'shipment_update', `Shipment update for order ${o.id}`, `Dear ${first(o.contact_name)}, the shipment of your order ${o.id} ${line}.${s.tracking_no ? ` ${s.carrier} ${s.tracking_no}.` : ''}${s.tracking_url ? ` ${s.tracking_url}` : ''}`, [first(o.contact_name), o.id, SHIP_STATUS[status], s.tracking_no || '-']);
}

// ---------- step 14: implementation plan ----------
export const supportPeople = (app: App): { id: string; name: string }[] => app.db.all("SELECT e.id, e.full_name AS name FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'SUP' AND e.status = 'active' ORDER BY e.full_name");
export async function planImplementation(app: App, actor: Employee, o: Order, input: { on: string; mode: string; personId: string; note?: string }): Promise<void> {
  if (!canPlan(app, actor)) throw new HttpError(403, 'The implementation is planned by Support and Sales.'); const s = shipping(app, o.id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.on || '')) throw new HttpError(400, 'Choose the date agreed with the customer.'); if (!s.impl_planned_at && input.on < localDateString(new Date())) throw new HttpError(400, 'The implementation date cannot be in the past.');
  if (!IMPL_MODES[input.mode]) throw new HttpError(400, 'Choose whether it is at the customer\'s place or remote.');
  const person = supportPeople(app).find((p) => p.id === input.personId); if (!person) throw new HttpError(400, 'Choose who from Support will do it.');
  const row = app.db.get<{ impl_tasks: string }>('SELECT impl_tasks FROM orders WHERE id = ?', [o.id])!; for (const id of row.impl_tasks.split(',')) closeTask(app, id);
  const task = createTask(app, actor, { title: `Implementation: ${o.customer} (${o.id})`, details: `${IMPL_MODES[input.mode]} on ${input.on}. Contact ${o.contact_name || o.customer}${o.phone ? `, ${o.phone}` : ''}.${input.note ? ` ${input.note.trim()}` : ''}`, assigneeId: person.id, dueAt: `${input.on}T04:30:00.000Z`, link: `/orders/${o.id}` });
  set(app, o.id, 'impl_on = ?, impl_mode = ?, impl_person = ?, impl_note = ?, impl_planned_at = ?, impl_planned_by = ?, impl_tasks = ?', [input.on, input.mode, person.id, (input.note || '').trim().slice(0, 300), now(), actor.id, task.id]);
  audit(app.db, { entity: 'order', entityId: o.id, action: s.impl_planned_at ? 'implementation_replanned' : 'implementation_planned', after: { on: input.on, mode: input.mode, person: person.name }, actorId: actor.id });
  note(app, [o.owner_id, person.id], o, `Implementation on ${input.on}: ${o.customer} (${o.id})`, `${IMPL_MODES[input.mode]} · ${person.name}`, 'info', actor.id);
  await tell(app, o, 'implementation_planned', `Implementation planned for order ${o.id}`, `Dear ${first(o.contact_name)}, the implementation for your order ${o.id} is planned for ${input.on} (${IMPL_MODES[input.mode].toLowerCase()}). ${first(person.name)} from our support team will be with you.`, [first(o.contact_name), o.id, input.on, first(person.name)]);
}

// ---------- step 15: delivery confirmed, order closed ----------
export async function confirmDelivery(app: App, actor: Employee, o: Order, input: { receivedBy: string; on?: string; note?: string }, photo: Upload = null): Promise<void> {
  if (!canMake(app, actor)) throw new HttpError(403, 'Delivery is confirmed by Production.'); const s = shipping(app, o.id); if (s.delivered_at) return;
  if (!s.dispatched_at) throw new HttpError(409, 'This order has not been dispatched yet.'); const who = (input.receivedBy || '').trim().slice(0, 80); if (who.length < 2) throw new HttpError(400, 'Enter who received the goods at the customer.');
  const day = /^\d{4}-\d{2}-\d{2}$/.test(input.on || '') ? input.on! : localDateString(new Date()); if (day > localDateString(new Date())) throw new HttpError(400, 'The delivery date cannot be in the future.'); if (day < localDateString(new Date(s.dispatched_at))) throw new HttpError(400, 'The delivery date cannot be before the dispatch.');
  const at = day === localDateString(new Date()) ? now() : `${day}T06:30:00.000Z`; const file = keep(app, o, 'delivery', photo);
  set(app, o.id, "delivered_at = ?, delivered_by = ?, received_by = ?, delivery_note = ?, delivery_photo = ?, ship_status = 'delivered', stage = 'closed'", [at, actor.id, who, (input.note || '').trim().slice(0, 300), file]);
  if (s.ship_status !== 'delivered') app.db.run('INSERT INTO order_ship_updates (order_id, status, note, by_id, at) VALUES (?, ?, ?, ?, ?)', [o.id, 'delivered', `Received by ${who}`, actor.id, at]);
  app.db.run("UPDATE work_orders SET stage = 'delivered', delivered_at = COALESCE(delivered_at, ?), updated_at = ? WHERE order_id = ? AND stage <> 'delivered'", [at, now(), o.id]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'delivered_and_closed', after: { receivedBy: who, on: day }, actorId: actor.id });
  note(app, [o.owner_id, ...dept(app, 'SUP'), ...(o.balance > 0.5 ? dept(app, 'ACC') : [])], o, `Delivered and closed: ${o.customer} (${o.id})`, `Received by ${who}.${o.balance > 0.5 ? ` ${inr(o.balance)} is still to be collected.` : ''}`, 'success', actor.id);
  await tell(app, o, 'order_delivered', `Your order ${o.id} has been delivered`, `Dear ${first(o.contact_name)}, your order ${o.id} has been delivered and was received by ${who}. Thank you for choosing Loyal String (Sparkle RFID).`, [first(o.contact_name), o.id, who]);
}
