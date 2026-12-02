// Stock, BOM, buying, and the production steps on an order with the customer's design approval.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, CEO, BDM, PRODUCTION_LEAD, SUPPORT_IC, emp } from '../helpers.ts';
import * as sp from '../../src/modules/orders/supply.ts';
import * as mk from '../../src/modules/orders/making.ts';
import * as os from '../../src/modules/orders/service.ts';
import { decideTask } from '../../src/modules/tasks/service.ts';
import { sentMails } from '../../src/lib/mailer.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer; const ACC = 'mahesh.mapari@loyalstring.com'; let orderId = ''; let tag = ''; let loop = ''; let vendor = ''; const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
before(async () => {
  s = await startServer(); const db = s.app.db; const b = emp(s.app, BDM); const at = new Date().toISOString();
  for (const t of ['purchase_lines', 'purchases', 'order_bom', 'bom_lines', 'stock_moves', 'stock_items', 'vendors', 'order_messages', 'payment_claims', 'order_lines']) db.run(`DELETE FROM ${t}`); db.run('UPDATE work_orders SET order_id = NULL'); db.run('DELETE FROM orders'); db.run('DELETE FROM payments_received');
  db.run("INSERT INTO products (id, name, unit, price, created_at, updated_at) VALUES ('PX-TAG', 'Test jewellery tag', 'Nos', 12, ?, ?)", [at, at]);
  db.run("INSERT INTO customers (id, name, contact_name, phone, email, owner_id, created_at) VALUES ('CS-1', 'Shreeji Jewellers', 'Mehul Shah', '9820011111', 'mehul@example.com', ?, ?)", [b.id, at]);
  db.run("INSERT INTO deals (id, customer_id, title, stage, value, owner_id, stage_since, won_at, created_at, updated_at) VALUES ('DS-1', 'CS-1', 'Tags', 'won', 60000, ?, ?, ?, ?, ?)", [b.id, at, at, at, at]);
  db.run("INSERT INTO estimates (id, number, version, deal_id, customer_id, status, estimate_date, valid_until, total, created_by, created_at, updated_at) VALUES ('ES-1', 'EST-7001', 1, 'DS-1', 'CS-1', 'sent', '2026-12-01', '2027-01-31', 70800, ?, ?, ?)", [b.id, at, at]);
  db.run("INSERT INTO estimate_items (estimate_id, position, product_id, name, qty, unit, rate, amount) VALUES ('ES-1', 1, 'PX-TAG', 'Test jewellery tag', 5000, 'Nos', 12, 60000)");
  db.run("INSERT INTO payments_received (id, batch_id, paid_on, amount, dedupe_key, created_at) VALUES ('PAYS-1', 'B', '2026-12-01', 70800, 'k1', ?)", [at]);
  const out = os.claimPayment(s.app, b, 'PAYS-1', { estimateId: 'ES-1' }); await out.pending; orderId = out.order.id;
});
after(async () => { await s.close(); });
const order = () => os.getOrder(s.app, orderId)!;

describe('stock, BOM and buying', () => {
  test('Production keeps the stock list; a count needs a reason and cannot go below zero', () => {
    const p = emp(s.app, PRODUCTION_LEAD); assert.throws(() => sp.saveItem(s.app, emp(s.app, BDM), null, { name: 'X item' }), /kept by Production/);
    tag = sp.saveItem(s.app, p, null, { name: 'UHF tag inlay', unit: 'Nos', kind: 'bought', opening: 2000, reorderLevel: 1000 }).id; loop = sp.saveItem(s.app, p, null, { name: 'Nylon loop', unit: 'Nos', opening: 0 }).id;
    assert.equal(sp.getItem(s.app, tag)!.on_hand, 2000); assert.throws(() => sp.saveItem(s.app, p, null, { name: 'uhf tag inlay' }), /already in the stock list/);
    assert.throws(() => sp.adjustStock(s.app, p, tag, { counted: 1990, note: '' }), /why/); assert.equal(sp.adjustStock(s.app, p, tag, { counted: 1990, note: 'Stock take' }).on_hand, 1990); assert.equal(sp.itemMoves(s.app, tag).length, 2);
  });
  test('the order BOM comes from the product BOM times the quantity; the consolidated list shows what is short', () => {
    const p = emp(s.app, PRODUCTION_LEAD); const none = sp.buildOrderBom(s.app, p, orderId); assert.equal(none.lines, 0); assert.deepEqual(none.missing, ['Test jewellery tag']);
    sp.setBomLine(s.app, p, 'PX-TAG', tag, 1); sp.setBomLine(s.app, p, 'PX-TAG', loop, 1); const made = sp.buildOrderBom(s.app, p, orderId); assert.equal(made.lines, 2); assert.deepEqual(made.missing, []);
    const bom = sp.orderBom(s.app, orderId); assert.deepEqual(bom.map((b) => [b.item, b.qty]), [['Nylon loop', 5000], ['UHF tag inlay', 5000]]);
    const c = sp.consolidated(s.app); const t = c.needs.find((n) => n.item_id === tag)!; assert.equal(t.needed, 5000); assert.equal(t.on_hand, 1990); assert.equal(t.short, 3010); assert.equal(c.ready.length, 0); assert.equal(c.noBom.length, 0);
  });
  test('buying: Production asks, Accounts adds vendor and rates, the COO or CEO approves, goods come into stock, Accounts pays into the ledger', () => {
    const p = emp(s.app, PRODUCTION_LEAD); const acc = emp(s.app, ACC); const ceo = emp(s.app, CEO);
    vendor = sp.saveVendor(s.app, acc, null, { name: 'Tagmakers India', supplies: 'RFID inlays', gstin: '27ABCDE1234F1Z5', terms: '50% advance' }).id; assert.throws(() => sp.saveVendor(s.app, acc, null, { name: 'Bad', gstin: '123' }), /15 letters/);
    const draft = sp.askToBuy(s.app, p, { lines: [{ itemId: tag, qty: 3010 }, { itemId: loop, qty: 5000 }], reason: 'Short for open orders' }); assert.equal(draft.status, 'draft');
    assert.throws(() => sp.requestPurchase(s.app, p, draft.id, { vendorId: vendor, lines: [{ itemId: tag, qty: 3010, rate: 4 }] }), /raised by Accounts/);
    assert.throws(() => sp.requestPurchase(s.app, acc, draft.id, { vendorId: vendor, lines: [{ itemId: tag, qty: 3010 }] }), /rate for every item/);
    const req = sp.requestPurchase(s.app, acc, draft.id, { vendorId: vendor, lines: [{ itemId: tag, qty: 3010, rate: 4 }, { itemId: loop, qty: 5000, rate: 1 }], neededBy: '2026-12-10' }); assert.equal(req.status, 'requested'); assert.equal(req.total, 17040);
    assert.equal(sp.consolidated(s.app).needs.find((n) => n.item_id === tag)!.short, 0, 'what is being bought is no longer short'); assert.throws(() => sp.markOrdered(s.app, acc, req.id, ''), /approved/);
    decideTask(s.app, ceo, req.task_id!, 'approved', 'Go ahead'); assert.equal(sp.getPurchase(s.app, req.id)!.status, 'approved'); assert.equal(sp.getPurchase(s.app, req.id)!.decider, ceo.full_name);
    const po = sp.markOrdered(s.app, acc, req.id, '2026-12-09'); assert.match(po.po_number, /^PO-26-\d{4}$/); assert.equal(po.status, 'ordered');
    const lines = sp.purchaseLines(s.app, req.id); const tl = lines.find((l) => l.item_id === tag)!; const ll = lines.find((l) => l.item_id === loop)!;
    assert.throws(() => sp.receiveGoods(s.app, p, req.id, { [tl.id]: 4000 }), /still to come/);
    assert.equal(sp.receiveGoods(s.app, p, req.id, { [tl.id]: 3010 }).status, 'part_received'); assert.equal(sp.getItem(s.app, tag)!.on_hand, 5000);
    assert.equal(sp.receiveGoods(s.app, p, req.id, { [ll.id]: 5000 }, 'TM/2026/118').status, 'received'); assert.equal(sp.getItem(s.app, loop)!.on_hand, 5000); assert.equal(sp.consolidated(s.app).ready.length, 1);
    assert.throws(() => sp.payPurchase(s.app, p, req.id, { date: localDateString(new Date()), mode: 'Bank transfer', ref: 'UTR12345' }), /paid by Accounts/);
    const paid = sp.payPurchase(s.app, acc, req.id, { date: localDateString(new Date()), mode: 'Bank transfer', ref: 'UTR12345' }); assert.equal(paid.status, 'paid');
    assert.deepEqual(s.app.db.all<{ type: string }>('SELECT type FROM expense_ledger WHERE expense_id = ? ORDER BY id', [paid.expense_id]).map((x) => x.type), ['vendor_bill', 'vendor_paid']);
    assert.equal(sp.pastRates(s.app, tag)[0].rate, 4); assert.equal(sp.listVendors(s.app).find((v) => v.id === vendor)!.spent, 17040);
    // A declined request can be changed and sent again.
    const two = sp.requestPurchase(s.app, acc, null, { vendorId: vendor, lines: [{ name: 'Packing boxes', qty: 100, rate: 20 }] }); decideTask(s.app, emp(s.app, COO), two.task_id!, 'declined', 'Too many'); assert.equal(sp.getPurchase(s.app, two.id)!.status, 'declined');
    assert.equal(sp.requestPurchase(s.app, acc, two.id, { vendorId: vendor, lines: [{ name: 'Packing boxes', qty: 50, rate: 20 }] }).status, 'requested');
  });
});

describe('production steps on an order', () => {
  test('start, design to the customer, approval from the link, manufacturing with materials issued, two steps, ready to dispatch', async () => {
    const p = emp(s.app, PRODUCTION_LEAD); assert.throws(() => mk.startOrder(s.app, emp(s.app, BDM), order()), /done by Production/);
    await assert.rejects(mk.sendDesign(s.app, p, order(), { base64: PNG, name: 'tag.png' }, 'https://flow.test'), /Start the order first/);
    mk.startOrder(s.app, p, order()); assert.equal(order().stage, 'design'); await assert.rejects(mk.startMaking(s.app, p, order()), /not approved the design/);
    await assert.rejects(mk.sendDesign(s.app, p, order(), { base64: PNG, name: 'tag.exe' }, 'https://flow.test'), /picture/);
    const mails = sentMails.length; await mk.sendDesign(s.app, p, order(), { base64: PNG, name: 'tag design.png' }, 'https://flow.test'); const m = mk.making(s.app, orderId); assert.equal(m.design_status, 'sent'); assert.ok(m.design_token);
    assert.equal(sentMails.length, mails + 1); assert.match(sentMails[sentMails.length - 1].text, new RegExp(`https://flow.test/d/${m.design_token}`));
    // The customer opens the link without logging in.
    const pub = new Client(s.base); const pg = await pub.get(`/d/${m.design_token}`); assert.equal(pg.status, 200); assert.match(await pg.text(), /Approve this design/); assert.equal((await pub.get(`/d/${m.design_token}/file`)).headers.get('content-type'), 'image/png'); assert.equal((await pub.get('/d/not-a-token')).status, 404);
    const ask = await pub.postForm(`/d/${m.design_token}`, { decision: 'changes', by: 'Mehul', note: '' }); assert.equal(ask.status, 400);
    assert.equal((await pub.postForm(`/d/${m.design_token}`, { decision: 'changes', by: 'Mehul', note: 'Make the logo bigger' })).status, 200); assert.equal(mk.making(s.app, orderId).design_status, 'changes'); assert.equal(mk.making(s.app, orderId).design_note, 'Make the logo bigger');
    await mk.sendDesign(s.app, p, order(), { base64: PNG, name: 'tag v2.png' }, 'https://flow.test'); const m2 = mk.making(s.app, orderId); assert.notEqual(m2.design_token, m.design_token); assert.equal((await pub.get(`/d/${m.design_token}`)).status, 404, 'the old link stops working');
    const ok = await pub.postForm(`/d/${m2.design_token}`, { decision: 'approved', by: 'Mehul Shah', note: '' }); assert.equal(ok.status, 200); assert.match(await ok.text(), /approved and we will start work/); assert.equal(mk.making(s.app, orderId).design_status, 'approved');
    assert.ok(os.orderMessages(s.app, orderId).some((x) => x.kind === 'design_confirmed' && x.channel === 'email' && x.status === 'sent'));
    // Manufacturing: materials leave stock, the two steps go in order, and the order becomes ready.
    mk.setNotify(s.app, p, order(), false); const before = os.orderMessages(s.app, orderId).length; const out = await mk.startMaking(s.app, p, order()); assert.deepEqual(out.short, []); assert.equal(os.orderMessages(s.app, orderId).length, before, 'the customer is not told when notifying is off');
    assert.equal(sp.getItem(s.app, tag)!.on_hand, 0); assert.equal(sp.getItem(s.app, loop)!.on_hand, 0); assert.equal(order().stage, 'production'); assert.ok(sp.orderBom(s.app, orderId).every((b) => b.issued === b.qty));
    assert.throws(() => mk.stepDone(s.app, p, order(), 'binding'), /Laser marking comes before/); mk.stepDone(s.app, p, order(), 'laser'); mk.stepDone(s.app, p, order(), 'binding'); assert.equal(order().stage, 'ready');
    assert.ok(s.app.db.get('SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE ?', [emp(s.app, BDM).id, 'Ready to dispatch%']));
  });
  test('the pages open for the right people and the order shows every step', async () => {
    const p = new Client(s.base); await p.login(PRODUCTION_LEAD); for (const u of ['/stock', '/stock/needs', '/stock/bom', '/stock/bom/PX-TAG', '/stock/new', `/stock/${tag}`, `/stock/${tag}/adjust`, '/vendors', '/purchases', '/purchases?all=1']) assert.equal((await p.get(u)).status, 200, u);
    assert.ok((await p.get('/purchases/new')).status >= 400, 'only Accounts raises a request'); const pg = await (await p.get(`/orders/${orderId}`)).text(); for (const t of ['BOM: what this order needs', 'Tag design approved by the customer', '1. Laser marking', '2. Data binding', 'ready to dispatch']) assert.ok(pg.includes(t), t);
    const a = new Client(s.base); await a.login(ACC); assert.equal((await a.get('/purchases/new')).status, 200); const paid = sp.listPurchases(s.app).find((x) => x.status === 'paid')!; assert.match(await (await a.get(`/purchases/${paid.id}`)).text(), /It is in the ledger/); assert.match(await (await a.get(`/purchases/${paid.id}/po`)).text(), /Purchase Order/);
    const r = await a.postJson('/purchases/new', { vendorId: vendor, 'item[]': [tag, ''], 'name[]': ['', 'Courier bags'], 'qty[]': ['100', '20'], 'rate[]': ['4', '15'], reason: 'Top up' }); assert.equal(r.status, 200, JSON.stringify(r.json)); const last = sp.listPurchases(s.app)[0]; assert.equal(last.total, 700); assert.equal(last.status, 'requested');
    const c = new Client(s.base); await c.login(COO); assert.match(await (await c.get(`/purchases/${last.id}`)).text(), /Your decision/); assert.equal((await c.postJson(`/purchases/${last.id}/decide`, { decision: 'approved' })).status, 200); assert.equal(sp.getPurchase(s.app, last.id)!.status, 'approved');
    const x = new Client(s.base); await x.login(SUPPORT_IC); assert.ok((await x.get('/stock')).status >= 400); assert.ok((await x.get('/purchases')).status >= 400);
  });
});
