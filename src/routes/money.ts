// Expenses and advances: claiming, the Accounts desk, documents, payments and the ledger.
import type { App } from '../app.ts';
import { Router, htmlResponse, file, HttpError } from '../lib/http.ts';
import { type Employee, listEmployees } from '../modules/people/model.ts';
import { scopeFor } from '../lib/scope.ts';
import { localDateString } from '../lib/time.ts';
import { submitClaim, requireClaim, getClaim, listDocs, addDoc, readDoc, markPaid, settleAdvance, advanceState, openAdvances, myClaims, settlementsOf, entriesOf, accountsDesk, ledger, balanceOf, balances, isAccounts, type Kind,
  addVendorBill, pettyBalance, pettyTopUp, pettySpend, pettyRecent, months, closeMonth, reopenMonth, markPosted, booksExport, limits, saveLimits, moneySettings, saveMoneySettings, travelVerifier, saveTravelVerifier, needsVerifier } from '../modules/money/service.ts';
import { budgetFor } from '../modules/ops/service.ts';
import { getTrip } from '../modules/geo/trips.ts';
import * as rec from '../modules/money/recurring.ts';
import { getReport } from '../modules/reports/engine.ts';
import { listDeals } from '../modules/sales/service.ts';
import { recurringPage, recurringDetailPage, recurringModal, recurringPayModal } from '../ui/pages/money.ts';
import { payGuidePage, type PayChoice } from '../ui/pages/money.ts';
import { canBuy, canRaiseOffice } from '../modules/orders/supply.ts';
import { pettyHolders } from '../modules/money/service.ts';
import { myMoneyPage, newClaimModal, claimPage, payModal, accountsPage, ledgerPage, vendorModal, pettyModal, moneySettingsModal } from '../ui/pages/money.ts';
import { listDepartments } from '../modules/people/model.ts';
import * as lists from '../lib/lists.ts';
import { done, fail, view, user, str, num } from './helpers.ts';

export function register(r: Router<Employee>, app: App): void {
  r.get('/money', (ctx) => { const v = view(ctx); const me = v.user; return htmlResponse(myMoneyPage(v, { claims: myClaims(app, me.id), balance: balanceOf(app, me.id), advances: openAdvances(app, me.id), accounts: isAccounts(app, me) })); });
  r.get('/pay', (ctx) => {
    const v = view(ctx); const u = v.user; const acc = isAccounts(app, u); const buy = canBuy(app, u); const office = canRaiseOffice(app, u); const holders = pettyHolders(app);
    const names = (ids: string[]): string => listEmployees(app.db, { status: 'active' }).filter((e) => ids.includes(e.id)).map((e) => e.full_name).join(' or ');
    const choices: PayChoice[] = [
      { icon: 'rupee', title: 'I paid from my own pocket', about: 'Travel, food on a visit, courier, anything you paid for the company. Attach the bill.', go: { label: 'Claim an expense', modal: '/money/new?kind=reimbursement' } },
      { icon: 'rupee', title: 'I need money before I spend', about: 'For a trip or a site visit. You settle it with bills afterwards.', go: { label: 'Ask for an advance', modal: '/money/new?kind=advance' } },
      { icon: 'laptop', title: 'Something for the office', about: 'Stationery, toiletries, furniture, repairs, a laptop. It can be bought on credit and paid later.', ...(office ? { go: { label: 'Office purchase', href: '/office/new' } } : { ask: 'Ask HR. They raise it and the COO or CEO approves.' }) },
      { icon: 'rupee', title: 'A small cash spend', about: 'Tea, a courier, a small repair, paid from petty cash.', ...(holders.includes(u.id) || acc ? { go: { label: 'Petty cash', href: '/office/petty' } } : { ask: holders.length ? `Ask ${names(holders)}, who hold the petty cash.` : 'Nobody holds petty cash yet. Ask Accounts.' }) },
      { icon: 'grid', title: 'Material or parts for a customer order', about: 'Tags, readers, antennas and other items that go into an order.', ...(buy ? { go: { label: 'Purchase request', href: '/purchases/new' } } : { ask: 'Open the order and press "Ask Accounts to buy what is short". Accounts raises the purchase.' }) },
      ...(acc ? [{ icon: 'file', title: 'A bill has come from a vendor', about: 'A bill with no purchase request behind it, such as rent, electricity or a service.', go: { label: 'Accounts desk', href: '/money/accounts' } },
        { icon: 'calendar', title: 'Something paid every month or year', about: 'Rent, software, insurance, internet. Set it once and LoyalFlow reminds you before each date.', go: { label: 'Renewals', href: '/money/recurring' } }] as PayChoice[]
        : [{ icon: 'calendar', title: 'A subscription or a repeating payment', about: 'Software seats, internet, insurance.', ask: 'Tell Accounts. They keep the renewals list.' }] as PayChoice[])
    ];
    return htmlResponse(payGuidePage(v, choices));
  });
  r.get('/money/new', (ctx) => {
    const v = view(ctx); const q = ctx.query.get('kind'); const kind: Kind = q === 'advance' || q === 'settlement' ? q : 'reimbursement';
    const deals = kind === 'reimbursement' && (['SAL', 'PRE'].includes(v.deptCode) || v.isManager) ? listDeals(app, { ownerIds: v.isManager ? undefined : [v.user.id], open: true }).slice(0, 100).map((d) => ({ id: d.id, label: `${d.id} · ${d.customer_name || d.title}` })) : [];
    const b = budgetFor(app, v.user.id);
    const tr = ctx.query.get('trip') ? getTrip(app, ctx.query.get('trip')!) : undefined; const vid = needsVerifier(app, v.user) ? travelVerifier(app) : '';
    return htmlResponse(newClaimModal(v, { trip: tr && tr.employee_id === v.user.id ? { id: tr.id, label: `${tr.stops.map((s) => s.city).join(' → ')}, ${tr.from_date} to ${tr.to_date}` } : null, verifier: vid ? listEmployees(app.db, { status: 'active' }).find((e) => e.id === vid)?.full_name : '', kind, advances: openAdvances(app, v.user.id), advanceId: ctx.query.get('advance') || '', deals, budget: b ? { remaining: b.remaining, amount: b.amount } : null }));
  });
  r.post('/money', async (ctx) => {
    const me = user(ctx); const b = await ctx.body();
    const c = submitClaim(app, me, { kind: str(b, 'kind'), category: str(b, 'category'), amount: num(b, 'amount'), description: str(b, 'description'), expenseDate: str(b, 'expenseDate'), advanceId: str(b, 'advanceId'), dealId: str(b, 'dealId'), tripId: str(b, 'tripId'), km: num(b, 'km'), doc: str(b, 'doc') || undefined, docName: str(b, 'docName'), vendorName: str(b, 'vendorName'), vendorGstin: str(b, 'vendorGstin'), billNo: str(b, 'billNo'), gstAmount: num(b, 'gstAmount') });
    return done(ctx, { reload: true, toast: { title: c.kind === 'advance' ? 'Advance requested' : c.kind === 'settlement' ? 'Bills sent for approval' : 'Expense sent for approval', body: `With ${c.approver_name || 'your approver'}.${c.over_limit != null ? ' It is above the limit for this category; the approver has been told.' : ''}${c.kind !== 'advance' && !c.docs ? ' Remember to attach the bill.' : ''}`, kind: 'success' } });
  });
  r.get('/money/accounts', (ctx) => { const v = view(ctx); if (!isAccounts(app, v.user)) return fail(ctx, 403, 'The Accounts desk is for the Accounts team.'); return htmlResponse(accountsPage(v, accountsDesk(app), { petty: pettyBalance(app), pettyRecent: pettyRecent(app), months: months(app), limits: limits(app).size, settings: moneySettings(app), canReopen: !!v.user.is_admin || v.user.functional_role === 'executive' })); });
  r.get('/money/ledger', (ctx) => {
    const v = view(ctx); const me = v.user; const acc = isAccounts(app, me); const scope = scopeFor(app.db, me); const wide = acc || scope.level !== 'self';
    const allowed = (id: string): boolean => acc || scope.people.has(id);
    const asked = ctx.query.get('person') || ''; const personId = !wide ? me.id : asked && allowed(asked) ? asked : '';
    const people = wide ? listEmployees(app.db, { status: 'active' }).filter((e) => allowed(e.id)).map((e) => ({ id: e.id, full_name: e.full_name })) : [];
    const entries = ledger(app, { employeeId: personId || undefined, people: acc ? null : scope.people }).reverse().slice(0, 500);
    const name = personId ? (personId === me.id ? me.full_name : people.find((p) => p.id === personId)?.full_name || personId) : '';
    return htmlResponse(ledgerPage(v, { entries, person: personId ? { id: personId, name } : null, balance: personId ? balanceOf(app, personId) : 0, balances: personId ? [] : balances(app).filter((b) => allowed(b.id)), people, accounts: acc, wide, vendor: acc && !personId ? ledger(app, { party: 'vendor' }).reverse().slice(0, 300) : [], canExport: !!getReport('fin-ledger')?.allowed(app, me) }));
  });
  // ----- Accounts only: vendor bills, petty cash, limits, month close and the file for Zoho Books -----
  const accountsOnly = (ctx: Parameters<Parameters<typeof r.get>[1]>[0]): Employee => { const me = user(ctx); if (!isAccounts(app, me)) throw new HttpError(403, 'This is for the Accounts team.'); return me; };
  const depts = (): { id: string; name: string }[] => listDepartments(app.db).map((d) => ({ id: d.id, name: d.name }));
  const billInput = (b: Record<string, unknown>) => ({ vendorName: str(b, 'vendorName'), vendorGstin: str(b, 'vendorGstin'), billNo: str(b, 'billNo'), billDate: str(b, 'billDate'), category: str(b, 'category'), departmentId: str(b, 'departmentId'), amount: num(b, 'amount'), gstAmount: num(b, 'gstAmount'), description: str(b, 'description'), doc: str(b, 'doc') || undefined, docName: str(b, 'docName') });
  r.get('/money/vendor/new', (ctx) => { accountsOnly(ctx); return htmlResponse(vendorModal(view(ctx), depts())); });
  r.post('/money/vendor', async (ctx) => { const me = accountsOnly(ctx); const c = addVendorBill(app, me, billInput(await ctx.body())); return done(ctx, { reload: true, toast: { title: 'Vendor bill sent for approval', body: `${c.vendor_name} · with ${c.approver_name || 'the approver'}`, kind: 'success' } }); });
  r.get('/money/petty', (ctx) => { accountsOnly(ctx); return htmlResponse(pettyModal(view(ctx), { balance: pettyBalance(app), cap: moneySettings(app).pettyCap, depts: depts(), today: localDateString(new Date()) })); });
  r.post('/money/petty/spend', async (ctx) => { const me = accountsOnly(ctx); const c = pettySpend(app, me, billInput(await ctx.body())); return done(ctx, { reload: true, toast: { title: 'Paid from petty cash', body: `${c.id} · ${pettyBalance(app).toLocaleString('en-IN')} left in the box`, kind: 'success' } }); });
  r.post('/money/petty/topup', async (ctx) => { const me = accountsOnly(ctx); const b = await ctx.body(); const bal = pettyTopUp(app, me, { amount: num(b, 'amount'), date: str(b, 'date'), mode: str(b, 'mode'), ref: str(b, 'ref') }); return done(ctx, { reload: true, toast: { title: 'Cash added', body: `₹${bal.toLocaleString('en-IN')} in the box now`, kind: 'success' } }); });
  r.get('/money/settings', (ctx) => { accountsOnly(ctx); return htmlResponse(moneySettingsModal(view(ctx), { cats: lists.options('finance.expenseCategories').map((o) => o.value), limits: limits(app), settings: moneySettings(app), verifier: { id: travelVerifier(app), people: listEmployees(app.db, { status: 'active' }).map((e) => ({ id: e.id, full_name: e.full_name })), canSet: view(ctx).user.functional_role === 'executive' } })); });
  r.post('/money/settings', async (ctx) => {
    const me = accountsOnly(ctx); const b = await ctx.body(); const vals: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b)) if (k.startsWith('limit:')) vals[k.slice(6)] = v;
    saveLimits(app, me, vals); saveMoneySettings(app, me, { advanceDays: num(b, 'advanceDays') ?? undefined, pettyCap: num(b, 'pettyCap') ?? undefined });
    if ('travelVerifier' in b && me.functional_role === 'executive') saveTravelVerifier(app, me, str(b, 'travelVerifier'));
    return done(ctx, { reload: true, toast: { title: 'Saved', kind: 'success' } });
  });
  r.post('/money/months/close', async (ctx) => { const me = accountsOnly(ctx); const b = await ctx.body(); closeMonth(app, me, str(b, 'month')); return done(ctx, { reload: true, toast: { title: 'Month closed', body: str(b, 'month'), kind: 'success' } }); });
  r.post('/money/months/reopen', async (ctx) => { const me = user(ctx); const b = await ctx.body(); reopenMonth(app, me, str(b, 'month')); return done(ctx, { reload: true, toast: { title: 'Month reopened', body: str(b, 'month'), kind: 'info' } }); });
  r.post('/money/months/posted', async (ctx) => { const me = accountsOnly(ctx); const b = await ctx.body(); markPosted(app, me, str(b, 'month'), b.on === true || b.on === 'true'); return done(ctx, { reload: true, toast: { title: 'Saved', kind: 'success' } }); });
  r.get('/money/books.csv', (ctx) => {
    accountsOnly(ctx); const month = ctx.query.get('month') || ''; const x = booksExport(app, month);
    const cell = (v: string | number): string => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    return file('﻿' + [x.columns, ...x.rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n', `loyalflow-expenses-${month}.csv`, 'text/csv; charset=utf-8');
  });
  r.get('/money/doc/:id', (ctx) => { const d = readDoc(app, user(ctx), Number(ctx.params.id)); return file(d.body, d.name, d.mime, true); });
  r.get('/money/:id/pay', (ctx) => {
    const v = view(ctx); if (!isAccounts(app, v.user)) return fail(ctx, 403, 'Payments are recorded by Accounts.');
    const c = getClaim(app, ctx.params.id); if (!c) return fail(ctx, 404, 'That claim does not exist.');
    return htmlResponse(payModal(v, c, c.kind === 'advance' ? advanceState(app, c.id) : null, localDateString(new Date())));
  });
  r.post('/money/:id/pay', async (ctx) => {
    const me = user(ctx); const b = await ctx.body(); const c = getClaim(app, ctx.params.id); if (!c) return fail(ctx, 404, 'That claim does not exist.');
    const input = { date: str(b, 'date'), mode: str(b, 'mode'), ref: str(b, 'ref'), note: str(b, 'note'), amount: num(b, 'amount'), doc: str(b, 'doc') || undefined, docName: str(b, 'docName') };
    // A bill handed over at the counter is attached first, so the payment has its support.
    if (c.kind !== 'advance' && !c.bills && input.doc) { addDoc(app, me, c.id, 'bill', input.doc, input.docName || 'bill.jpg'); input.doc = undefined; }
    const out = c.kind === 'advance' && c.status === 'paid' ? settleAdvance(app, me, c.id, input) : markPaid(app, me, c.id, input);
    return done(ctx, { reload: true, toast: { title: out.status === 'settled' ? 'Advance settled' : 'Recorded in the ledger', body: `${out.id} · ${out.employee_name}`, kind: 'success' } });
  });
  r.post('/money/:id/docs', async (ctx) => {
    const me = user(ctx); const b = await ctx.body(); if (!str(b, 'doc')) return fail(ctx, 400, 'Choose a file first.');
    const d = addDoc(app, me, ctx.params.id, str(b, 'kind'), str(b, 'doc'), str(b, 'docName') || 'document.jpg');
    return done(ctx, { reload: true, toast: { title: 'Document attached', body: d.file_name, kind: 'success' } });
  });
  // ----- renewals and repeating payments (Accounts and executives) -----
  const recurData = (v: ReturnType<typeof view>, r: rec.Recurring | null) => ({ r, cats: lists.options('finance.expenseCategories').map((o) => o.value), depts: depts(), people: listEmployees(app.db, { status: 'active' }).map((e) => ({ id: e.id, full_name: e.full_name })), today: localDateString(new Date()) });
  const recInput = (b: Record<string, unknown>): rec.RecurringInput => ({ name: str(b, 'name'), vendor: str(b, 'vendor'), category: str(b, 'category'), departmentId: str(b, 'departmentId'), amount: num(b, 'amount'), frequency: str(b, 'frequency'), nextDue: str(b, 'nextDue'), remindDays: num(b, 'remindDays') ?? undefined, payMode: str(b, 'payMode'), paidFrom: str(b, 'paidFrom'), ownerId: str(b, 'ownerId'), notes: str(b, 'notes') });
  const wrap = async (ctx: Parameters<Parameters<typeof r.get>[1]>[0], fn: () => unknown | Promise<unknown>) => { try { return await fn() as ReturnType<typeof done>; } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  r.get('/money/recurring', (ctx) => { accountsOnly(ctx); const v = view(ctx); const list = rec.listRecurring(app, { all: true }); return htmlResponse(recurringPage(v, { list, monthly: rec.monthlyTotal(list), today: localDateString(new Date()) })); });
  r.get('/money/recurring/new', (ctx) => { accountsOnly(ctx); return htmlResponse(recurringModal(view(ctx), recurData(view(ctx), null))); });
  r.post('/money/recurring', async (ctx) => wrap(ctx, async () => { const x = rec.addRecurring(app, accountsOnly(ctx), recInput(await ctx.body())); return done(ctx, { reload: true, toast: { title: 'Added', body: `${x.name}, next due ${x.next_due}`, kind: 'success' } }); }));
  r.get('/money/recurring/:id', (ctx) => { accountsOnly(ctx); const x = rec.getRecurring(app, ctx.params.id); if (!x) throw new HttpError(404, 'That repeating payment is not on record.'); return htmlResponse(recurringDetailPage(view(ctx), x, rec.paymentsOf(app, x.id))); });
  r.get('/money/recurring/:id/edit', (ctx) => { accountsOnly(ctx); const x = rec.getRecurring(app, ctx.params.id); if (!x) throw new HttpError(404, 'That repeating payment is not on record.'); return htmlResponse(recurringModal(view(ctx), recurData(view(ctx), x))); });
  r.post('/money/recurring/:id/edit', async (ctx) => wrap(ctx, async () => { rec.editRecurring(app, accountsOnly(ctx), ctx.params.id, recInput(await ctx.body())); return done(ctx, { reload: true, toast: { title: 'Saved', kind: 'success' } }); }));
  r.get('/money/recurring/:id/pay', (ctx) => { accountsOnly(ctx); const x = rec.getRecurring(app, ctx.params.id); if (!x) throw new HttpError(404, 'That repeating payment is not on record.'); return htmlResponse(recurringPayModal(view(ctx), x, localDateString(new Date()))); });
  r.post('/money/recurring/:id/pay', async (ctx) => wrap(ctx, async () => { const b = await ctx.body(); const out = rec.payRecurring(app, accountsOnly(ctx), ctx.params.id, { amount: num(b, 'amount') ?? undefined, date: str(b, 'date'), mode: str(b, 'mode'), ref: str(b, 'ref'), note: str(b, 'note'), doc: str(b, 'doc') || undefined, docName: str(b, 'docName') || undefined }); return done(ctx, { reload: true, toast: { title: 'Payment recorded', body: `${out.r.name}: in the ledger. Next due ${out.r.next_due}.`, kind: 'success' } }); }));
  r.post('/money/recurring/:id/stop', async (ctx) => wrap(ctx, async () => { const b = await ctx.body(); rec.setStatus(app, accountsOnly(ctx), ctx.params.id, 'stopped', str(b, 'reason') || str(b, 'note')); return done(ctx, { reload: true, toast: { title: 'Stopped', kind: 'info' } }); }));
  r.post('/money/recurring/:id/start', async (ctx) => wrap(ctx, () => { rec.setStatus(app, accountsOnly(ctx), ctx.params.id, 'active'); return done(ctx, { reload: true, toast: { title: 'Started again', body: 'Check the next due date.', kind: 'success' } }); }));

  r.get('/money/:id', (ctx) => {
    const v = view(ctx); const c = requireClaim(app, v.user, ctx.params.id);
    return htmlResponse(claimPage(v, { c, docs: listDocs(app, c.id), entries: entriesOf(app, c.id), state: c.kind === 'advance' && ['paid', 'settled'].includes(c.status) ? advanceState(app, c.id) : null,
      settlements: c.kind === 'advance' ? settlementsOf(app, c.id) : [], advance: c.advance_id ? getClaim(app, c.advance_id) || null : null, accounts: isAccounts(app, v.user), own: c.employee_id === v.user.id }));
  });
}
