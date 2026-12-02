// From a closed deal to an order: the bank sheet, the claim, the order, the customer messages and who sees what.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SALES_HEAD, SUPPORT_IC, PRODUCTION_LEAD, DEV_LEAD, emp } from '../helpers.ts';
import * as os from '../../src/modules/orders/service.ts';
import { waHook, waNumber } from '../../src/lib/whatsapp.ts';
import { sentMails } from '../../src/lib/mailer.ts';

let s: TestServer; const ACC = 'mahesh.mapari@loyalstring.com'; let dealId = ''; let otherDeal = '';
const SHEET = ['Account statement,,,,', 'Value Date,Instruments ID,Description,Debit Amount (INR),Credit Amount (INR),Balance',
  '01/12/2026,,NEFT-YESIG6335002E4D3-DEEPA JEWELLERS LIMITED-INTERNA OTHER YESB00-000681300004330-YESB0000001,,"1,00,000.00","5,00,000.00"',
  '01/12/2026,,INF/INFT/046887931661/SHREEJI JEWELLE,,"12,272.00","5,12,272.00"', '01/12/2026,,MMT/IMPS/633517833174/0/PRAKASHJEW/Bank of Baroda,,"1,20,000.00","6,32,272.00"',
  '02/12/2026,,NEFT-OUT-VENDOR PAYMENT,"45,000.00",,"5,87,272.00"'].join('\n');
before(async () => {
  s = await startServer(); const db = s.app.db; const b = emp(s.app, BDM); const at = new Date().toISOString();
  for (const t of ['order_messages', 'payment_claims', 'order_lines', 'order_bom']) db.run(`DELETE FROM ${t}`); db.run('UPDATE work_orders SET order_id = NULL'); db.run('DELETE FROM orders'); db.run('DELETE FROM payments_received');
  db.run("INSERT INTO customers (id, name, contact_name, phone, email, owner_id, created_at) VALUES ('CX-DJ', 'Deepa Jewellers Limited', 'Deepa Shah', '9820012345', 'deepa@example.com', ?, ?)", [b.id, at]);
  db.run("INSERT INTO customers (id, name, contact_name, phone, email, owner_id, created_at) VALUES ('CX-PJ', 'Prakash Jewellers', 'Prakash', '', '', ?, ?)", [b.id, at]);
  db.run("INSERT INTO deals (id, customer_id, title, stage, value, owner_id, stage_since, won_at, created_at, updated_at) VALUES ('DX-1', 'CX-DJ', 'RFID tags and reader', 'won', 180000, ?, ?, ?, ?, ?)", [b.id, at, at, at, at]);
  db.run("INSERT INTO deals (id, customer_id, title, stage, value, owner_id, stage_since, won_at, created_at, updated_at) VALUES ('DX-2', 'CX-PJ', 'Jewellery tags', 'won', 120000, ?, ?, ?, ?, ?)", [b.id, at, at, at, at]);
  dealId = 'DX-1'; otherDeal = 'DX-2';
  const est = (id: string, number: string, deal: string, cust: string, total: number, date: string, status = 'sent') => { db.run("INSERT INTO estimates (id, number, version, deal_id, customer_id, status, estimate_date, valid_until, total, created_by, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?, ?, '2027-01-31', ?, ?, ?, ?)", [id, number, deal, cust, status, date, total, b.id, at, at]);
    db.run("INSERT INTO estimate_items (estimate_id, position, name, qty, unit, rate, amount) VALUES (?, 1, 'RFID jewellery tags', 500, 'Nos', 300, ?), (?, 2, 'Handheld reader', 1, 'Nos', 30000, 30000)", [id, total - 30000, id]); };
  // Deepa has two unpaid estimates on two deals (one still open), Prakash has one, and a draft that must not be offered.
  db.run("INSERT INTO deals (id, customer_id, title, stage, value, owner_id, stage_since, created_at, updated_at) VALUES ('DX-3', 'CX-DJ', 'Second showroom', 'negotiation', 90000, ?, ?, ?, ?)", [b.id, at, at, at]);
  est('EX-1', 'EST-9001', 'DX-1', 'CX-DJ', 212400, '2026-11-20'); est('EX-3', 'EST-9003', 'DX-3', 'CX-DJ', 106200, '2026-11-28'); est('EX-2', 'EST-9002', 'DX-2', 'CX-PJ', 141600, '2026-11-25'); est('EX-4', 'EST-9004', 'DX-2', 'CX-PJ', 50000, '2026-11-26', 'draft');
});
after(async () => { waHook.send = null; await s.close(); });

describe('orders', () => {
  test('a bank narration gives the way of paying, the reference and the payer', () => {
    assert.deepEqual(os.readNarration('NEFT-YESIG6335002E4D3-DEEPA JEWELLERS LIMITED-INTERNA OTHER YESB00-000681300004330-YESB0000001'), { mode: 'NEFT', reference: 'YESIG6335002E4D3', payer: 'DEEPA JEWELLERS LIMITED' });
    assert.deepEqual(os.readNarration('INF/INFT/046887931661/SHREEJI JEWELLE'), { mode: 'Bank transfer', reference: '046887931661', payer: 'SHREEJI JEWELLE' });
    assert.deepEqual(os.readNarration('MMT/IMPS/633517833174/0/PRAKASHJEW/Bank of Baroda'), { mode: 'IMPS', reference: '633517833174', payer: 'PRAKASHJEW' });
  });
  test('only Accounts uploads; money in is taken, money out is left, and a second upload adds nothing', () => {
    assert.throws(() => os.uploadPayments(s.app, emp(s.app, BDM), 'bank.csv', Buffer.from(SHEET)), /Only Accounts/);
    const r = os.uploadPayments(s.app, emp(s.app, ACC), 'bank.csv', Buffer.from(SHEET)); assert.equal(r.added, 3); assert.equal(r.skipped, 1); assert.equal(r.amount, 232272);
    const again = os.uploadPayments(s.app, emp(s.app, ACC), 'bank.csv', Buffer.from(SHEET)); assert.equal(again.added, 0); assert.equal(again.duplicates, 3);
    const list = os.listPayments(s.app); assert.equal(list.length, 3); const d = list.find((p) => p.amount === 100000)!; assert.equal(d.paid_on, '2026-12-01'); assert.equal(d.payer, 'DEEPA JEWELLERS LIMITED'); assert.equal(d.mode, 'NEFT');
    assert.throws(() => os.uploadPayments(s.app, emp(s.app, ACC), 'x.csv', Buffer.from('Name,City\nA,B')), /no column/);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE '%payments to claim'", [emp(s.app, BDM).id]));
  });
  test('the salesperson says who paid: customer, then one of that customer\'s unpaid estimates; several estimates need a confirmation', async () => {
    const b = emp(s.app, BDM); const pay = os.listPayments(s.app).find((p) => p.amount === 100000)!; const sent: string[] = []; waHook.send = async (to, t) => { sent.push(`${to}:${t.name}`); return { ok: true, status: 'sent', detail: 'ok' }; };
    const cust = os.claimCustomers(s.app, b, pay.payer); assert.equal(cust[0].id, 'CX-DJ'); assert.equal(cust[0].likely, 1); assert.equal(cust[0].estimates, 2); assert.ok(cust.some((c) => c.id === 'CX-PJ' && c.estimates === 1), 'the draft is not counted');
    const ests = os.unpaidEstimates(s.app, b, 'CX-DJ'); assert.deepEqual(ests.map((e) => e.number), ['EST-9003', 'EST-9001'], 'newest first');
    assert.throws(() => os.claimPayment(s.app, emp(s.app, SUPPORT_IC), pay.id, { estimateId: 'EX-1' }), /sales team/);
    assert.throws(() => os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-4' }), /unpaid estimates/); // a draft cannot be claimed against
    assert.throws(() => os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-1', amount: 60000 }), /2 unpaid estimates[\s\S]*EST-9001/);
    assert.throws(() => os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-1', amount: 100001, confirmed: true }), /left to claim/);
    const mails = sentMails.length; const out = os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-1', amount: 60000, note: 'Advance', confirmed: true }); await out.pending;
    assert.equal(out.created, true); const o = os.getOrder(s.app, out.order.id)!; assert.equal(o.value, 212400, 'the estimate total with tax'); assert.equal(o.received, 60000); assert.equal(o.balance, 152400); assert.equal(o.stage, 'placed'); assert.equal(o.estimate_number, 'EST-9001');
    assert.deepEqual(os.orderLines(s.app, o.id).map((l) => l.name), ['RFID jewellery tags', 'Handheld reader']); assert.equal(os.getPayment(s.app, pay.id)!.status, 'part'); assert.equal(os.getPayment(s.app, pay.id)!.left, 40000);
    assert.equal(os.unpaidEstimates(s.app, b, 'CX-DJ').find((e) => e.id === 'EX-1')!.balance, 152400);
    // The customer is told by email and WhatsApp, Production and Support are notified, and the salesperson has the welcome call.
    const msgs = os.orderMessages(s.app, o.id); assert.deepEqual(msgs.map((m) => `${m.channel}:${m.status}`), ['email:sent', 'whatsapp:sent']); assert.equal(sentMails.length, mails + 1); assert.match(sentMails[sentMails.length - 1].text, new RegExp(o.id));
    assert.deepEqual(sent, [`${waNumber('9820012345')}:order_placed`]);
    for (const who of [PRODUCTION_LEAD, SUPPORT_IC]) assert.ok(s.app.db.get('SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE ?', [emp(s.app, who).id, `New order ${o.id}%`]), who);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM tasks WHERE id = ? AND assignee_id = ? AND status = 'open'", [o.welcome_task_id, b.id]));
    // A second claim on the same estimate adds to the same order and sends nothing more.
    const two = os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-1', confirmed: true }); await two.pending; assert.equal(two.created, false); assert.equal(two.order.id, o.id); assert.equal(two.order.received, 100000); assert.equal(os.orderMessages(s.app, o.id).length, 2); assert.equal(os.getPayment(s.app, pay.id)!.status, 'claimed');
    assert.throws(() => os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-1', confirmed: true }), /fully claimed/);
  });
  test('one unpaid estimate needs no confirmation; without the WhatsApp keys the message waits to be sent by hand', async () => {
    waHook.send = null; const b = emp(s.app, BDM); const pay = os.listPayments(s.app).find((p) => p.amount === 120000)!;
    const out = os.claimPayment(s.app, b, pay.id, { estimateId: 'EX-2' }); await out.pending; assert.equal(out.created, true); assert.equal(out.order.value, 141600); assert.deepEqual(os.orderMessages(s.app, out.order.id).map((m) => m.status), ['no_address', 'no_address']);
    s.app.db.run("UPDATE customers SET phone = '98200 55555' WHERE id = 'CX-PJ'"); const o = os.getOrder(s.app, out.order.id)!; const m = await os.sendOrderMessage(s.app, o, 'order_placed', 'whatsapp', '', os.placedText(o, os.orderLines(s.app, o.id)));
    assert.equal(m.status, 'to_send'); assert.match(os.handLink(m), /^https:\/\/wa\.me\/919820055555\?text=/); os.markSentByHand(s.app, b, o, m.id); assert.equal(os.orderMessages(s.app, o.id).find((x) => x.id === m.id)!.status, 'sent');
  });
  test('Accounts can set a payment aside or undo a wrong claim; the welcome call closes its task', () => {
    const acc = emp(s.app, ACC); const b = emp(s.app, BDM); const small = os.listPayments(s.app).find((p) => p.amount === 12272)!;
    assert.throws(() => os.ignorePayment(s.app, b, small.id, 'refund'), /Only Accounts/); os.ignorePayment(s.app, acc, small.id, 'Refund from a vendor'); assert.throws(() => os.claimPayment(s.app, b, small.id, { estimateId: 'EX-1', confirmed: true }), /set this payment aside/); os.restorePayment(s.app, acc, small.id);
    const o = os.orderOfDeal(s.app, dealId)!; const c = os.orderClaims(s.app, o.id)[0]; assert.equal(c.estimate_number, 'EST-9001'); assert.throws(() => os.undoClaim(s.app, b, c.id, 'wrong'), /Only Accounts/); os.undoClaim(s.app, acc, c.id, 'Belongs to another estimate');
    assert.equal(os.getOrder(s.app, o.id)!.received, 40000); assert.equal(os.listPayments(s.app).find((p) => p.amount === 100000)!.left, 60000);
    os.welcomeCallDone(s.app, b, o, 'Wants delivery before the 20th'); const after = os.getOrder(s.app, o.id)!; assert.ok(after.welcome_call_at); assert.equal(after.notes, 'Wants delivery before the 20th'); assert.equal(s.app.db.get<{ status: string }>('SELECT status FROM tasks WHERE id = ?', [o.welcome_task_id])!.status, 'done');
  });
  test('who sees orders: Sales their own, Production, Support and Accounts all, other teams none; the stage follows production', async () => {
    const o = os.orderOfDeal(s.app, dealId)!; assert.equal(os.listOrders(s.app, emp(s.app, BDM)).length, 2); assert.ok(os.listOrders(s.app, emp(s.app, SALES_HEAD)).length >= 2);
    for (const who of [PRODUCTION_LEAD, SUPPORT_IC, ACC, COO]) assert.equal(os.listOrders(s.app, emp(s.app, who)).length, 2, who);
    assert.equal(os.listOrders(s.app, emp(s.app, DEV_LEAD)).length, 0); assert.throws(() => os.requireOrder(s.app, emp(s.app, DEV_LEAD), o.id), /another team/);
    const at = new Date().toISOString(); s.app.db.run("INSERT INTO work_orders (id, kind, customer_id, deal_id, order_id, product, qty, stage, created_at, updated_at) VALUES ('WX-1', 'order', 'CX-DJ', ?, ?, 'Tags', 500, 'in_production', ?, ?)", [dealId, o.id, at, at]);
    assert.equal(os.getOrder(s.app, o.id)!.stage, 'production'); s.app.db.run("UPDATE work_orders SET stage = 'dispatched' WHERE id = 'WX-1'"); assert.equal(os.getOrder(s.app, o.id)!.stage, 'dispatched');
    const c = new Client(s.base); await c.login(BDM); const board = await (await c.get('/orders')).text(); assert.match(board, /Deepa Jewellers Limited/); assert.match(board, /Dispatched/); assert.equal((await c.get('/orders?mode=list')).status, 200);
    const pg = await (await c.get(`/orders/${o.id}`)).text(); for (const t of ['Welcome call', 'What was ordered', 'Payments', 'Messages to the customer', 'Delivery confirmed']) assert.ok(pg.includes(t), t);
    const pays = await (await c.get('/orders/payments')).text(); assert.match(pays, /SHREEJI JEWELLE/); assert.ok(!pays.includes('Upload payments sheet'));
    const small = os.listPayments(s.app).find((p) => p.amount === 12272)!; assert.ok((await c.get('/orders/payments/upload')).status >= 400);
    // The claim page: choose the customer, see the estimate itself, move to the next one, and confirm when there is more than one.
    const pick = await (await c.get(`/orders/payments/${small.id}/claim`)).text(); assert.match(pick, /Which customer paid this/); assert.match(pick, /Deepa Jewellers Limited \(2 unpaid estimates\)/); assert.ok(!pick.includes('name="estimateId"'));
    const first = await (await c.get(`/orders/payments/${small.id}/claim?customer=CX-DJ`)).text(); assert.match(first, /estimate 1 of 2/); assert.match(first, /name="estimateId" value="EX-3"/); assert.match(first, /name="confirmed"/); assert.match(first, /RFID jewellery tags/); assert.match(first, /Next estimate/);
    const second = await (await c.get(`/orders/payments/${small.id}/claim?customer=CX-DJ&est=EX-1`)).text(); assert.match(second, /estimate 2 of 2/); assert.match(second, /name="estimateId" value="EX-1"/);
    assert.equal((await c.postJson(`/orders/payments/${small.id}/claim`, { estimateId: 'EX-3', amount: '12272' })).status, 409, 'two estimates: the tick is needed');
    // Claiming for an estimate on a deal that is still open closes the deal as won and makes its own order.
    const ok = await c.postJson(`/orders/payments/${small.id}/claim`, { estimateId: 'EX-3', amount: '12272', confirmed: true }); assert.equal(ok.status, 200); assert.equal(s.app.db.get<{ stage: string }>("SELECT stage FROM deals WHERE id = 'DX-3'")!.stage, 'won'); assert.equal(os.orderOfDeal(s.app, 'DX-3')!.estimate_number, 'EST-9003');
    const a = new Client(s.base); await a.login(ACC); assert.match(await (await a.get('/orders/payments')).text(), /Upload payments sheet/); assert.equal((await a.get('/orders/payments/upload')).status, 200);
    const up = await a.postJson('/orders/payments/upload', { file: Buffer.from('Date,Narration,Credit\n03-Dec-2026,UPI/998877665544/NEW SHOP,5000').toString('base64'), fileName: 'own.csv' }); assert.equal(up.status, 200); assert.ok(os.listPayments(s.app).some((p) => p.amount === 5000 && p.paid_on === '2026-12-03' && p.mode === 'UPI'));
    const d = new Client(s.base); await d.login(DEV_LEAD); assert.ok((await d.get('/orders')).status >= 400);
  });
});
