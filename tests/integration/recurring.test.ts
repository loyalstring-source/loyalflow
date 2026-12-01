// Renewals and repeating payments: due dates, reminders, and every payment in the ledger.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, emp } from '../helpers.ts';
import * as rec from '../../src/modules/money/recurring.ts';
import { localDateString, addDays } from '../../src/lib/time.ts';

let s: TestServer; const ACC = 'mahesh.mapari@loyalstring.com';
before(async () => { s = await startServer(); s.app.db.run('UPDATE expenses SET recurring_id = NULL'); s.app.db.run('DELETE FROM recurring_payments'); s.app.db.run('DELETE FROM notifications'); });
after(async () => { await s.close(); });
const d = (n: number) => localDateString(addDays(new Date(), n));
const lines = (expenseId: string) => s.app.db.all<{ type: string; debit: number; credit: number }>('SELECT type, debit, credit FROM expense_ledger WHERE expense_id = ? ORDER BY id', [expenseId]);
const notes = (like: string) => s.app.db.all('SELECT id FROM notifications WHERE title LIKE ?', [like]).length;

describe('renewals', () => {
  test('the next date keeps the day of the month, and month ends are handled', () => {
    assert.equal(rec.nextAfter('2026-12-05', 'monthly', 5), '2027-01-05');
    assert.equal(rec.nextAfter('2027-01-31', 'monthly', 31), '2027-02-28'); assert.equal(rec.nextAfter('2027-02-28', 'monthly', 31), '2027-03-31');
    assert.equal(rec.nextAfter('2026-12-05', 'quarterly', 5), '2027-03-05'); assert.equal(rec.nextAfter('2026-12-05', 'yearly', 5), '2027-12-05'); assert.equal(rec.nextAfter('2026-12-05', 'weekly', 5), '2026-12-12');
  });
  test('only Accounts and the executives can add one; others cannot', () => {
    const acc = emp(s.app, ACC);
    assert.throws(() => rec.addRecurring(s.app, emp(s.app, BDM), { name: 'ChatGPT', amount: 2000, nextDue: d(5) }));
    assert.throws(() => rec.addRecurring(s.app, acc, { name: 'ChatGPT', amount: 0, nextDue: d(5) }), /amount/);
    assert.throws(() => rec.addRecurring(s.app, acc, { name: 'ChatGPT', amount: 100, nextDue: 'soon' }), /date/);
    const r = rec.addRecurring(s.app, acc, { name: 'ChatGPT Team', vendor: 'OpenAI', category: 'Software', amount: 5200, frequency: 'monthly', nextDue: d(2), payMode: 'Card', paidFrom: 'Company card ending 4321' });
    assert.equal(r.status, 'active'); assert.equal(r.days, 2); assert.equal(rec.monthlyTotal(rec.listRecurring(s.app)), 5200);
    rec.addRecurring(s.app, emp(s.app, COO), { name: 'Domain renewal', amount: 12000, frequency: 'yearly', nextDue: d(200) }); assert.equal(rec.monthlyTotal(rec.listRecurring(s.app)), 6200);
  });
  test('recording a payment writes the bill and the payment in the ledger and moves the due date on', () => {
    const acc = emp(s.app, ACC); const r = rec.listRecurring(s.app).find((x) => x.name === 'ChatGPT Team')!; const due = r.next_due;
    assert.throws(() => rec.payRecurring(s.app, acc, r.id, { date: d(0), mode: 'Card' }), /./); // a card payment needs a reference
    const out = rec.payRecurring(s.app, acc, r.id, { amount: 5350, date: d(0), mode: 'Card', ref: 'INV-88121' });
    assert.equal(out.expense.status, 'paid'); assert.equal(out.expense.amount, 5350);
    const l = lines(out.expense.id); assert.deepEqual(l.map((x) => x.type), ['vendor_bill', 'vendor_paid']); assert.equal(l[0].debit + l[0].credit, 5350); assert.equal(l[1].debit + l[1].credit, 5350);
    assert.equal(out.r.next_due, rec.nextAfter(due, 'monthly', r.anchor_day)); assert.equal(out.r.last_paid_on, d(0)); assert.equal(out.r.last_amount, 5350); assert.equal(out.r.amount, 5200);
    assert.equal(rec.paymentsOf(s.app, r.id).length, 1);
    assert.throws(() => rec.payRecurring(s.app, emp(s.app, BDM), r.id, { mode: 'Cash' }));
  });
  test('a late payment still lands on a future date; cash needs no reference', () => {
    const acc = emp(s.app, ACC); const r = rec.addRecurring(s.app, acc, { name: 'Office tea', vendor: 'Tea vendor', category: 'Office', amount: 3000, frequency: 'monthly', nextDue: d(-40) });
    assert.ok(r.days < 0); const out = rec.payRecurring(s.app, acc, r.id, { date: d(0), mode: 'Cash' }); assert.ok(out.r.next_due > d(0)); assert.equal(out.r.next_due.slice(8), r.next_due.slice(8));
  });
  test('reminders go before, on the day and weekly when late, each once', () => {
    const acc = emp(s.app, ACC); s.app.db.run('DELETE FROM notifications');
    rec.addRecurring(s.app, acc, { name: 'Claude Team', amount: 9000, nextDue: d(3), remindDays: 3 }); rec.addRecurring(s.app, acc, { name: 'Internet', amount: 1500, nextDue: d(0) });
    const late = rec.addRecurring(s.app, acc, { name: 'Water cans', amount: 800, nextDue: d(-2) }); rec.addRecurring(s.app, acc, { name: 'Far away', amount: 100, nextDue: d(20) });
    assert.ok(rec.recurringReminders(s.app) > 0); assert.ok(notes('Due in 3 days: Claude Team') >= 1); assert.ok(notes('Due today: Internet') >= 1); assert.ok(notes('Not paid yet: Water cans%') >= 1); assert.equal(notes('%Far away%'), 0);
    assert.equal(rec.recurringReminders(s.app), 0);
    assert.ok(rec.recurringReminders(s.app, addDays(new Date(), 6)) > 0); // a week late: reminded again
    rec.setStatus(s.app, acc, late.id, 'stopped', 'Vendor changed'); s.app.db.run('DELETE FROM notifications'); rec.recurringReminders(s.app, addDays(new Date(), 20)); assert.equal(notes('%Water cans%'), 0);
    assert.throws(() => rec.payRecurring(s.app, acc, late.id, { mode: 'Cash' }), /stopped/); assert.throws(() => rec.setStatus(s.app, acc, late.id, 'stopped', ''), /why/);
  });
  test('the pages: Accounts adds, edits and pays; the ledger shows it; others are refused', async () => {
    const a = new Client(s.base); await a.login(ACC);
    const add = await a.postJson('/money/recurring', { name: 'Zoho One', vendor: 'Zoho', category: 'Software', amount: '4500', frequency: 'monthly', nextDue: d(1), payMode: 'UPI' }); assert.equal(add.status, 200);
    const r = rec.listRecurring(s.app).find((x) => x.name === 'Zoho One')!;
    const page = await a.get('/money/recurring'); assert.equal(page.status, 200); const pt = await page.text(); assert.match(pt, /Zoho One/); assert.match(pt, /In an average month/);
    for (const u of [`/money/recurring/new`, `/money/recurring/${r.id}`, `/money/recurring/${r.id}/edit`, `/money/recurring/${r.id}/pay`]) assert.equal((await a.get(u)).status, 200, u);
    assert.equal((await a.postJson(`/money/recurring/${r.id}/edit`, { name: 'Zoho One', amount: '4800', frequency: 'monthly', nextDue: d(1) })).status, 200); assert.equal(rec.getRecurring(s.app, r.id)!.amount, 4800);
    assert.equal((await a.postJson(`/money/recurring/${r.id}/pay`, { amount: '4800', date: d(0), mode: 'UPI', ref: 'UPI123456' })).status, 200);
    const led = await a.get('/money/ledger'); assert.equal(led.status, 200); assert.match(await led.text(), /Zoho/);
    assert.equal((await a.postJson(`/money/recurring/${r.id}/stop`, { reason: 'Moved to yearly plan' })).status, 200); assert.equal(rec.getRecurring(s.app, r.id)!.status, 'stopped');
    assert.equal((await a.postJson(`/money/recurring/${r.id}/start`, {})).status, 200);
    const b = new Client(s.base); await b.login(BDM); assert.ok((await b.get('/money/recurring')).status >= 400); assert.ok((await b.postJson('/money/recurring', { name: 'X', amount: '1', nextDue: d(1) })).status >= 400);
  });
});
