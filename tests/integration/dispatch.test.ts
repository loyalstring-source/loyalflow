// The last five steps of an order: full payment (Sales confirms, Accounts verifies), dispatch with insurance,
// shipment status, the implementation plan, and the delivery that closes the order.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, CEO, BDM, PRODUCTION_LEAD, SUPPORT_LEAD, SUPPORT_IC, DEV_LEAD, emp } from '../helpers.ts';
import * as os from '../../src/modules/orders/service.ts';
import * as mk from '../../src/modules/orders/making.ts';
import * as dp from '../../src/modules/orders/dispatch.ts';
import { decideTask } from '../../src/modules/tasks/service.ts';
import { saveRole, roleOf, ensureRoles } from '../../src/lib/roles.ts';
import { REPORTS } from '../../src/modules/reports/engine.ts';
import { localDateString, addDays as plus } from '../../src/lib/time.ts';

let s: TestServer; const ACC = 'mahesh.mapari@loyalstring.com'; let full = ''; let part = ''; const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const today = localDateString(new Date()); const addDays = (_d: string, n: number): string => localDateString(plus(new Date(), n));
before(async () => {
  s = await startServer(); const db = s.app.db; const b = emp(s.app, BDM); const at = new Date().toISOString();
  for (const t of ['order_ship_updates', 'order_bom', 'order_messages', 'payment_claims', 'order_lines']) db.run(`DELETE FROM ${t}`); db.run('UPDATE work_orders SET order_id = NULL'); db.run('DELETE FROM orders'); db.run('DELETE FROM payments_received');
  const mkOrder = async (n: number, total: number, paid: number): Promise<string> => {
    db.run(`INSERT INTO customers (id, name, contact_name, phone, email, owner_id, created_at) VALUES ('CD-${n}', 'Dispatch Customer ${n}', 'Asha Rao', '98200222${n}0', 'asha${n}@example.com', ?, ?)`, [b.id, at]);
    db.run(`INSERT INTO deals (id, customer_id, title, stage, value, owner_id, stage_since, won_at, created_at, updated_at) VALUES ('DD-${n}', 'CD-${n}', 'Tags and reader', 'won', ?, ?, ?, ?, ?, ?)`, [total, b.id, at, at, at, at]);
    db.run(`INSERT INTO estimates (id, number, version, deal_id, customer_id, status, estimate_date, valid_until, total, created_by, created_at, updated_at) VALUES ('ED-${n}', 'EST-800${n}', 1, 'DD-${n}', 'CD-${n}', 'sent', '2026-12-01', '2027-01-31', ?, ?, ?, ?)`, [total, b.id, at, at]);
    db.run(`INSERT INTO estimate_items (estimate_id, position, name, qty, unit, rate, amount) VALUES ('ED-${n}', 1, 'RFID jewellery tags', 1000, 'Nos', 50, ?)`, [total]);
    db.run(`INSERT INTO payments_received (id, batch_id, paid_on, amount, dedupe_key, created_at) VALUES ('PAYD-${n}', 'B', '2026-12-01', ?, 'kd${n}', ?)`, [paid, at]);
    const out = os.claimPayment(s.app, b, `PAYD-${n}`, { estimateId: `ED-${n}` }); await out.pending; return out.order.id;
  };
  full = await mkOrder(1, 59000, 59000); part = await mkOrder(2, 118000, 50000);
});
after(async () => { await s.close(); });
const ord = (id: string) => os.getOrder(s.app, id)!; const ship = (id: string) => dp.shipping(s.app, id);
const GO: dp.DispatchInput = { mode: 'courier', carrier: 'DTDC', trackingNo: 'D12345678', invoiceNo: 'INV-101', insured: true, insuredValue: 59000, insurer: 'New India Assurance', policyNo: 'OP-77' };

describe('full payment, dispatch and delivery', () => {
  test('nothing leaves before the payment is confirmed by Sales and verified by Accounts', async () => {
    const p = emp(s.app, PRODUCTION_LEAD); assert.match(dp.dispatchBlock(s.app, ord(full)), /not confirmed by the salesperson/);
    await assert.rejects(dp.dispatchOrder(s.app, p, ord(full), GO), /Full payment is not confirmed/);
    assert.throws(() => dp.verifyPayment(s.app, emp(s.app, ACC), ord(full), true, ''), /has not confirmed/);
    assert.throws(() => dp.confirmPayment(s.app, emp(s.app, DEV_LEAD), ord(full), ''), /confirmed by the salesperson/);
    dp.confirmPayment(s.app, emp(s.app, BDM), ord(full), ''); assert.ok(ship(full).pay_confirmed_at);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM tasks WHERE title LIKE 'Verify full payment%' AND status = 'open' AND link = ?", [`/orders/${full}`]), 'Accounts gets a task');
    assert.match(dp.dispatchBlock(s.app, ord(full)), /Accounts has not verified/);
    assert.throws(() => dp.verifyPayment(s.app, emp(s.app, BDM), ord(full), true, ''), /verified by Accounts/);
    assert.throws(() => dp.verifyPayment(s.app, emp(s.app, CEO), ord(full), true, ''), /verified by Accounts/, 'not even the CEO stands in for Accounts');
  });
  test('Accounts can send it back with a reason, and then verify once it is right', () => {
    const a = emp(s.app, ACC); assert.throws(() => dp.verifyPayment(s.app, a, ord(full), false, ''), /Say what is not settled/);
    dp.verifyPayment(s.app, a, ord(full), false, 'The NEFT of 1 Dec is not in the bank yet'); assert.equal(ship(full).pay_confirmed_at, null); assert.match(ship(full).pay_back_note, /NEFT/);
    dp.confirmPayment(s.app, emp(s.app, BDM), ord(full), ''); dp.verifyPayment(s.app, a, ord(full), true, ''); assert.ok(ship(full).pay_verified_at); assert.equal(ship(full).verifier, a.full_name);
    assert.equal(dp.dispatchBlock(s.app, ord(full)), ''); assert.equal(s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE title LIKE 'Verify full payment%' AND status = 'open' AND link = ?", [`/orders/${full}`])!.n, 0);
  });
  test('an order with money still to come needs a reason to be called settled', () => {
    assert.throws(() => dp.confirmPayment(s.app, emp(s.app, BDM), ord(part), ''), /is not claimed yet/);
  });
  test('only the COO lets an order go before full payment; others ask, and a role can be given the right', () => {
    const b = emp(s.app, BDM); const ceo = emp(s.app, CEO); const coo = emp(s.app, COO);
    assert.equal(dp.canOverride(s.app, coo), true); assert.equal(dp.canOverride(s.app, ceo), false, 'the CEO does not have it unless given'); assert.equal(dp.canOverride(s.app, emp(s.app, ACC)), false);
    assert.throws(() => dp.allowDispatch(s.app, ceo, ord(part), 'Trusted customer'), /Only the COO/);
    assert.throws(() => dp.askOverride(s.app, b, ord(part), 'pls'), /Say why/);
    dp.askOverride(s.app, b, ord(part), 'Customer opening on Friday, balance by cheque on delivery'); assert.equal(ship(part).override_asked, 1);
    const task = s.app.db.get<{ id: string; assignee_id: string }>("SELECT id, assignee_id FROM tasks WHERE type = 'dispatch' AND status = 'open'")!; assert.equal(task.assignee_id, coo.id);
    assert.throws(() => decideTask(s.app, ceo, task.id, 'approved', 'ok'), /Only the COO/); assert.equal(ship(part).override_at, null, 'the CEO approving the task changes nothing');
    decideTask(s.app, coo, task.id, 'approved', ''); assert.ok(ship(part).override_at); assert.match(ship(part).override_reason, /cheque on delivery/); assert.equal(dp.dispatchBlock(s.app, ord(part)), '');
    // The right can be handed to a role in Settings, Roles.
    ensureRoles(s.app.db); const role = roleOf(s.app.db, ceo); saveRole(s.app.db, coo.id, role.id, { perms: { ...role.perms, orders: 'manage' } }); assert.equal(dp.canOverride(s.app, emp(s.app, CEO)), true);
    saveRole(s.app.db, coo.id, role.id, { perms: { ...role.perms, orders: 'work' } }); assert.equal(dp.canOverride(s.app, emp(s.app, CEO)), false);
  });
  test('manufacturing in hand blocks dispatch until laser marking and data binding are done', async () => {
    const p = emp(s.app, PRODUCTION_LEAD); mk.startOrder(s.app, p, ord(full)); assert.match(dp.dispatchBlock(s.app, ord(full)), /Manufacturing is not finished/);
    await mk.sendDesign(s.app, p, ord(full), { base64: PNG, name: 'tag.png' }, 'http://x'); await mk.decideDesign(s.app, ord(full), 'approved', 'Asha Rao', '', p); await mk.startMaking(s.app, p, ord(full));
    mk.stepDone(s.app, p, ord(full), 'laser'); mk.stepDone(s.app, p, ord(full), 'binding'); assert.equal(ord(full).stage, 'ready'); assert.equal(dp.dispatchBlock(s.app, ord(full)), '');
  });
  test('dispatch needs the courier, tracking number, invoice and insurance; Support and Sales get the implementation to plan', async () => {
    const p = emp(s.app, PRODUCTION_LEAD); const before = s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM order_messages WHERE order_id = ? AND kind = 'order_dispatched'", [full])!.n;
    await assert.rejects(dp.dispatchOrder(s.app, emp(s.app, BDM), ord(full), GO), /entered by Production/);
    await assert.rejects(dp.dispatchOrder(s.app, p, ord(full), { ...GO, trackingNo: '' }), /tracking/);
    await assert.rejects(dp.dispatchOrder(s.app, p, ord(full), { ...GO, invoiceNo: '' }), /invoice number/);
    await assert.rejects(dp.dispatchOrder(s.app, p, ord(full), { ...GO, insured: false }), /go with insurance/);
    await assert.rejects(dp.dispatchOrder(s.app, p, ord(full), { ...GO, insurer: '' }), /insurance company/);
    await dp.dispatchOrder(s.app, p, ord(full), { ...GO, expectedOn: addDays(today, 3) }, { base64: PNG, name: 'box.png' });
    const sh = ship(full); assert.equal(ord(full).stage, 'dispatched'); assert.equal(sh.carrier, 'DTDC'); assert.equal(sh.insured, 1); assert.equal(sh.insured_value, 59000); assert.ok(sh.pack_photo); assert.ok(dp.shipFile(s.app, full, 'packing'));
    assert.equal(s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM order_messages WHERE order_id = ? AND kind = 'order_dispatched'", [full])!.n, before + 2, 'email and WhatsApp to the customer');
    const tasks = s.app.db.all<{ assignee_id: string }>("SELECT assignee_id FROM tasks WHERE title LIKE 'Plan implementation%' AND link = ? AND status = 'open'", [`/orders/${full}`]).map((t) => t.assignee_id);
    assert.ok(tasks.includes(emp(s.app, BDM).id) && tasks.length === 2, 'one for the salesperson, one for Support');
    assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE 'Dispatched:%'", [emp(s.app, SUPPORT_IC).id]), 'Support is told');
    await assert.rejects(dp.dispatchOrder(s.app, p, ord(full), GO), /already been dispatched/);
  });
  test('an order allowed before payment can go without insurance only with a reason, and shows in the pending report', async () => {
    const p = emp(s.app, PRODUCTION_LEAD); await dp.dispatchOrder(s.app, p, ord(part), { mode: 'hand', carrier: '', trackingNo: '', invoiceNo: 'INV-102', insured: false, noInsuranceReason: 'Hand delivered by our own staff in the same city' });
    assert.equal(ship(part).insured, 0); assert.equal(ord(part).stage, 'dispatched');
    const ctx = { from: addDays(today, -5), to: today, departmentId: '', personId: '', people: null, viewer: emp(s.app, COO) };
    const pending = REPORTS.find((r) => r.key === 'orders-payment-pending')!.run(s.app, ctx); const row = pending.rows.find((r) => (r[0] as { text: string }).text === part)!;
    assert.equal(row[6], 68000); assert.equal(row[7], 'Dispatch allowed before payment'); assert.ok(!pending.rows.some((r) => (r[0] as { text: string }).text === full), 'the fully paid, verified order is not pending');
    const sent = REPORTS.find((r) => r.key === 'orders-dispatched')!.run(s.app, ctx); assert.equal(sent.rows.length, 2); assert.match(String(sent.note), /1 without insurance, 1 before full payment/);
    const stages = REPORTS.find((r) => r.key === 'orders-by-stage')!.run(s.app, ctx); assert.equal(stages.rows.find((r) => r[0] === 'Dispatched')![1], 2);
  });
  test('shipment status goes to the customer and Support; a hold-up needs a note', async () => {
    const sup = emp(s.app, SUPPORT_IC); await assert.rejects(dp.shipUpdate(s.app, emp(s.app, DEV_LEAD), ord(full), 'in_transit', ''), /Production, Support or the salesperson/);
    await assert.rejects(dp.shipUpdate(s.app, sup, ord(full), 'held', ''), /what has happened/);
    await dp.shipUpdate(s.app, sup, ord(full), 'out_for_delivery', ''); assert.equal(ship(full).ship_status, 'out_for_delivery'); assert.equal(dp.shipUpdates(s.app, full).length, 2);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM order_messages WHERE order_id = ? AND kind = 'shipment_update'", [full]));
    // With the customer switch off, staff still hear of it but the customer gets nothing.
    mk.setNotify(s.app, emp(s.app, PRODUCTION_LEAD), ord(full), false); const n = s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM order_messages WHERE order_id = ?', [full])!.n;
    await dp.shipUpdate(s.app, sup, ord(full), 'held', 'Stuck at the Pune hub for a day'); assert.equal(s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM order_messages WHERE order_id = ?', [full])!.n, n); mk.setNotify(s.app, emp(s.app, PRODUCTION_LEAD), ord(full), true);
  });
  test('Support or Sales plan the implementation: date, place and who; the plan can be changed', async () => {
    const lead = emp(s.app, SUPPORT_LEAD); const ic = emp(s.app, SUPPORT_IC);
    await assert.rejects(dp.planImplementation(s.app, emp(s.app, DEV_LEAD), ord(full), { on: addDays(today, 4), mode: 'onsite', personId: ic.id }), /planned by Support and Sales/);
    await assert.rejects(dp.planImplementation(s.app, lead, ord(full), { on: addDays(today, -1), mode: 'onsite', personId: ic.id }), /cannot be in the past/);
    await assert.rejects(dp.planImplementation(s.app, lead, ord(full), { on: addDays(today, 4), mode: 'onsite', personId: emp(s.app, BDM).id }), /who from Support/);
    await dp.planImplementation(s.app, lead, ord(full), { on: addDays(today, 4), mode: 'onsite', personId: ic.id, note: 'Two counters' }); assert.equal(ship(full).impl_on, addDays(today, 4)); assert.equal(ship(full).impl_name, ic.full_name);
    assert.equal(s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE title LIKE 'Plan implementation%' AND link = ? AND status = 'open'", [`/orders/${full}`])!.n, 0, 'the planning tasks are closed');
    assert.ok(s.app.db.get("SELECT 1 AS x FROM tasks WHERE title LIKE 'Implementation:%' AND assignee_id = ? AND status = 'open'", [ic.id]));
    await dp.planImplementation(s.app, emp(s.app, BDM), ord(full), { on: addDays(today, 6), mode: 'remote', personId: ic.id }); assert.equal(ship(full).impl_mode, 'remote');
    assert.equal(s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE title LIKE 'Implementation:%' AND link = ? AND status = 'open'", [`/orders/${full}`])!.n, 1, 'one task, for the new date');
  });
  test('Production confirms delivery, which closes the order', async () => {
    const p = emp(s.app, PRODUCTION_LEAD); await assert.rejects(dp.confirmDelivery(s.app, emp(s.app, SUPPORT_IC), ord(full), { receivedBy: 'Asha' }), /confirmed by Production/);
    await assert.rejects(dp.confirmDelivery(s.app, p, ord(full), { receivedBy: '' }), /who received/); await assert.rejects(dp.confirmDelivery(s.app, p, ord(full), { receivedBy: 'Asha', on: addDays(today, 1) }), /in the future/);
    await dp.confirmDelivery(s.app, p, ord(full), { receivedBy: 'Asha Rao' }, { base64: PNG, name: 'pod.png' }); assert.equal(ord(full).stage, 'closed'); assert.equal(ship(full).received_by, 'Asha Rao'); assert.ok(dp.shipFile(s.app, full, 'delivery'));
    assert.ok(s.app.db.get("SELECT 1 AS x FROM order_messages WHERE order_id = ? AND kind = 'order_delivered'", [full])); assert.equal(os.listOrders(s.app, emp(s.app, COO), { open: true }).some((o) => o.id === full), false);
  });
  test('the order page shows each step to the right person', async () => {
    const page = async (who: string, id: string) => { const c = new Client(s.base); await c.login(who); return (await c.get(`/orders/${id}`)).text(); };
    const coo = await page(COO, part); assert.match(coo, /Full payment/); assert.match(coo, /Dispatch allowed before full payment/); assert.match(coo, /Confirm delivery and close the order/); assert.match(coo, /Save the plan/);
    const sup = await page(SUPPORT_IC, part); assert.match(sup, /Record and tell the customer/); assert.doesNotMatch(sup, /Confirm delivery and close the order/);
    const closed = await page(PRODUCTION_LEAD, full); assert.match(closed, /Delivered · order closed/); assert.doesNotMatch(closed, /Record and tell the customer/);
    const c = new Client(s.base); await c.login(ACC); const r = await c.postJson(`/orders/${part}/pay/verify`, {}); assert.equal(r.status, 409);
    const d = new Client(s.base); await d.login(PRODUCTION_LEAD); const ok = await d.postJson(`/orders/${part}/delivered`, { receivedBy: 'Counter staff' }); assert.equal(ok.status, 200); assert.equal(ord(part).stage, 'closed');
    const rep = new Client(s.base); await rep.login(COO); for (const k of ['orders-by-stage', 'orders-open-age', 'orders-dispatched', 'orders-payment-pending', 'orders-unclaimed-payments']) assert.equal((await rep.get(`/reports/${k}`)).status, 200, k);
  });
});
