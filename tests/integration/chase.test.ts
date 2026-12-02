// What is waiting on whom (the morning list), joining and leaving checklists, the customer's tracking page, and the old purchase screens being closed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, CEO, HR, BDM, SUPPORT_IC, DEV_LEAD, PRODUCTION_LEAD, emp } from '../helpers.ts';
import * as os from '../../src/modules/orders/service.ts';
import * as dp from '../../src/modules/orders/dispatch.ts';
import * as as from '../../src/modules/assets/service.ts';
import * as cl from '../../src/modules/people/checklists.ts';
import * as money from '../../src/modules/money/service.ts';
import { allWaiting, waitingFor, stuckByTeam, chaseDigest } from '../../src/modules/nudges/chase.ts';

let s: TestServer; const ACC = 'mahesh.mapari@loyalstring.com'; let orderId = '';
before(async () => {
  s = await startServer(); const db = s.app.db; const b = emp(s.app, BDM); const old = new Date(Date.now() - 4 * 86_400_000).toISOString();
  for (const t of ['order_ship_updates', 'order_bom', 'order_messages', 'payment_claims', 'order_lines']) db.run(`DELETE FROM ${t}`); db.run('UPDATE work_orders SET order_id = NULL'); db.run('DELETE FROM orders'); db.run('DELETE FROM payments_received');
  for (const t of ['asset_events', 'asset_transfers', 'asset_holders', 'assets', 'people_checklist_items', 'people_checklists']) db.run(`DELETE FROM ${t}`); db.run("UPDATE purchases SET status = 'cancelled'"); db.run("DELETE FROM money_settings WHERE key = 'petty_holders'"); db.run("DELETE FROM expense_ledger WHERE party = 'petty'");
  db.run("INSERT INTO customers (id, name, contact_name, phone, email, owner_id, created_at) VALUES ('CW-1', 'Waiting Jewellers', 'Ravi Kumar', '9820033333', 'ravi@example.com', ?, ?)", [b.id, old]);
  db.run("INSERT INTO deals (id, customer_id, title, stage, value, owner_id, stage_since, won_at, created_at, updated_at) VALUES ('DW-1', 'CW-1', 'Tags', 'won', 50000, ?, ?, ?, ?, ?)", [b.id, old, old, old, old]);
  db.run("INSERT INTO estimates (id, number, version, deal_id, customer_id, status, estimate_date, valid_until, total, created_by, created_at, updated_at) VALUES ('EW-1', 'EST-6001', 1, 'DW-1', 'CW-1', 'sent', '2026-11-20', '2027-01-31', 59000, ?, ?, ?)", [b.id, old, old]);
  db.run("INSERT INTO estimate_items (estimate_id, position, name, qty, unit, rate, amount) VALUES ('EW-1', 1, 'RFID jewellery tags', 1000, 'Nos', 50, 50000)");
  db.run("INSERT INTO payments_received (id, batch_id, paid_on, amount, dedupe_key, created_at) VALUES ('PAYW-1', 'B', '2026-11-25', 59000, 'kw1', ?)", [old]);
  db.run("INSERT INTO payments_received (id, batch_id, paid_on, amount, payer, dedupe_key, created_at) VALUES ('PAYW-2', 'B', '2026-11-20', 12000, 'UNKNOWN PAYER', 'kw2', ?)", [old]);
  const out = os.claimPayment(s.app, b, 'PAYW-1', { estimateId: 'EW-1' }); await out.pending; orderId = out.order.id; db.run('UPDATE orders SET created_at = ? WHERE id = ?', [old, orderId]);
});
after(async () => { await s.close(); });
const keys = (who: string) => waitingFor(s.app, emp(s.app, who)).map((w) => w.key.split(':')[0]);

describe('what is waiting, and on whom', () => {
  test('each thing lands on the person or team that has to act, and clears when it is done', () => {
    assert.ok(keys(BDM).includes('unclaimed'), 'an old unclaimed payment waits on Sales'); assert.ok(keys(BDM).includes('call'), 'the welcome call waits on the salesperson'); assert.ok(keys(BDM).includes('pay'), 'fully claimed, so full payment is to be confirmed');
    assert.ok(keys(PRODUCTION_LEAD).includes('nottaken'), 'an order placed days ago and not taken up waits on Production'); assert.equal(keys(DEV_LEAD).length, 0, 'nothing for a team that is not part of it');
    os.welcomeCallDone(s.app, emp(s.app, BDM), os.getOrder(s.app, orderId)!, ''); dp.confirmPayment(s.app, emp(s.app, BDM), os.getOrder(s.app, orderId)!, '');
    assert.ok(!keys(BDM).includes('call') && !keys(BDM).includes('pay')); assert.ok(keys(ACC).includes('verify'), 'now it waits on Accounts');
    dp.verifyPayment(s.app, emp(s.app, ACC), os.getOrder(s.app, orderId)!, true, ''); assert.ok(!keys(ACC).includes('verify'));
  });
  test('assets and office money are on the list too', () => {
    const hr = emp(s.app, HR); const a = as.saveAsset(s.app, hr, null, { type: 'Laptop', name: 'Chase laptop' }); as.giveAsset(s.app, hr, a.id, emp(s.app, SUPPORT_IC).id);
    s.app.db.run('UPDATE asset_holders SET given_at = ? WHERE asset_id = ?', [new Date(Date.now() - 2 * 86_400_000).toISOString(), a.id]); assert.ok(keys(SUPPORT_IC).includes('ack'), 'not confirmed for a day');
    as.acknowledge(s.app, emp(s.app, SUPPORT_IC), a.id); assert.ok(!keys(SUPPORT_IC).includes('ack'));
    as.askTransfer(s.app, emp(s.app, SUPPORT_IC), a.id, { toId: emp(s.app, DEV_LEAD).id, reason: 'Changing teams' }); assert.ok(keys(HR).includes('handover'));
    as.saveAsset(s.app, hr, null, { type: 'Subscription', name: 'Unused plan', seats: 3, monthlyCost: 3000 }); assert.ok(keys(HR).includes('seats'));
  });
  test('the COO sees everything grouped by team, and the morning list goes once a day', () => {
    const teams = stuckByTeam(s.app); assert.ok(teams.some((t) => t.team === 'Sales') && teams.some((t) => t.team === 'Production') && teams.some((t) => t.team === 'HR'));
    const monday = new Date('2026-12-07T05:00:00Z'); const before = s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE link = '/waiting'")!.n;
    const sent = chaseDigest(s.app, monday); assert.ok(sent >= 3); assert.equal(chaseDigest(s.app, monday), 0, 'not twice on the same day');
    assert.equal(s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE link = '/waiting'")!.n, before + sent);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND link = '/waiting' AND title LIKE '%stuck today%'", [emp(s.app, COO).id])); assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE '%waiting on you today'", [emp(s.app, PRODUCTION_LEAD).id]));
    assert.equal(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND link = '/waiting'", [emp(s.app, DEV_LEAD).id]), undefined, 'nobody is told when nothing waits on them');
    assert.ok(allWaiting(s.app).length >= 4);
  });
});

describe('joining and leaving checklists', () => {
  test('a leaving checklist cannot be closed while assets, seats or petty cash are still with the person', () => {
    const hr = emp(s.app, HR); const who = emp(s.app, SUPPORT_IC); assert.throws(() => cl.startChecklist(s.app, emp(s.app, BDM), who.id, 'leaving'), /started by HR/);
    const c = cl.startChecklist(s.app, hr, who.id, 'leaving'); assert.equal(cl.startChecklist(s.app, hr, who.id, 'leaving').id, c.id, 'one open list at a time'); const list = cl.items(s.app, c.id); assert.equal(list.length, 9);
    const step = (k: string) => list.find((i) => i.key === k)!.id; money.savePettyHolders(s.app, emp(s.app, ACC), [who.id]); money.pettyGive(s.app, emp(s.app, ACC), who.id, { amount: 500 });
    assert.match(cl.blocker(s.app, c, 'assets'), /Chase laptop/); assert.match(cl.blocker(s.app, c, 'money'), /petty cash/);
    assert.throws(() => cl.tick(s.app, hr, step('assets'), { done: true }), /not yet/); assert.throws(() => cl.tick(s.app, emp(s.app, DEV_LEAD), step('email'), { done: true }), /worked by HR/);
    for (const i of list) if (!['assets', 'money', 'access'].includes(i.key)) cl.tick(s.app, hr, i.id, { done: true });
    assert.throws(() => cl.closeChecklist(s.app, hr, c.id), /still open/);
    for (const t of as.listTransfers(s.app, { pending: true })) as.decideTransfer(s.app, hr, t.id, 'declined', 'Leaving the company'); for (const a of as.assetsOf(s.app, who.id)) as.takeBack(s.app, hr, a.id, who.id);
    s.app.db.run("DELETE FROM expense_ledger WHERE party = 'petty' AND employee_id = ?", [who.id]); s.app.db.run("UPDATE employees SET status = 'inactive' WHERE id = ?", [who.id]);
    for (const k of ['assets', 'money', 'access']) cl.tick(s.app, hr, step(k), { done: true }); assert.throws(() => cl.closeChecklist(s.app, emp(s.app, ACC), c.id), /closed by HR/);
    assert.equal(cl.closeChecklist(s.app, hr, c.id).status, 'done'); s.app.db.run("UPDATE employees SET status = 'active' WHERE id = ?", [who.id]);
  });
  test('adding a person starts their joining checklist; a step can be marked not needed with a reason', async () => {
    const c = new Client(s.base); await c.login(COO); const r = await c.postJson('/people', { full_name: 'New Joiner Test', email: 'new.joiner@loyalstring.com', designation: 'Support Engineer', department_id: emp(s.app, SUPPORT_IC).department_id, functional_role: 'ic', status: 'active', join_date: '2026-12-01' }); assert.equal(r.status, 200);
    const e = s.app.db.get<{ id: string }>("SELECT id FROM employees WHERE email = 'new.joiner@loyalstring.com'")!; const list = cl.checklistOf(s.app, e.id, 'joining')!; assert.equal(list.status, 'open');
    const sim = cl.items(s.app, list.id).find((i) => i.key === 'sim')!; assert.throws(() => cl.tick(s.app, emp(s.app, HR), sim.id, { done: true, na: true }), /why this step is not needed/); cl.tick(s.app, emp(s.app, HR), sim.id, { done: true, na: true, note: 'Desk role' }); assert.equal(cl.items(s.app, list.id).find((i) => i.key === 'sim')!.na, 1);
    for (const p of ['/people/checklists', `/people/checklists/${list.id}`, '/waiting']) assert.equal((await c.get(p)).status, 200, p);
    const h = new Client(s.base); await h.login(HR); assert.equal((await h.get(`/people/checklists/${list.id}`)).status, 200); const d = new Client(s.base); await d.login(DEV_LEAD); assert.equal((await d.get('/people/checklists')).status, 403); assert.equal((await d.get('/waiting')).status, 200);
  });
});

describe('the customer tracking page and the closed old screens', () => {
  test('the customer opens their link without logging in and sees the steps, with no prices', async () => {
    const link = os.trackLink(s.app, orderId); assert.equal(os.trackLink(s.app, orderId), link, 'the link does not change'); const pub = new Client(s.base); const page = await pub.get(new URL(link).pathname); assert.equal(page.status, 200);
    const text = await page.text(); assert.match(text, /Your order/); assert.match(text, /RFID jewellery tags/); assert.doesNotMatch(text, /59,000|50,000|₹/); assert.equal((await pub.get('/t/not-a-real-token')).status, 404);
    await dp.dispatchOrder(s.app, emp(s.app, PRODUCTION_LEAD), os.getOrder(s.app, orderId)!, { mode: 'courier', carrier: 'DTDC', trackingNo: 'D55512345', invoiceNo: 'INV-9', insured: true, insuredValue: 59000, insurer: 'New India' });
    const after2 = await (await pub.get(new URL(link).pathname)).text(); assert.match(after2, /DTDC, tracking number D55512345/);
    const msg = s.app.db.get<{ body: string }>("SELECT body FROM order_messages WHERE order_id = ? AND kind = 'order_dispatched' LIMIT 1", [orderId])!; assert.ok(msg.body.includes(link), 'messages carry the tracking link');
  });
  test('the old purchase request form is gone and the old item list takes no new entries', async () => {
    const c = new Client(s.base); await c.login(COO); assert.equal((await c.get('/approvals/purchase/new')).status, 404); assert.ok((await c.postJson('/purchases', { title: 'Old way', amount: 500 })).status >= 400);
    assert.equal((await c.postJson('/procurement', { item: 'Old item', qty: 1 })).status, 410); const page = await (await c.get('/procurement')).text(); assert.match(page, /Forecast and material check/); assert.doesNotMatch(page, /Add item/);
    assert.match(await (await c.get('/approvals')).text(), /Office purchase/); void CEO;
  });
});
