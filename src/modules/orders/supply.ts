// Materials for orders: the stock register, the bill of materials (BOM) for each product and each order, what is short across all
// orders, and buying it. Buying follows the company's practice: Accounts raises the request, the COO or CEO approves, the purchase
// order goes to the vendor, Production receives the goods into stock, and Accounts pays.
import type { App } from '../../app.ts';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { canManage as canManageAssets } from '../assets/service.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { localDateString, inr } from '../../lib/time.ts';
import { deptCode, isExecutive } from '../../lib/scope.ts';
import { getSetting } from '../../lib/settings.ts';
import type { Employee } from '../people/model.ts';
import { isAccounts, recordStandingPayment } from '../money/service.ts';
import { createTask } from '../tasks/service.ts';

export const isProduction = (app: App, u: Employee): boolean => deptCode(app.db, u) === 'PRD';
/** Stock, BOM and purchases are open to Production, Accounts and the people who run the company. */
export const canSeeSupply = (app: App, u: Employee): boolean => isExecutive(u) || isProduction(app, u) || isAccounts(app, u);
export const canKeepStock = (app: App, u: Employee): boolean => isExecutive(u) || isProduction(app, u);
const need = (ok: boolean, msg: string): void => { if (!ok) throw new HttpError(403, msg); };
const r2 = (n: number): number => Math.round(n * 100) / 100;

// ---------- stock ----------
export interface StockItem { id: string; name: string; unit: string; kind: 'bought' | 'made'; product_id: string | null; on_hand: number; reorder_level: number; notes: string; active: number; product?: string | null }
export const listItems = (app: App, all = false): StockItem[] => app.db.all<StockItem>(`SELECT i.*, p.name AS product FROM stock_items i LEFT JOIN products p ON p.id = i.product_id ${all ? '' : 'WHERE i.active = 1'} ORDER BY i.name`);
export const getItem = (app: App, id: string): StockItem | undefined => app.db.get<StockItem>('SELECT i.*, p.name AS product FROM stock_items i LEFT JOIN products p ON p.id = i.product_id WHERE i.id = ?', [id]);
export function saveItem(app: App, actor: Employee, id: string | null, input: { name: string; unit?: string; kind?: string; productId?: string; reorderLevel?: number; notes?: string; opening?: number }): StockItem {
  need(canKeepStock(app, actor), 'The stock list is kept by Production.'); const name = (input.name || '').trim(); if (name.length < 2) throw new HttpError(400, 'Give the item a name.');
  const kind = input.kind === 'made' ? 'made' : 'bought'; const unit = (input.unit || 'Nos').trim().slice(0, 12) || 'Nos'; const product = input.productId && app.db.get('SELECT 1 AS x FROM products WHERE id = ?', [input.productId]) ? input.productId : null;
  if (app.db.get('SELECT 1 AS x FROM stock_items WHERE lower(name) = lower(?) AND id <> ?', [name, id || ''])) throw new HttpError(409, `${name} is already in the stock list.`);
  if (id) { if (!getItem(app, id)) throw new HttpError(404, 'That item is not in the stock list.'); app.db.run('UPDATE stock_items SET name = ?, unit = ?, kind = ?, product_id = ?, reorder_level = ?, notes = ? WHERE id = ?', [name, unit, kind, product, Math.max(0, input.reorderLevel || 0), (input.notes || '').trim(), id]); return getItem(app, id)!; }
  const nid = app.db.nextId('IT'); app.db.run('INSERT INTO stock_items (id, name, unit, kind, product_id, reorder_level, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [nid, name, unit, kind, product, Math.max(0, input.reorderLevel || 0), (input.notes || '').trim(), new Date().toISOString()]);
  if (input.opening && input.opening > 0) move(app, actor, nid, input.opening, 'opening', '', 'Opening stock');
  audit(app.db, { entity: 'stock_item', entityId: nid, action: 'created', after: { name, kind }, actorId: actor.id }); return getItem(app, nid)!;
}
function move(app: App, actor: Employee | null, itemId: string, qty: number, reason: string, ref: string, note: string): void {
  app.db.run('INSERT INTO stock_moves (item_id, qty, reason, ref, note, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [itemId, qty, reason, ref, note, actor?.id || null, new Date().toISOString()]);
  app.db.run('UPDATE stock_items SET on_hand = ROUND(on_hand + ?, 3) WHERE id = ?', [qty, itemId]);
}
/** Set the counted quantity (a stock take) or add and remove by hand, always with a reason. */
export function adjustStock(app: App, actor: Employee, itemId: string, input: { counted?: number; change?: number; note: string }): StockItem {
  need(canKeepStock(app, actor), 'Stock is changed by Production.'); const it = getItem(app, itemId); if (!it) throw new HttpError(404, 'That item is not in the stock list.');
  const change = input.counted != null ? r2(input.counted - it.on_hand) : r2(input.change || 0); if (input.counted != null && input.counted < 0) throw new HttpError(400, 'The count cannot be below zero.');
  if (!change) return it; if (it.on_hand + change < 0) throw new HttpError(400, `Only ${it.on_hand} ${it.unit} is in stock.`); if ((input.note || '').trim().length < 3) throw new HttpError(400, 'Say why the stock is changing.');
  move(app, actor, itemId, change, 'adjust', '', input.note.trim()); audit(app.db, { entity: 'stock_item', entityId: itemId, action: 'adjusted', before: { on_hand: it.on_hand }, after: { on_hand: it.on_hand + change, note: input.note }, actorId: actor.id }); return getItem(app, itemId)!;
}
export const itemMoves = (app: App, id: string): { qty: number; reason: string; ref: string; note: string; at: string; by: string | null }[] => app.db.all('SELECT m.qty, m.reason, m.ref, m.note, m.at, e.full_name AS by FROM stock_moves m LEFT JOIN employees e ON e.id = m.by_id WHERE m.item_id = ? ORDER BY m.id DESC LIMIT 60', [id]);

// ---------- BOM: what one unit of a product needs ----------
export interface BomLine { id: number; item_id: string; item: string; unit: string; qty: number }
export const productBom = (app: App, productId: string): BomLine[] => app.db.all<BomLine>('SELECT b.id, b.item_id, i.name AS item, i.unit, b.qty FROM bom_lines b JOIN stock_items i ON i.id = b.item_id WHERE b.product_id = ? ORDER BY i.name', [productId]);
export function setBomLine(app: App, actor: Employee, productId: string, itemId: string, qty: number): void {
  need(canKeepStock(app, actor), 'The BOM is kept by Production.'); if (!app.db.get('SELECT 1 AS x FROM products WHERE id = ?', [productId])) throw new HttpError(404, 'That product is not in the catalogue.'); if (!getItem(app, itemId)) throw new HttpError(400, 'Choose an item from the stock list.');
  if (!(qty > 0)) { app.db.run('DELETE FROM bom_lines WHERE product_id = ? AND item_id = ?', [productId, itemId]); return; }
  app.db.run('INSERT INTO bom_lines (product_id, item_id, qty) VALUES (?, ?, ?) ON CONFLICT(product_id, item_id) DO UPDATE SET qty = excluded.qty', [productId, itemId, qty]);
}
export const bomProducts = (app: App): { id: string; name: string; lines: number }[] => app.db.all("SELECT p.id, p.name, (SELECT COUNT(*) FROM bom_lines b WHERE b.product_id = p.id) AS lines FROM products p WHERE p.active = 1 ORDER BY p.name");

// ---------- step 6: the BOM of one order ----------
export interface OrderBomLine { id: number; item_id: string; item: string; unit: string; kind: string; qty: number; issued: number; on_hand: number; note: string }
export const orderBom = (app: App, orderId: string): OrderBomLine[] => app.db.all<OrderBomLine>('SELECT b.id, b.item_id, i.name AS item, i.unit, i.kind, b.qty, b.issued, i.on_hand, b.note FROM order_bom b JOIN stock_items i ON i.id = b.item_id WHERE b.order_id = ? ORDER BY i.name', [orderId]);
/** Work out the order's BOM from its lines: each product's BOM times the quantity ordered. Lines whose product has no BOM yet are returned so Production can set them. */
export function buildOrderBom(app: App, actor: Employee, orderId: string): { lines: number; missing: string[] } {
  need(canKeepStock(app, actor), 'The BOM is made by Production.'); const lines = app.db.all<{ product_id: string | null; name: string; qty: number }>('SELECT product_id, name, qty FROM order_lines WHERE order_id = ?', [orderId]);
  const want = new Map<string, number>(); const missing: string[] = [];
  for (const l of lines) { const bom = l.product_id ? productBom(app, l.product_id) : []; if (!bom.length) { missing.push(l.name); continue; } for (const b of bom) want.set(b.item_id, r2((want.get(b.item_id) || 0) + b.qty * l.qty)); }
  for (const [item, qty] of want) app.db.run('INSERT INTO order_bom (order_id, item_id, qty) VALUES (?, ?, ?) ON CONFLICT(order_id, item_id) DO UPDATE SET qty = excluded.qty', [orderId, item, qty]);
  app.db.run('UPDATE orders SET bom_at = ?, updated_at = ? WHERE id = ?', [new Date().toISOString(), new Date().toISOString(), orderId]);
  audit(app.db, { entity: 'order', entityId: orderId, action: 'bom_made', after: { items: want.size, missing }, actorId: actor.id }); return { lines: want.size, missing };
}
export function setOrderBomLine(app: App, actor: Employee, orderId: string, itemId: string, qty: number, note = ''): void {
  need(canKeepStock(app, actor), 'The BOM is changed by Production.'); if (!getItem(app, itemId)) throw new HttpError(400, 'Choose an item from the stock list.');
  const cur = app.db.get<{ issued: number }>('SELECT issued FROM order_bom WHERE order_id = ? AND item_id = ?', [orderId, itemId]);
  if (!(qty > 0)) { if (cur && cur.issued > 0) throw new HttpError(409, 'Material has already been issued for this line.'); app.db.run('DELETE FROM order_bom WHERE order_id = ? AND item_id = ?', [orderId, itemId]); return; }
  app.db.run('INSERT INTO order_bom (order_id, item_id, qty, note) VALUES (?, ?, ?, ?) ON CONFLICT(order_id, item_id) DO UPDATE SET qty = excluded.qty, note = excluded.note', [orderId, itemId, qty, note.trim()]);
  app.db.run('UPDATE orders SET bom_at = COALESCE(bom_at, ?) WHERE id = ?', [new Date().toISOString(), orderId]);
}
/** When manufacturing starts, the order takes its materials out of stock: as much as is there, never below zero. What could not be issued stays on the order as short. */
export function issueForOrder(app: App, actor: Employee, orderId: string): { issued: number; short: string[] } {
  let n = 0; const short: string[] = [];
  for (const b of orderBom(app, orderId)) { const want = r2(b.qty - b.issued); if (want <= 0) continue; const give = Math.min(want, Math.max(0, b.on_hand)); if (give > 0) { move(app, actor, b.item_id, -give, 'used', orderId, `Issued to order ${orderId}`); app.db.run('UPDATE order_bom SET issued = ROUND(issued + ?, 3) WHERE id = ?', [give, b.id]); n++; } if (give < want) short.push(`${b.item} (${r2(want - give)} ${b.unit})`); }
  return { issued: n, short };
}

// ---------- step 7: everything that is needed, across all open orders ----------
export interface Need { item_id: string; item: string; unit: string; kind: string; needed: number; orders: number; on_hand: number; on_order: number; short: number; reorder_level: number }
export function consolidated(app: App): { needs: Need[]; ready: { order_id: string; customer: string; lines: number }[]; noBom: { id: string; customer: string }[] } {
  const OPEN = "o.stage NOT IN ('dispatched', 'delivered', 'closed')";
  const rows = app.db.all<Need>(`SELECT i.id AS item_id, i.name AS item, i.unit, i.kind, i.on_hand, i.reorder_level, COALESCE(SUM(b.qty - b.issued), 0) AS needed, COUNT(DISTINCT b.order_id) AS orders, 0 AS on_order, 0 AS short
    FROM order_bom b JOIN orders o ON o.id = b.order_id JOIN stock_items i ON i.id = b.item_id WHERE ${OPEN} AND b.qty > b.issued GROUP BY i.id ORDER BY i.name`);
  const coming = new Map(app.db.all<{ item_id: string; q: number }>("SELECT l.item_id, SUM(l.qty - l.received) AS q FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id WHERE p.status IN ('requested', 'approved', 'ordered', 'part_received') AND l.item_id IS NOT NULL GROUP BY l.item_id").map((x) => [x.item_id, x.q]));
  for (const r of rows) { r.needed = r2(r.needed); r.on_order = r2(Math.max(0, coming.get(r.item_id) || 0)); r.short = r2(Math.max(0, r.needed - r.on_hand - r.on_order)); }
  // An order whose every BOM line can be met from stock today is ready to be made or dispatched from stock.
  const ready = app.db.all<{ order_id: string; customer: string; lines: number }>(`SELECT o.id AS order_id, c.name AS customer, COUNT(*) AS lines FROM order_bom b JOIN orders o ON o.id = b.order_id JOIN customers c ON c.id = o.customer_id JOIN stock_items i ON i.id = b.item_id
    WHERE ${OPEN} GROUP BY o.id HAVING SUM(CASE WHEN b.qty - b.issued > i.on_hand THEN 1 ELSE 0 END) = 0 ORDER BY o.created_at`);
  const noBom = app.db.all<{ id: string; customer: string }>(`SELECT o.id, c.name AS customer FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${OPEN} AND NOT EXISTS (SELECT 1 FROM order_bom b WHERE b.order_id = o.id) ORDER BY o.created_at`);
  return { needs: rows, ready, noBom };
}

// ---------- vendors ----------
export interface Vendor { id: string; name: string; contact_name: string; phone: string; email: string; gstin: string; address: string; supplies: string; terms: string; notes: string; active: number; purchases?: number; spent?: number }
export const listVendors = (app: App, all = false): Vendor[] => app.db.all<Vendor>(`SELECT v.*, (SELECT COUNT(*) FROM purchases p WHERE p.vendor_id = v.id AND p.status NOT IN ('draft', 'declined', 'cancelled')) AS purchases, (SELECT COALESCE(SUM(total), 0) FROM purchases p WHERE p.vendor_id = v.id AND p.status = 'paid') AS spent FROM vendors v ${all ? '' : 'WHERE v.active = 1'} ORDER BY v.name`);
export const getVendor = (app: App, id: string): Vendor | undefined => app.db.get<Vendor>('SELECT * FROM vendors WHERE id = ?', [id]);
export const canBuy = (app: App, u: Employee): boolean => isExecutive(u) || isAccounts(app, u);
export function saveVendor(app: App, actor: Employee, id: string | null, v: Partial<Vendor>): Vendor {
  need(canBuy(app, actor) || isProduction(app, actor) || canRaiseOffice(app, actor), 'Vendors are kept by Accounts, Production and HR.'); const name = (v.name || '').trim(); if (name.length < 2) throw new HttpError(400, 'Give the vendor a name.');
  const gstin = (v.gstin || '').trim().toUpperCase(); if (gstin && !/^[0-9A-Z]{15}$/.test(gstin)) throw new HttpError(400, 'A GSTIN has 15 letters and digits.');
  const f = [name, (v.contact_name || '').trim(), (v.phone || '').trim(), (v.email || '').trim(), gstin, (v.address || '').trim(), (v.supplies || '').trim(), (v.terms || '').trim(), (v.notes || '').trim()];
  if (app.db.get('SELECT 1 AS x FROM vendors WHERE lower(name) = lower(?) AND id <> ?', [name, id || ''])) throw new HttpError(409, `${name} is already a vendor.`);
  if (id) { app.db.run('UPDATE vendors SET name = ?, contact_name = ?, phone = ?, email = ?, gstin = ?, address = ?, supplies = ?, terms = ?, notes = ? WHERE id = ?', [...f, id]); return getVendor(app, id)!; }
  const nid = app.db.nextId('V'); app.db.run('INSERT INTO vendors (id, name, contact_name, phone, email, gstin, address, supplies, terms, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [nid, ...f, new Date().toISOString()]);
  audit(app.db, { entity: 'vendor', entityId: nid, action: 'created', after: { name }, actorId: actor.id }); return getVendor(app, nid)!;
}
/** What was paid to each vendor for an item before: the last few rates, to compare when buying again. */
export const pastRates = (app: App, itemId: string): { vendor: string; rate: number; qty: number; on: string }[] => app.db.all("SELECT v.name AS vendor, l.rate, l.qty, COALESCE(p.ordered_at, p.created_at) AS \"on\" FROM purchase_lines l JOIN purchases p ON p.id = l.purchase_id JOIN vendors v ON v.id = p.vendor_id WHERE l.item_id = ? AND p.status IN ('ordered', 'part_received', 'received', 'paid') AND l.rate > 0 ORDER BY p.created_at DESC LIMIT 5", [itemId]);

// ---------- buying ----------
export type PurchaseStatus = 'draft' | 'requested' | 'approved' | 'declined' | 'ordered' | 'part_received' | 'received' | 'paid' | 'cancelled';
export const PURCHASE_WORD: Record<PurchaseStatus, string> = { draft: 'Asked by Production', requested: 'Waiting for approval', approved: 'Approved, to be ordered', declined: 'Declined', ordered: 'Ordered', part_received: 'Partly received', received: 'Received, to be paid', paid: 'Paid', cancelled: 'Cancelled' };
export interface Purchase { id: string; vendor_id: string | null; status: PurchaseStatus; reason: string; order_id: string | null; needed_by: string | null; total: number; asked_by: string | null; requested_by: string | null; requested_at: string | null; task_id: string | null; decided_by: string | null; decided_at: string | null; decision_note: string; po_number: string; ordered_at: string | null; expected_on: string | null; received_at: string | null; bill_no: string; paid_at: string | null; expense_id: string | null; created_at: string; category: string; department_id: string | null; on_credit: number; pay_by: string | null; bill_file: string;
  vendor: string | null; asker: string | null; requester: string | null; decider: string | null }
export interface PurchaseLine { id: number; item_id: string | null; name: string; qty: number; unit: string; rate: number; received: number }
const PUR = 'SELECT p.*, v.name AS vendor, a.full_name AS asker, r.full_name AS requester, d.full_name AS decider FROM purchases p LEFT JOIN vendors v ON v.id = p.vendor_id LEFT JOIN employees a ON a.id = p.asked_by LEFT JOIN employees r ON r.id = p.requested_by LEFT JOIN employees d ON d.id = p.decided_by';
export const getPurchase = (app: App, id: string): Purchase | undefined => app.db.get<Purchase>(`${PUR} WHERE p.id = ?`, [id]);
export const purchaseLines = (app: App, id: string): PurchaseLine[] => app.db.all<PurchaseLine>('SELECT * FROM purchase_lines WHERE purchase_id = ? ORDER BY id', [id]);
export const listPurchases = (app: App, open = false, office = false): Purchase[] => app.db.all<Purchase>(`${PUR} WHERE 1 = 1 ${open ? "AND p.status NOT IN ('paid', 'declined', 'cancelled')" : ''} ${office ? "AND p.category <> ''" : ''} ORDER BY p.created_at DESC LIMIT 400`);
function mine(app: App, id: string): Purchase { const p = getPurchase(app, id); if (!p) throw new HttpError(404, 'That purchase is not on record.'); return p; }
const retotal = (app: App, id: string): void => { app.db.run('UPDATE purchases SET total = (SELECT COALESCE(ROUND(SUM(qty * rate), 2), 0) FROM purchase_lines WHERE purchase_id = ?), updated_at = ? WHERE id = ?', [id, new Date().toISOString(), id]); };
export interface LineInput { itemId?: string; name?: string; qty: number; unit?: string; rate?: number }
function putLines(app: App, id: string, lines: LineInput[]): void {
  app.db.run('DELETE FROM purchase_lines WHERE purchase_id = ?', [id]);
  for (const l of lines) { const it = l.itemId ? getItem(app, l.itemId) : undefined; const name = (it?.name || l.name || '').trim(); if (!name || !(l.qty > 0)) continue; app.db.run('INSERT INTO purchase_lines (purchase_id, item_id, name, qty, unit, rate) VALUES (?, ?, ?, ?, ?, ?)', [id, it?.id || null, name, l.qty, it?.unit || (l.unit || 'Nos').trim() || 'Nos', Math.max(0, l.rate || 0)]); }
  if (!app.db.get('SELECT 1 AS x FROM purchase_lines WHERE purchase_id = ?', [id])) throw new HttpError(400, 'Add at least one item with a quantity.'); retotal(app, id);
}
/** Production asks Accounts to buy what is short. Accounts then adds the vendor and rates and sends it for approval. */
export function askToBuy(app: App, actor: Employee, input: { lines: LineInput[]; reason?: string; orderId?: string; neededBy?: string }): Purchase {
  need(canKeepStock(app, actor) || canBuy(app, actor), 'Purchases are asked for by Production or Accounts.'); const id = app.db.nextId('PR'); const at = new Date().toISOString();
  app.db.run("INSERT INTO purchases (id, status, reason, order_id, needed_by, asked_by, created_at, updated_at) VALUES (?, 'draft', ?, ?, ?, ?, ?, ?)", [id, (input.reason || '').trim(), input.orderId || null, input.neededBy || null, actor.id, at, at]); putLines(app, id, input.lines);
  for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'ACC' AND e.status = 'active'")) if (e.id !== actor.id) app.notify.send({ employeeId: e.id, title: `${actor.full_name} asks you to buy ${purchaseLines(app, id).length} item${purchaseLines(app, id).length === 1 ? '' : 's'}`, body: input.reason || 'Add the vendor and rates, then send it for approval.', link: `/purchases/${id}`, kind: 'info', email: false });
  return mine(app, id);
}
/** Accounts raises the request: vendor, items and rates. It goes to the COO or CEO for approval. */
export function requestPurchase(app: App, actor: Employee, id: string | null, input: { vendorId: string; lines: LineInput[]; reason?: string; neededBy?: string; orderId?: string; category?: string; departmentId?: string | null; onCredit?: boolean; payBy?: string }): Purchase {
  need(canBuy(app, actor) || (!!input.category && canRaiseOffice(app, actor)), 'Purchase requests are raised by Accounts.'); if (!getVendor(app, input.vendorId)) throw new HttpError(400, 'Choose the vendor.'); const at = new Date().toISOString();
  let pid = id; if (pid) { const p = mine(app, pid); if (p.status !== 'draft' && p.status !== 'declined') throw new HttpError(409, 'This purchase has already been sent for approval.'); } else { pid = app.db.nextId('PR'); app.db.run("INSERT INTO purchases (id, status, order_id, created_at, updated_at) VALUES (?, 'draft', ?, ?, ?)", [pid, input.orderId || null, at, at]); }
  putLines(app, pid, input.lines); if (input.lines.some((l) => l.qty > 0 && !(Number(l.rate) > 0))) throw new HttpError(400, 'Enter the rate for every item.');
  const p0 = mine(app, pid); const company = getSetting(app.db, 'company'); const v = getVendor(app, input.vendorId)!;
  const task = createTask(app, actor, { kind: 'approval', type: 'purchase', title: `${input.category ? `${input.category}: ` : 'Purchase: '}${v.name}, ${inr(p0.total)}${input.onCredit ? ' (on credit)' : ''}`, details: `${purchaseLines(app, pid).map((l) => `${l.name} × ${l.qty} at ${inr(l.rate)}`).join('; ')}${input.reason ? `. ${input.reason}` : ''}`, amount: p0.total, assigneeId: company.cooId, requesterId: actor.id, payload: { purchaseId: pid }, link: `/${input.category ? 'office' : 'purchases'}/${pid}` });
  app.db.run("UPDATE purchases SET status = 'requested', vendor_id = ?, reason = ?, needed_by = ?, requested_by = ?, requested_at = ?, task_id = ?, decided_by = NULL, decided_at = NULL, decision_note = '', category = ?, department_id = ?, on_credit = ?, pay_by = ?, updated_at = ? WHERE id = ?", [v.id, (input.reason || p0.reason || '').trim(), input.neededBy || p0.needed_by, actor.id, at, task.id, input.category ?? p0.category, input.departmentId ?? p0.department_id ?? actor.department_id, input.onCredit ? 1 : 0, input.onCredit && /^\d{4}-\d{2}-\d{2}$/.test(input.payBy || '') ? input.payBy! : null, at, pid]);
  if (company.ceoId && company.ceoId !== company.cooId) app.notify.send({ employeeId: company.ceoId, title: `Purchase to approve: ${v.name}, ${inr(p0.total)}`, body: 'Either you or the COO can approve it.', link: `/${input.category ? 'office' : 'purchases'}/${pid}`, kind: 'info', email: false });
  audit(app.db, { entity: 'purchase', entityId: pid, action: 'requested', after: { vendor: v.name, total: p0.total }, actorId: actor.id }); return mine(app, pid);
}
/** Called when the COO or CEO decides the approval, from the Approvals page or from the purchase itself. */
export function purchaseDecided(app: App, actor: Employee, id: string, decision: 'approved' | 'declined', note: string): void {
  const p = getPurchase(app, id); if (!p || p.status !== 'requested') return; const at = new Date().toISOString();
  app.db.run('UPDATE purchases SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ?', [decision, actor.id, at, note.trim(), at, id]); audit(app.db, { entity: 'purchase', entityId: id, action: decision, after: { note }, actorId: actor.id });
}
/** Accounts places the order with the vendor: the purchase gets its PO number. */
export function markOrdered(app: App, actor: Employee, id: string, expectedOn: string): Purchase {
  need(canBuy(app, actor), 'The order is placed by Accounts.'); const p = mine(app, id); if (p.status !== 'approved') throw new HttpError(409, 'Only an approved purchase can be ordered.'); const at = new Date().toISOString();
  const n = (app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM purchases WHERE po_number <> ''")?.n || 0) + 1; const po = `PO-${localDateString(new Date()).slice(2, 4)}-${String(n).padStart(4, '0')}`;
  app.db.run("UPDATE purchases SET status = 'ordered', po_number = ?, ordered_at = ?, expected_on = ?, updated_at = ? WHERE id = ?", [po, at, /^\d{4}-\d{2}-\d{2}$/.test(expectedOn) ? expectedOn : null, at, id]);
  for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'PRD' AND e.status = 'active'")) app.notify.send({ employeeId: e.id, title: `Ordered from ${p.vendor}: ${po}`, body: `${purchaseLines(app, id).length} item(s)${expectedOn ? `, expected ${expectedOn}` : ''}. Record the goods here when they arrive.`, link: `/purchases/${id}`, kind: 'info', email: false });
  audit(app.db, { entity: 'purchase', entityId: id, action: 'ordered', after: { po }, actorId: actor.id }); return mine(app, id);
}
/** Goods arrive: the quantities received go into stock. A part delivery leaves the purchase open for the rest. */
export function receiveGoods(app: App, actor: Employee, id: string, got: Record<string, number>, billNo = ''): Purchase {
  need(canKeepStock(app, actor) || canBuy(app, actor), 'Goods are received by Production.'); const p = mine(app, id); if (p.status !== 'ordered' && p.status !== 'part_received') throw new HttpError(409, 'This purchase is not waiting for goods.');
  let any = false;
  for (const l of purchaseLines(app, id)) { const q = r2(Number(got[String(l.id)]) || 0); if (q <= 0) continue; if (q > l.qty - l.received + 0.0001) throw new HttpError(400, `${l.name}: only ${r2(l.qty - l.received)} ${l.unit} is still to come.`);
    app.db.run('UPDATE purchase_lines SET received = ROUND(received + ?, 3) WHERE id = ?', [q, l.id]); if (l.item_id) move(app, actor, l.item_id, q, 'received', p.po_number || id, `From ${p.vendor || 'vendor'}`); any = true; }
  if (!any) throw new HttpError(400, 'Enter the quantity that arrived.'); const left = app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM purchase_lines WHERE purchase_id = ? AND received < qty', [id])!.n; const at = new Date().toISOString();
  app.db.run('UPDATE purchases SET status = ?, received_at = ?, bill_no = CASE WHEN ? = \'\' THEN bill_no ELSE ? END, updated_at = ? WHERE id = ?', [left ? 'part_received' : p.paid_at ? 'paid' : 'received', at, billNo.trim(), billNo.trim(), at, id]);
  if (!left) for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'ACC' AND e.status = 'active'")) app.notify.send({ employeeId: e.id, title: `Goods received: ${p.po_number}, ${p.vendor}`, body: `${inr(p.total)} to be paid.`, link: `/purchases/${id}`, kind: 'info', email: false });
  audit(app.db, { entity: 'purchase', entityId: id, action: left ? 'part_received' : 'received', after: got, actorId: actor.id }); return mine(app, id);
}
/** Accounts pays the vendor: the bill and the payment go into the ledger. */
export function payPurchase(app: App, actor: Employee, id: string, input: { amount?: number; date: string; mode: string; ref: string; note?: string }): Purchase {
  need(isAccounts(app, actor), 'Vendors are paid by Accounts.'); const p = mine(app, id); if (!['ordered', 'part_received', 'received'].includes(p.status)) throw new HttpError(409, p.status === 'paid' ? 'This purchase is already paid.' : 'Only an ordered purchase can be paid.');
  const exp = recordStandingPayment(app, actor, { recurringId: '', name: `${p.po_number || p.id}: ${p.vendor}`, vendor: p.vendor || '', category: p.category || 'Purchase', departmentId: p.department_id, amount: input.amount && input.amount > 0 ? input.amount : p.total, date: input.date, mode: input.mode, ref: input.ref, note: input.note || '' });
  app.db.run('UPDATE expenses SET recurring_id = NULL WHERE id = ?', [exp.id]); const at = new Date().toISOString();
  app.db.run("UPDATE purchases SET status = CASE WHEN status = 'received' THEN 'paid' ELSE status END, paid_at = ?, expense_id = ?, updated_at = ? WHERE id = ?", [at, exp.id, at, id]); audit(app.db, { entity: 'purchase', entityId: id, action: 'paid', after: { expense: exp.id }, actorId: actor.id }); return mine(app, id);
}
export function cancelPurchase(app: App, actor: Employee, id: string, reason: string): void {
  need(canBuy(app, actor), 'Only Accounts can cancel a purchase.'); const p = mine(app, id); if (['received', 'paid', 'part_received'].includes(p.status)) throw new HttpError(409, 'Goods have already arrived for this purchase.'); if (reason.trim().length < 3) throw new HttpError(400, 'Say why it is cancelled.');
  app.db.run("UPDATE purchases SET status = 'cancelled', decision_note = ?, updated_at = ? WHERE id = ?", [reason.trim(), new Date().toISOString(), id]); if (p.task_id) app.db.run("UPDATE tasks SET status = 'cancelled' WHERE id = ? AND status = 'open'", [p.task_id]);
}

// ---------- office purchases: what HR buys for the office (stationery, toiletries, pantry), on the same approval and payment track ----------
export const OFFICE_CATEGORIES = ['Stationery', 'Toiletries and cleaning', 'Pantry (tea, coffee, water)', 'Housekeeping', 'IT and devices', 'Furniture and fittings', 'Repairs and maintenance', 'Printing', 'Other office'];
export const canRaiseOffice = (app: App, u: Employee): boolean => canBuy(app, u) || canManageAssets(app, u);
/** HR raises a request to buy for the office. The shop can be picked from the list or typed in; "on credit" means the shop is paid later. */
export function requestOffice(app: App, actor: Employee, input: { vendorId?: string; vendorName?: string; category: string; lines: LineInput[]; reason?: string; neededBy?: string; onCredit?: boolean; payBy?: string }): Purchase {
  need(canRaiseOffice(app, actor), 'Office purchases are raised by HR.'); const category = OFFICE_CATEGORIES.includes(input.category) ? input.category : ''; if (!category) throw new HttpError(400, 'Choose what kind of purchase this is.');
  let vendorId = input.vendorId || ''; const typed = (input.vendorName || '').trim();
  if (!vendorId && typed) vendorId = app.db.get<{ id: string }>('SELECT id FROM vendors WHERE lower(name) = lower(?)', [typed])?.id || saveVendor(app, actor, null, { name: typed, supplies: category }).id;
  if (!vendorId) throw new HttpError(400, 'Choose the shop or vendor, or type its name.'); if (input.onCredit && input.payBy && input.payBy < localDateString(new Date())) throw new HttpError(400, 'The date to pay by cannot be in the past.');
  return requestPurchase(app, actor, null, { vendorId, lines: input.lines, reason: input.reason, neededBy: input.neededBy, category, departmentId: actor.department_id, onCredit: !!input.onCredit, payBy: input.payBy });
}
const billDir = (app: App): string => join(app.cfg.dataDir, 'vault', 'purchases'); const BILL_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
/** The things were bought and are in the office: everything on the request is taken as received, and Accounts is told what is to be paid and by when. */
export function officeReceived(app: App, actor: Employee, id: string, billNo: string, file: { base64: string; name: string } | null = null): Purchase {
  const p = mine(app, id); need(canRaiseOffice(app, actor) || p.requested_by === actor.id, 'This is recorded by HR.'); if (!p.category) throw new HttpError(409, 'Goods for production are received from the Purchases page.'); if (!['approved', 'ordered', 'part_received'].includes(p.status)) throw new HttpError(409, p.status === 'requested' ? 'This purchase is not approved yet.' : 'This purchase is not waiting to be received.');
  let name = p.bill_file;
  if (file?.base64) { const ext = (file.name.split('.').pop() || '').toLowerCase(); if (!BILL_TYPES[ext]) throw new HttpError(400, 'Attach the bill as a picture or a PDF.'); const buf = Buffer.from(file.base64.includes(',') ? file.base64.slice(file.base64.indexOf(',') + 1) : file.base64, 'base64'); if (!buf.length || buf.length > 8 * 1024 * 1024) throw new HttpError(400, 'The file is empty or larger than 8 MB.'); mkdirSync(billDir(app), { recursive: true }); name = `${id}-${Date.now()}.${ext}`; writeFileSync(join(billDir(app), name), buf); }
  const at = new Date().toISOString(); app.db.run('UPDATE purchase_lines SET received = qty WHERE purchase_id = ?', [id]);
  app.db.run("UPDATE purchases SET status = ?, received_at = ?, bill_no = ?, bill_file = ?, updated_at = ? WHERE id = ?", [p.paid_at ? 'paid' : 'received', at, billNo.trim().slice(0, 40) || p.bill_no, name, at, id]);
  for (const e of app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'ACC' AND e.status = 'active'")) if (e.id !== actor.id) app.notify.send({ employeeId: e.id, title: `To pay: ${p.vendor}, ${inr(p.total)}`, body: `${p.category}, received by ${actor.full_name}.${p.on_credit ? ` On credit${p.pay_by ? `, pay by ${p.pay_by}` : ''}.` : ''}`, link: `/office/${id}`, kind: 'info', email: false });
  audit(app.db, { entity: 'purchase', entityId: id, action: 'received', after: { billNo }, actorId: actor.id }); return mine(app, id);
}
export function purchaseBill(app: App, id: string): { body: Buffer; type: string } | null { const p = getPurchase(app, id); const f = p?.bill_file ? join(billDir(app), p.bill_file) : ''; if (!f || !f.startsWith(billDir(app)) || !existsSync(f)) return null; return { body: readFileSync(f), type: BILL_TYPES[(p!.bill_file.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' }; }
export interface Owed { vendor_id: string; vendor: string; bills: number; amount: number; credit: number; oldest: string | null; next_due: string | null; overdue: number }
/** What the company owes each vendor right now: goods received and not yet paid for. */
export function owedToVendors(app: App): Owed[] {
  const t = localDateString(new Date());
  return app.db.all<Owed>(`SELECT v.id AS vendor_id, v.name AS vendor, COUNT(*) AS bills, ROUND(SUM(p.total), 2) AS amount, ROUND(SUM(CASE WHEN p.on_credit = 1 THEN p.total ELSE 0 END), 2) AS credit, MIN(p.received_at) AS oldest, MIN(p.pay_by) AS next_due, ROUND(SUM(CASE WHEN p.pay_by IS NOT NULL AND p.pay_by < ? THEN p.total ELSE 0 END), 2) AS overdue
    FROM purchases p JOIN vendors v ON v.id = p.vendor_id WHERE p.status IN ('received', 'part_received') AND p.paid_at IS NULL GROUP BY v.id ORDER BY overdue DESC, amount DESC`, [t]);
}
