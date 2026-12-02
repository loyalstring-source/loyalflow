// Company assets, handovers approved by HR, office purchases (also on credit) and petty cash held by people outside Accounts.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, CEO, HR, BDM, SUPPORT_IC, DEV_LEAD, PRODUCTION_LEAD, emp } from '../helpers.ts';
import * as as from '../../src/modules/assets/service.ts';
import * as sp from '../../src/modules/orders/supply.ts';
import * as money from '../../src/modules/money/service.ts';
import { decideTask } from '../../src/modules/tasks/service.ts';
import { REPORTS } from '../../src/modules/reports/engine.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer; const ACC = 'mahesh.mapari@loyalstring.com'; let lap = ''; let plan = ''; const today = localDateString(new Date());
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
before(async () => {
  s = await startServer(); const db = s.app.db;
  for (const t of ['asset_events', 'asset_transfers', 'asset_holders', 'assets']) db.run(`DELETE FROM ${t}`);
  db.run("UPDATE tasks SET status = 'cancelled' WHERE type = 'asset'"); db.run("DELETE FROM purchase_lines WHERE purchase_id IN (SELECT id FROM purchases WHERE category <> '')"); db.run("DELETE FROM purchases WHERE category <> ''"); db.run("DELETE FROM expense_ledger WHERE party = 'petty'"); db.run("DELETE FROM expense_docs WHERE expense_id IN (SELECT id FROM expenses WHERE kind = 'petty')"); db.run("DELETE FROM expenses WHERE kind = 'petty'"); db.run("DELETE FROM money_settings WHERE key = 'petty_holders'");
});
after(async () => { await s.close(); });
const A = (id: string) => as.getAsset(s.app, id)!; const ctx = () => ({ from: today.slice(0, 8) + '01', to: today, departmentId: '', personId: '', people: null, viewer: emp(s.app, COO) });
const report = (k: string) => REPORTS.find((r) => r.key === k)!.run(s.app, ctx());

describe('assets', () => {
  test('HR keeps the register; each asset gets a tag; a serial number cannot be entered twice', () => {
    const hr = emp(s.app, HR); assert.throws(() => as.saveAsset(s.app, emp(s.app, BDM), null, { type: 'Laptop', name: 'X laptop' }), /kept by HR/);
    const a = as.saveAsset(s.app, hr, null, { type: 'Laptop', name: 'Dell Latitude 5440', serialNo: 'T-1001', cost: 68000, purchaseDate: '2025-06-15', warrantyUntil: '2028-06-14' }); lap = a.id;
    assert.equal(a.tag, 'LS-LAP-001'); assert.equal(a.kind, 'physical'); assert.equal(as.saveAsset(s.app, hr, null, { type: 'Laptop', name: 'Second laptop' }).tag, 'LS-LAP-002');
    assert.throws(() => as.saveAsset(s.app, hr, null, { type: 'Laptop', name: 'Copy', serialNo: 'T-1001' }), /already in the register/);
    const p = as.saveAsset(s.app, hr, null, { type: 'Subscription', name: 'Claude Team plan', seats: 3, monthlyCost: 7500, renewsOn: '2027-01-05' }); plan = p.id; assert.equal(p.kind, 'digital'); assert.equal(p.tag, 'LS-SUB-001');
  });
  test('giving puts it in the person\'s name; they confirm; a physical thing has one holder and a plan has as many as its seats', () => {
    const hr = emp(s.app, HR); const b = emp(s.app, BDM); as.giveAsset(s.app, hr, lap, b.id, 'With charger');
    assert.equal(A(lap).holders, b.full_name); const mine = as.assetsOf(s.app, b.id); assert.equal(mine.length, 1); assert.equal(mine[0].ack_at, null);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE '%now in your name'", [b.id]));
    assert.throws(() => as.acknowledge(s.app, emp(s.app, DEV_LEAD), lap), /not in your name/); as.acknowledge(s.app, b, lap); assert.ok(as.assetsOf(s.app, b.id)[0].ack_at);
    assert.throws(() => as.giveAsset(s.app, hr, lap, emp(s.app, DEV_LEAD).id), /Take it back or transfer/);
    for (const who of [BDM, DEV_LEAD, SUPPORT_IC]) as.giveAsset(s.app, hr, plan, emp(s.app, who).id); assert.equal(A(plan).used, 3);
    assert.throws(() => as.giveAsset(s.app, hr, plan, emp(s.app, PRODUCTION_LEAD).id), /All 3 seats are taken/);
    assert.throws(() => as.saveAsset(s.app, hr, plan, { seats: 2 }), /Take it back from someone/);
  });
  test('anyone can hand over what is in their name; nothing moves until HR approves', () => {
    const b = emp(s.app, BDM); const d = emp(s.app, DEV_LEAD); const hr = emp(s.app, HR);
    assert.throws(() => as.askTransfer(s.app, d, lap, { toId: b.id, reason: 'I want it' }), /does not hold/); assert.throws(() => as.askTransfer(s.app, emp(s.app, SUPPORT_IC), lap, { fromId: b.id, toId: d.id, reason: 'Take his laptop' }), /only what is in your own name/);
    assert.throws(() => as.askTransfer(s.app, b, lap, { toId: d.id, reason: '' }), /Say why/);
    const t = as.askTransfer(s.app, b, lap, { toId: d.id, reason: 'Moved to a desktop' }); assert.equal(t.status, 'pending'); assert.equal(A(lap).holders, b.full_name, 'still with the first person');
    assert.throws(() => as.askTransfer(s.app, b, lap, { toId: d.id, reason: 'Asking again' }), /already waiting/);
    assert.throws(() => as.decideTransfer(s.app, b, t.id, 'approved'), /kept by HR/); assert.throws(() => as.decideTransfer(s.app, hr, t.id, 'declined', ''), /Say why it is declined/);
    // Approved from the Approvals page, like any other request.
    const task = s.app.db.get<{ id: string }>("SELECT id FROM tasks WHERE type = 'asset' AND status = 'open'")!; decideTask(s.app, hr, task.id, 'approved', '');
    assert.equal(A(lap).holders, d.full_name); assert.equal(as.assetsOf(s.app, b.id).some((a) => a.id === lap), false); assert.equal(as.assetsOf(s.app, d.id).find((a) => a.id === lap)!.ack_at, null, 'the new holder is asked to confirm');
    assert.equal(as.listTransfers(s.app, { pending: true }).length, 0);
    // Handing back to HR, declined.
    const back = as.askTransfer(s.app, d, lap, { reason: 'No longer needed' }); as.decideTransfer(s.app, hr, back.id, 'declined', 'Keep it until the new one arrives'); assert.equal(A(lap).holders, d.full_name);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM tasks WHERE id = (SELECT task_id FROM asset_transfers WHERE id = ?) AND status = 'declined'", [back.id]));
  });
  test('a holder can report a problem; HR records repairs, takes things back and removes them from use', () => {
    const d = emp(s.app, DEV_LEAD); const hr = emp(s.app, HR); assert.throws(() => as.setCondition(s.app, emp(s.app, BDM), lap, 'needs_repair', 'Screen flickers'), /Only the person holding it or HR/);
    assert.throws(() => as.setCondition(s.app, d, lap, 'scrapped', 'Throw it away'), /HR records the rest/); as.setCondition(s.app, d, lap, 'needs_repair', 'Screen flickers'); assert.equal(A(lap).condition, 'needs_repair');
    as.setCondition(s.app, hr, lap, 'good', 'Screen replaced', 4200); assert.ok(as.assetEvents(s.app, lap).some((e) => e.cost === 4200));
    assert.throws(() => as.retireAsset(s.app, hr, lap, 'Sold to staff'), /Take it back/); as.takeBack(s.app, hr, lap, d.id, 'Left with HR'); assert.equal(A(lap).used, 0); as.retireAsset(s.app, hr, lap, 'Sold to staff'); assert.equal(A(lap).status, 'retired');
    assert.equal(as.listAssets(s.app).some((a) => a.id === lap), false);
  });
  test('an employee can tell HR what they hold; it joins the register only when HR confirms', () => {
    const sup = emp(s.app, SUPPORT_IC); const a = as.declareAsset(s.app, sup, { type: 'Mobile phone', name: 'Samsung M14', serialNo: 'IMEI-778' }); assert.equal(a.confirmed, 0);
    assert.equal(as.listAssets(s.app).some((x) => x.id === a.id), false); assert.equal(as.totals(s.app).unconfirmed, 1); assert.ok(as.assetsOf(s.app, sup.id).some((x) => x.id === a.id));
    assert.throws(() => as.confirmDeclared(s.app, sup, a.id, true), /kept by HR/); as.confirmDeclared(s.app, emp(s.app, HR), a.id, true); assert.equal(A(a.id).confirmed, 1);
    const b = as.declareAsset(s.app, sup, { type: 'Other', name: 'My own charger' }); as.confirmDeclared(s.app, emp(s.app, HR), b.id, false); assert.equal(as.getAsset(s.app, b.id), undefined);
  });
  test('the register loads from Excel or CSV, and puts each asset in the name of the person on its row', () => {
    const d = emp(s.app, DEV_LEAD); const csv = ['Type,Name,Serial number,Given to,Purchase date,Cost,Seats,Monthly cost', `Laptop,Lenovo ThinkPad,CSV-1,${d.full_name},15/06/2025,"61,000",,`, 'Subscription,Zoho One,,,,,10,9000', 'Monitor,Dell 24 inch,CSV-2,Nobody Here,,,,', 'Laptop,Duplicate,CSV-1,,,,,'].join('\n');
    const out = as.uploadAssets(s.app, emp(s.app, HR), 'assets.csv', Buffer.from(csv)); assert.equal(out.added, 3); assert.equal(out.given, 1); assert.equal(out.skipped.length, 2);
    const l = as.listAssets(s.app, { q: 'CSV-1' })[0]; assert.equal(l.holders, d.full_name); assert.equal(l.cost, 61000); assert.equal(l.purchase_date, '2025-06-15'); assert.equal(as.listAssets(s.app, { q: 'Zoho' })[0].seats, 10);
    assert.throws(() => as.uploadAssets(s.app, emp(s.app, HR), 'x.csv', Buffer.from('A,B\n1,2')), /needs at least/);
  });
  test('unused seats and assets with people who left are counted', () => {
    const t = as.totals(s.app); assert.equal(t.freeSeats, 10, 'ten Zoho seats with nobody'); assert.ok(t.freeSeatCost >= 9000); assert.equal(t.left, 0);
    const d = emp(s.app, DEV_LEAD); s.app.db.run("UPDATE employees SET status = 'inactive' WHERE id = ?", [d.id]); assert.ok(as.totals(s.app).left >= 1); assert.ok(as.listAssets(s.app, { state: 'left' }).length >= 1);
    const subs = report('assets-subscriptions'); assert.ok(subs.rows.some((r) => (r[0] as { text: string }).text === 'Zoho One' && r[5] === 10));
    assert.equal(report('assets-by-person').rows[0][2], 'Has left'); s.app.db.run("UPDATE employees SET status = 'active' WHERE id = ?", [d.id]);
  });
});

describe('office purchases and petty cash', () => {
  let pid = '';
  test('HR raises it, the COO or CEO approves, HR records it received, Accounts pays; on credit it shows as owed until paid', () => {
    const hr = emp(s.app, HR); assert.throws(() => sp.requestOffice(s.app, emp(s.app, BDM), { vendorName: 'Shop', category: 'Stationery', lines: [{ name: 'Pens', qty: 1, rate: 10 }] }), /raised by HR/);
    assert.throws(() => sp.requestOffice(s.app, hr, { vendorName: 'City Stationers', category: 'Stationery', lines: [{ name: 'Paper', qty: 10, rate: 0 }] }), /rate for every item/);
    const p = sp.requestOffice(s.app, hr, { vendorName: 'Test Stationers', category: 'Stationery', lines: [{ name: 'A4 paper', qty: 10, unit: 'ream', rate: 250 }, { name: 'Markers', qty: 5, rate: 40 }], reason: 'Monthly', onCredit: true, payBy: today }); pid = p.id;
    assert.equal(p.status, 'requested'); assert.equal(p.total, 2700); assert.equal(p.on_credit, 1); assert.equal(p.category, 'Stationery'); assert.ok(sp.listVendors(s.app).some((v) => v.name === 'Test Stationers'), 'a typed shop becomes a vendor');
    assert.throws(() => sp.officeReceived(s.app, hr, pid, 'B-1'), /not approved yet/); decideTask(s.app, emp(s.app, CEO), p.task_id!, 'approved', '');
    sp.officeReceived(s.app, hr, pid, 'TS/77', { base64: PNG, name: 'bill.png' }); assert.equal(sp.getPurchase(s.app, pid)!.status, 'received'); assert.ok(sp.purchaseBill(s.app, pid));
    const owed = sp.owedToVendors(s.app).find((o) => o.vendor === 'Test Stationers')!; assert.equal(owed.amount, 2700); assert.equal(owed.credit, 2700); assert.equal(report('vendors-owed').rows.some((r) => r[0] === 'Test Stationers'), true);
    assert.throws(() => sp.payPurchase(s.app, hr, pid, { date: today, mode: 'UPI', ref: 'x' }), /paid by Accounts/);
    sp.payPurchase(s.app, emp(s.app, ACC), pid, { date: today, mode: 'Bank transfer', ref: 'UTR991' }); const paid = sp.getPurchase(s.app, pid)!; assert.equal(paid.status, 'paid');
    assert.equal(sp.owedToVendors(s.app).some((o) => o.vendor === 'Test Stationers'), false);
    const led = money.ledger(s.app, { party: 'all' }).filter((e) => e.expense_id === paid.expense_id); assert.equal(led.length, 2, 'the bill and its payment are in the ledger');
    assert.equal(s.app.db.get<{ c: string }>('SELECT category AS c FROM expenses WHERE id = ?', [paid.expense_id])!.c, 'Stationery');
    assert.ok(report('office-spend').rows.some((r) => r[0] === 'Stationery' && r[1] === 2700));
  });
  test('petty cash: Accounts chooses holders and gives cash; a holder enters each payment; the balance and the ledger follow', () => {
    const acc = emp(s.app, ACC); const hr = emp(s.app, HR); const luk = emp(s.app, PRODUCTION_LEAD); assert.deepEqual(new Set(money.pettyHolders(s.app)), new Set([hr.id, luk.id]), 'HR and Lukman to start with');
    assert.throws(() => money.savePettyHolders(s.app, emp(s.app, BDM), [hr.id]), /chosen by Accounts/); assert.throws(() => money.pettyGive(s.app, hr, hr.id, { amount: 1000 }), /given out by Accounts/); assert.throws(() => money.pettyGive(s.app, acc, emp(s.app, BDM).id, { amount: 1000 }), /people who hold petty cash/);
    const box = money.pettyBalance(s.app); money.pettyGive(s.app, acc, hr.id, { amount: 3000, mode: 'Cash' }); assert.equal(money.holderBalance(s.app, hr.id), 3000); assert.equal(money.pettyBalance(s.app), box, 'the Accounts box is separate');
    assert.throws(() => money.holderSpend(s.app, emp(s.app, BDM), { amount: 100, description: 'Tea' }), /do not hold petty cash/); assert.throws(() => money.holderSpend(s.app, hr, { amount: 2500, description: 'Chair' }), /at most/);
    assert.throws(() => money.holderSpend(s.app, luk, { amount: 100, description: 'Tape' }), /hold only/);
    const c = money.holderSpend(s.app, hr, { amount: 420, category: 'Toiletries and cleaning', description: 'Hand wash and tissues', doc: PNG, docName: 'bill.png' }); assert.equal(c.status, 'paid'); assert.equal(money.holderBalance(s.app, hr.id), 2580);
    assert.equal(money.holderEntries(s.app, hr.id).length, 2); assert.equal(money.pettySpends(s.app, today, today, hr.id)[0].docs, 1);
    assert.throws(() => money.savePettyHolders(s.app, acc, [luk.id]), /still holds/); money.savePettyHolders(s.app, acc, [hr.id, luk.id, emp(s.app, SUPPORT_IC).id]); assert.equal(money.pettyHolders(s.app).length, 3);
    const rep = report('petty-cash'); assert.ok(rep.rows.some((r) => r[3] === 'Hand wash and tissues' && r[6] === 'Yes')); assert.match(String(rep.note), /holds ₹2,580/);
    assert.ok(report('office-spend').rows.some((r) => r[0] === 'Toiletries and cleaning' && r[2] === 420));
  });
  test('the pages open for the right people', async () => {
    const get = async (who: string, path: string) => { const c = new Client(s.base); await c.login(who); return c.get(path); };
    for (const p of ['/assets', '/assets/all', '/assets/people', '/assets/transfers', '/assets/new', '/assets/upload', '/assets/sample.csv', `/assets/${plan}`, `/assets/${plan}/edit`, '/office', '/office/new', `/office/${pid}`, '/office/petty', '/reports/assets-register', '/reports/office-spend']) assert.equal((await get(HR, p)).status, 200, `HR ${p}`);
    const mine = await (await get(BDM, '/assets')).text(); assert.match(mine, /Claude Team plan/); assert.doesNotMatch(mine, /Company register/);
    assert.equal((await get(BDM, '/assets/all')).status, 403); assert.equal((await get(BDM, `/assets/${plan}`)).status, 200, 'a holder can open their own'); assert.equal((await get(PRODUCTION_LEAD, `/assets/${plan}`)).status, 403);
    assert.equal((await get(BDM, '/office')).status, 403); assert.equal((await get(BDM, '/office/petty')).status, 403); assert.equal((await get(PRODUCTION_LEAD, '/office/petty')).status, 200, 'a holder sees their petty cash');
    const acc = await (await get(ACC, '/office/petty')).text(); assert.match(acc, /Who holds petty cash/); assert.equal((await get(ACC, `/office/${pid}`)).status, 200); assert.equal((await get(COO, '/assets/all?state=free')).status, 200);
    const c = new Client(s.base); await c.login(BDM); const r = await c.postJson(`/assets/${plan}/transfer`, { toId: '', reason: 'I no longer use it' }); assert.equal(r.status, 200); assert.equal(as.listTransfers(s.app, { pending: true }).length, 1);
    const h = new Client(s.base); await h.login(HR); const t = as.listTransfers(s.app, { pending: true })[0]; assert.equal((await h.postJson(`/assets/transfers/${t.id}/decide`, { decision: 'approved' })).status, 200); assert.equal(A(plan).used, 2);
  });
});
