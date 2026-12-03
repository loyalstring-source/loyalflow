// Assets (the register, My assets, handovers) and the office side of buying: office purchases and petty cash.
import type { App } from '../app.ts';
import { Router, htmlResponse, HttpError } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { getEmployee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import { localDateString } from '../lib/time.ts';
import * as as from '../modules/assets/service.ts';
import * as sp from '../modules/orders/supply.ts';
import * as money from '../modules/money/service.ts';
import { decideTask } from '../modules/tasks/service.ts';
import * as lists from '../lib/lists.ts';
import { myAssetsPage, declareModal, handoverModal, problemModal, registerPage, assetModal, uploadModal, assetPage, peoplePage, transfersPage, officePage, officeFormPage, officeOnePage, pettyPage, type Tabs, type PettyHolder } from '../ui/pages/assets.ts';
import { done, fail, view, user, str, num } from './helpers.ts';

type Ctx = Parameters<Parameters<Router<Employee>['get']>[1]>[0];
const arr = (b: Record<string, unknown>, k: string): string[] => { const v = b[k] ?? b[`${k}[]`]; return Array.isArray(v) ? v.map((x) => String(x ?? '')) : v == null || v === '' ? [] : [String(v)]; };

export function tabsFor(app: App, u: Employee): Tabs {
  const manage = as.canManage(app, u); const t = manage ? as.totals(app) : null;
  return { manage, office: sp.canRaiseOffice(app, u), petty: money.isAccounts(app, u) || money.pettyHolders(app).includes(u.id), transfers: t?.transfers || 0, unconfirmed: t?.unconfirmed || 0 };
}
export function register(r: Router<Employee>, app: App): void {
  const attempt = async (ctx: Ctx, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1] | Promise<Parameters<typeof done>[1]>) => { try { return done(ctx, await fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  const hr = (ctx: Ctx): Employee => { const u = user(ctx); if (!as.canManage(app, u)) throw new HttpError(403, 'The asset register is kept by HR.'); return u; };
  const active = (): { id: string; name: string }[] => app.db.all("SELECT id, full_name AS name FROM employees WHERE status = 'active' ORDER BY full_name");
  const depts = (): { id: string; name: string }[] => app.db.all('SELECT id, name FROM departments ORDER BY name');
  const recurring = (): { id: string; name: string }[] => app.db.all("SELECT id, name FROM recurring_payments ORDER BY name");
  const file = (b: Record<string, unknown>, k = 'file'): { base64: string; name: string } | null => (str(b, k) ? { base64: str(b, k), name: str(b, `${k}Name`) || 'file.jpg' } : null);
  const input = (b: Record<string, unknown>): as.AssetInput => ({ type: str(b, 'type'), name: str(b, 'name'), model: str(b, 'model'), serialNo: str(b, 'serialNo'), vendor: str(b, 'vendor'), purchaseDate: str(b, 'purchaseDate'), cost: num(b, 'cost'), warrantyUntil: str(b, 'warrantyUntil'), seats: num(b, 'seats'), monthlyCost: num(b, 'monthlyCost'), renewsOn: str(b, 'renewsOn'), recurringId: str(b, 'recurringId'), loginNote: str(b, 'loginNote'), departmentId: str(b, 'departmentId'), notes: str(b, 'notes'), tag: str(b, 'tag') });
  let lastUpload: { by: string; result: as.UploadResult } | null = null;

  // ----- My assets (everyone) -----
  r.get('/assets', (ctx) => { const u = user(ctx); return htmlResponse(myAssetsPage(view(ctx), { mine: as.assetsOf(app, u.id), transfers: as.listTransfers(app, { employeeId: u.id }), colleagues: active(), t: tabsFor(app, u) })); });
  r.get('/assets/declare', () => htmlResponse(declareModal()));
  r.post('/assets/declare', (ctx) => attempt(ctx, (b) => { as.declareAsset(app, user(ctx), { type: str(b, 'type'), name: str(b, 'name'), model: str(b, 'model'), serialNo: str(b, 'serialNo'), notes: str(b, 'notes') }); return { reload: true, toast: { title: 'Sent to HR', body: 'It shows in your list and HR will confirm it.', kind: 'success' } }; }));

  // ----- the register (HR) -----
  r.get('/assets/all', (ctx) => {
    const u = hr(ctx); const state = ['all', 'assigned', 'free', 'problem', 'unconfirmed', 'retired', 'left'].includes(ctx.query.get('state') || '') ? ctx.query.get('state')! : 'all'; const kind = ctx.query.get('kind') || ''; const q = (ctx.query.get('q') || '').trim();
    return htmlResponse(registerPage(view(ctx), { assets: as.listAssets(app, { state: state as 'all', kind, q }), state, kind, q, totals: as.totals(app), t: tabsFor(app, u), result: ctx.query.get('uploaded') && lastUpload?.by === u.id ? lastUpload.result : null }));
  });
  r.get('/assets/new', (ctx) => { hr(ctx); return htmlResponse(assetModal(null, depts(), recurring())); });
  r.post('/assets/save', (ctx) => attempt(ctx, (b) => { const a = as.saveAsset(app, hr(ctx), null, input(b)); return { redirect: `/assets/${a.id}`, toast: { title: `${a.tag} added`, body: 'Now choose who it is given to.', kind: 'success' } }; }));
  r.get('/assets/upload', (ctx) => { hr(ctx); return htmlResponse(uploadModal()); });
  r.post('/assets/upload', (ctx) => attempt(ctx, (b) => { const u = hr(ctx); const data = str(b, 'file'); if (!data) throw new HttpError(400, 'Choose the file to upload.'); const result = as.uploadAssets(app, u, str(b, 'fileName') || 'assets.xlsx', Buffer.from(data.includes(',') ? data.slice(data.indexOf(',') + 1) : data, 'base64')); lastUpload = { by: u.id, result }; return { redirect: '/assets/all?uploaded=1' }; }));
  r.get('/assets/sample.csv', (ctx) => { hr(ctx); const rows = [as.TEMPLATE_COLUMNS, ['Laptop', 'Dell Latitude 5440', 'Latitude 5440', 'ABC1234', 'Full name or email of the person', '', '2025-06-15', '68000', '2028-06-14', 'Dell Store', '', '', '', 'With charger and bag'], ['Subscription', 'Claude Team plan', '', '', '', '', '', '', '', 'Anthropic', '5', '12500', '2027-01-05', 'Leave "Given to" empty and give seats from the asset page']]; return { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="assets-sample.csv"' }, body: '﻿' + rows.map((x) => x.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\r\n') }; });
  r.get('/assets/people', (ctx) => {
    const u = hr(ctx); const rows = new Map<string, { id: string; name: string; team: string; status: string; items: { id: string; tag: string; name: string; kind: string; ack: number }[] }>();
    for (const x of app.db.all<{ eid: string; ename: string; team: string; status: string; id: string; tag: string; name: string; kind: string; ack: number }>("SELECT e.id AS eid, e.full_name AS ename, d.name AS team, e.status, a.id, a.tag, a.name, a.kind, CASE WHEN h.ack_at IS NULL THEN 0 ELSE 1 END AS ack FROM asset_holders h JOIN assets a ON a.id = h.asset_id JOIN employees e ON e.id = h.employee_id JOIN departments d ON d.id = e.department_id WHERE h.returned_at IS NULL AND a.status = 'active' AND a.confirmed = 1 ORDER BY e.status <> 'active' DESC, e.full_name, a.kind DESC, a.tag")) { if (!rows.has(x.eid)) rows.set(x.eid, { id: x.eid, name: x.ename, team: x.team, status: x.status, items: [] }); rows.get(x.eid)!.items.push({ id: x.id, tag: x.tag, name: x.name, kind: x.kind, ack: x.ack }); }
    return htmlResponse(peoplePage(view(ctx), { rows: [...rows.values()], t: tabsFor(app, u) }));
  });
  // HR sees every handover and decides; anyone else sees only the ones they are part of.
  r.get('/assets/transfers', (ctx) => { const u = user(ctx); const manage = as.canManage(app, u); return htmlResponse(transfersPage(view(ctx), { rows: as.listTransfers(app, manage ? {} : { employeeId: u.id }), t: tabsFor(app, u), manage })); });
  r.post('/assets/transfers/:id/decide', (ctx) => attempt(ctx, (b) => { const d = str(b, 'decision') === 'approved' ? 'approved' : 'declined'; as.decideTransfer(app, hr(ctx), ctx.params.id, d, str(b, 'note')); return { reload: true, toast: { title: d === 'approved' ? 'Handover approved' : 'Handover declined', kind: d === 'approved' ? 'success' : 'info' } }; }));

  // ----- one asset -----
  const holds = (u: Employee, id: string): boolean => as.assetsOf(app, u.id).some((a) => a.id === id);
  const one = (ctx: Ctx): { u: Employee; a: as.Asset; manage: boolean } => { const u = user(ctx); const a = as.getAsset(app, ctx.params.id); if (!a) throw new HttpError(404, 'That asset is not in the register.'); const manage = as.canManage(app, u); if (!manage && !holds(u, a.id)) throw new HttpError(403, 'You can open only the assets in your own name.'); return { u, a, manage }; };
  r.get('/assets/:id', (ctx) => { const { a, manage } = one(ctx); return htmlResponse(assetPage(view(ctx), { a, holders: manage ? as.holdings(app, a.id) : as.holdings(app, a.id).filter((h) => !h.returned_at), events: manage ? as.assetEvents(app, a.id) : [], transfers: app.db.all<as.Transfer>("SELECT id FROM asset_transfers WHERE asset_id = ? ORDER BY asked_at DESC LIMIT 10", [a.id]).map((t) => as.listTransfers(app).find((x) => x.id === t.id)!).filter(Boolean), people: manage ? active() : [], manage, recurringName: a.recurring_id ? app.db.get<{ name: string }>('SELECT name FROM recurring_payments WHERE id = ?', [a.recurring_id])?.name || null : null })); });
  r.get('/assets/:id/edit', (ctx) => { hr(ctx); const a = as.getAsset(app, ctx.params.id); if (!a) throw new HttpError(404, 'That asset is not in the register.'); return htmlResponse(assetModal(a, depts(), recurring())); });
  r.post('/assets/:id/save', (ctx) => attempt(ctx, (b) => { as.saveAsset(app, hr(ctx), ctx.params.id, input(b)); return { reload: true, toast: { title: 'Saved', kind: 'success' } }; }));
  r.post('/assets/:id/give', (ctx) => attempt(ctx, (b) => { as.giveAsset(app, hr(ctx), ctx.params.id, str(b, 'employeeId'), str(b, 'note')); return { reload: true, toast: { title: 'Given', body: 'The person is asked to confirm they have it.', kind: 'success' } }; }));
  r.post('/assets/:id/take', (ctx) => attempt(ctx, (b) => { as.takeBack(app, hr(ctx), ctx.params.id, str(b, 'employeeId'), str(b, 'note'), str(b, 'condition')); return { reload: true, toast: { title: 'Taken back', kind: 'success' } }; }));
  r.post('/assets/:id/ack', (ctx) => attempt(ctx, () => { as.acknowledge(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: 'Thank you', body: 'It is recorded as received.', kind: 'success' } }; }));
  r.get('/assets/:id/handover', (ctx) => { const { u, a, manage } = one(ctx); const from = manage && ctx.query.get('from') ? ctx.query.get('from')! : u.id; return htmlResponse(handoverModal(a, active(), from, manage)); });
  r.post('/assets/:id/transfer', (ctx) => attempt(ctx, (b) => { const u = user(ctx); const t = as.askTransfer(app, u, ctx.params.id, { fromId: str(b, 'fromId') || u.id, toId: str(b, 'toId'), reason: str(b, 'reason') });
    // When HR itself raises it there is nobody else to ask: it is approved on the spot.
    if (as.canManage(app, u)) { as.decideTransfer(app, u, t.id, 'approved', 'Done by HR'); return { reload: true, toast: { title: 'Transferred', kind: 'success' } }; }
    return { reload: true, toast: { title: 'Sent to HR', body: 'It stays in your name until HR approves.', kind: 'success' } }; }));
  r.get('/assets/:id/problem', (ctx) => { const { a, manage } = one(ctx); return htmlResponse(problemModal(a, manage)); });
  r.post('/assets/:id/condition', (ctx) => attempt(ctx, (b) => { as.setCondition(app, user(ctx), ctx.params.id, str(b, 'condition'), str(b, 'note'), num(b, 'cost') ?? 0); return { reload: true, toast: { title: 'Recorded', kind: 'success' } }; }));
  r.post('/assets/:id/retire', (ctx) => attempt(ctx, (b) => { as.retireAsset(app, hr(ctx), ctx.params.id, str(b, 'reason')); return { redirect: '/assets/all', toast: { title: 'Removed from use', kind: 'info' } }; }));
  r.post('/assets/:id/confirm', (ctx) => attempt(ctx, (b) => { const ok = str(b, 'ok') === '1'; as.confirmDeclared(app, hr(ctx), ctx.params.id, ok); return { reload: true, toast: { title: ok ? 'Confirmed' : 'Removed', kind: ok ? 'success' : 'info' } }; }));
  r.post('/assets/:id/bill', (ctx) => attempt(ctx, (b) => { const f = file(b); if (!f) throw new HttpError(400, 'Choose the bill to attach.'); as.attachBill(app, hr(ctx), ctx.params.id, f); return { reload: true, toast: { title: 'Bill attached', kind: 'success' } }; }));
  r.get('/assets/:id/bill', (ctx) => { hr(ctx); const f = as.billFile(app, ctx.params.id); if (!f) throw new HttpError(404, 'No bill is attached.'); return { status: 200, headers: { 'content-type': f.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }, body: f.body }; });

  // ----- office purchases -----
  const office = (ctx: Ctx): Employee => { const u = user(ctx); if (!sp.canRaiseOffice(app, u)) throw new HttpError(403, 'Office purchases are open to HR, Accounts and the people who run the company.'); return u; };
  const month = (): string => localDateString(new Date()).slice(0, 7);
  const officeSpend = (m: string): { category: string; amount: number }[] => app.db.all("SELECT x.category, ROUND(SUM(x.amount), 2) AS amount FROM expenses x WHERE x.status = 'paid' AND substr(x.expense_date, 1, 7) = ? AND (x.kind = 'petty' OR x.id IN (SELECT expense_id FROM purchases WHERE category <> '' AND expense_id IS NOT NULL)) GROUP BY x.category ORDER BY amount DESC", [m]);
  r.get('/office', (ctx) => { const u = office(ctx); const all = ctx.query.get('all') === '1'; return htmlResponse(officePage(view(ctx), { rows: sp.listPurchases(app, !all, true), owed: sp.owedToVendors(app), spend: officeSpend(month()), month: month(), all, canRaise: true, t: tabsFor(app, u) })); });
  r.get('/office/new', (ctx) => { const u = office(ctx); return htmlResponse(officeFormPage(view(ctx), { vendors: sp.listVendors(app), t: tabsFor(app, u) })); });
  r.post('/office/new', (ctx) => attempt(ctx, (b) => {
    const name = arr(b, 'name'), qty = arr(b, 'qty'), unit = arr(b, 'unit'), rate = arr(b, 'rate'); const lines = name.map((n, i) => ({ name: n, qty: Number(qty[i]) || 0, unit: unit[i] || 'Nos', rate: Number(rate[i]) || 0 })).filter((l) => l.name.trim() && l.qty > 0);
    const p = sp.requestOffice(app, office(ctx), { vendorName: str(b, 'vendorName'), category: str(b, 'category'), lines, reason: str(b, 'reason'), neededBy: str(b, 'neededBy'), onCredit: str(b, 'onCredit') === '1', payBy: str(b, 'payBy') });
    return { redirect: `/office/${p.id}`, toast: { title: 'Sent for approval', body: 'The COO or CEO will decide it.', kind: 'success' } };
  }));
  const pur = (ctx: Ctx): sp.Purchase => { office(ctx); const p = sp.getPurchase(app, ctx.params.id); if (!p || !p.category) throw new HttpError(404, 'That office purchase is not on record.'); return p; };
  r.get('/office/petty', (ctx) => {
    const u = user(ctx); const holders = money.pettyHolders(app); const acc = money.isAccounts(app, u); if (!acc && !holders.includes(u.id)) throw new HttpError(403, 'Petty cash is open to the people who hold it and to Accounts.');
    const m = month(); const from = `${m}-01`; const to = localDateString(new Date()); const pick = acc ? ctx.query.get('holder') || '' : u.id;
    const row = (id: string): PettyHolder => { const e = getEmployee(app.db, id)!; return { id, name: e.full_name, team: app.db.get<{ n: string }>('SELECT name AS n FROM departments WHERE id = ?', [e.department_id])?.n || '', balance: money.holderBalance(app, id), spentMonth: money.pettySpends(app, from, to, id).reduce((n, s) => n + s.amount, 0), last: money.pettySpends(app, '2000-01-01', to, id)[0]?.date || null }; };
    const spends = money.pettySpends(app, localDateString(new Date(Date.now() - 90 * 86_400_000)), to, pick).filter((s) => acc || s.holder_id === u.id).slice(0, 80); const cat = new Map<string, number>(); for (const s of money.pettySpends(app, from, to, pick)) cat.set(s.category, (cat.get(s.category) || 0) + s.amount);
    return htmlResponse(pettyPage(view(ctx), { me: holders.includes(u.id) ? row(u.id) : null, holders: acc ? holders.map(row) : [], entries: pick ? money.holderEntries(app, pick) : [], spends, byCategory: [...cat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount), cap: money.moneySettings(app).pettyCap, month: m, isAccounts: acc, accountsBox: acc ? money.pettyBalance(app) : 0, everyone: acc ? active() : [], categories: [...new Set([...sp.OFFICE_CATEGORIES.slice(0, 4), ...lists.options('finance.expenseCategories').map((o) => o.label), 'Other'])], t: tabsFor(app, u) }));
  });
  r.post('/office/petty/spend', (ctx) => attempt(ctx, (b) => { const u = user(ctx); money.holderSpend(app, u, { amount: num(b, 'amount'), category: str(b, 'category'), description: str(b, 'description'), billDate: str(b, 'billDate'), vendorName: str(b, 'vendorName'), doc: str(b, 'doc') || undefined, docName: str(b, 'docName') || undefined }); return { reload: true, toast: { title: 'Saved', body: `You now hold ${money.holderBalance(app, u.id).toLocaleString('en-IN')} rupees.`, kind: 'success' } }; }));
  r.post('/office/petty/give', (ctx) => attempt(ctx, (b) => { money.pettyGive(app, user(ctx), str(b, 'holderId'), { amount: num(b, 'amount'), mode: str(b, 'mode'), ref: str(b, 'ref'), date: str(b, 'date') }); return { reload: true, toast: { title: 'Cash given', body: 'It is in the ledger and the person has been told.', kind: 'success' } }; }));
  r.post('/office/petty/ask', (ctx) => attempt(ctx, (b) => { money.pettyAsk(app, user(ctx), num(b, 'amount') ?? 0, str(b, 'note')); return { reload: true, toast: { title: 'Accounts has been asked', kind: 'success' } }; }));
  r.post('/office/petty/holders', (ctx) => attempt(ctx, (b) => { money.savePettyHolders(app, user(ctx), arr(b, 'ids')); return { reload: true, toast: { title: 'Saved', kind: 'success' } }; }));
  r.get('/office/:id', (ctx) => { const p = pur(ctx); const u = user(ctx); return htmlResponse(officeOnePage(view(ctx), { p, lines: sp.purchaseLines(app, p.id), can: { decide: isExecutive(u), receive: true, pay: money.isAccounts(app, u), cancel: money.isAccounts(app, u) || p.requested_by === u.id } })); });
  r.post('/office/:id/decide', (ctx) => attempt(ctx, (b) => { const p = pur(ctx); const u = user(ctx); if (!isExecutive(u)) throw new HttpError(403, 'Purchases are approved by the COO or CEO.'); if (!p.task_id || p.status !== 'requested') throw new HttpError(409, 'This purchase is not waiting for approval.'); const d = str(b, 'decision') === 'approved' ? 'approved' : 'declined'; decideTask(app, u, p.task_id, d, str(b, 'note')); return { reload: true, toast: { title: d === 'approved' ? 'Approved' : 'Declined', kind: d === 'approved' ? 'success' : 'info' } }; }));
  r.post('/office/:id/received', (ctx) => attempt(ctx, (b) => { const p = pur(ctx); sp.officeReceived(app, user(ctx), p.id, str(b, 'billNo'), file(b)); return { reload: true, toast: { title: 'Recorded as received', body: 'Accounts has been told what is to be paid.', kind: 'success' } }; }));
  r.post('/office/:id/pay', (ctx) => attempt(ctx, (b) => { const p = pur(ctx); sp.payPurchase(app, user(ctx), p.id, { date: str(b, 'date') || localDateString(new Date()), mode: str(b, 'mode'), ref: str(b, 'ref') }); return { reload: true, toast: { title: 'Payment recorded', body: 'It is in the ledger.', kind: 'success' } }; }));
  r.post('/office/:id/cancel', (ctx) => attempt(ctx, (b) => { const p = pur(ctx); const u = user(ctx); if (!money.isAccounts(app, u) && p.requested_by !== u.id) throw new HttpError(403, 'Only the person who raised it or Accounts can cancel it.'); if (!['requested', 'approved'].includes(p.status)) throw new HttpError(409, 'This purchase has gone too far to cancel.'); if (str(b, 'reason').trim().length < 3) throw new HttpError(400, 'Say why it is cancelled.');
    app.db.run("UPDATE purchases SET status = 'cancelled', decision_note = ?, updated_at = ? WHERE id = ?", [str(b, 'reason').trim(), new Date().toISOString(), p.id]); if (p.task_id) app.db.run("UPDATE tasks SET status = 'cancelled' WHERE id = ? AND status = 'open'", [p.task_id]); return { redirect: '/office', toast: { title: 'Cancelled', kind: 'info' } }; }));
  r.get('/office/:id/bill', (ctx) => { const p = pur(ctx); const f = sp.purchaseBill(app, p.id); if (!f) throw new HttpError(404, 'No bill is attached.'); return { status: 200, headers: { 'content-type': f.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }, body: f.body }; });
}
