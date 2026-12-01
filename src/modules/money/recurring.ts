// Repeating payments: subscriptions (ChatGPT, Claude), rent, internet, the tea bill. Each has an amount, how often it
// comes round, and the date it is next due. Accounts is reminded before the date; recording the payment puts it in the
// ledger and moves the due date on.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { localDateString } from '../../lib/time.ts';
import type { Employee } from '../people/model.ts';
import { isAccounts, recordStandingPayment, PAY_MODES, type Claim } from './service.ts';
import { claim as claimOnce } from '../nudges/service.ts';

export type Frequency = 'weekly' | 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
export const FREQ: { value: Frequency; label: string; perMonth: number }[] = [{ value: 'weekly', label: 'Every week', perMonth: 52 / 12 }, { value: 'monthly', label: 'Every month', perMonth: 1 }, { value: 'quarterly', label: 'Every 3 months', perMonth: 1 / 3 }, { value: 'half_yearly', label: 'Every 6 months', perMonth: 1 / 6 }, { value: 'yearly', label: 'Every year', perMonth: 1 / 12 }];
export const FREQ_LABEL: Record<string, string> = Object.fromEntries(FREQ.map((f) => [f.value, f.label]));
export interface Recurring {
  id: string; name: string; vendor: string; category: string; department_id: string | null; team: string | null; amount: number; frequency: Frequency; next_due: string; anchor_day: number; remind_days: number;
  pay_mode: string; paid_from: string; owner_id: string | null; owner_name: string | null; notes: string; status: 'active' | 'stopped'; last_paid_on: string | null; last_amount: number | null; created_at: string;
  /** Days until it is due: 0 today, negative when it is late. */
  days: number;
}
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const clean = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const SELECT = 'SELECT r.*, d.name AS team, e.full_name AS owner_name FROM recurring_payments r LEFT JOIN departments d ON d.id = r.department_id LEFT JOIN employees e ON e.id = r.owner_id';
const withDays = (r: Omit<Recurring, 'days'>, today: string): Recurring => ({ ...r, days: Math.round((new Date(`${r.next_due}T06:00:00Z`).getTime() - new Date(`${today}T06:00:00Z`).getTime()) / 86_400_000) });

/** The next due date after `from`. A monthly payment keeps its day of the month (the 31st falls on the last day of shorter months). */
export function nextAfter(from: string, f: Frequency, anchorDay: number): string {
  if (f === 'weekly') return localDateString(new Date(new Date(`${from}T06:00:00Z`).getTime() + 7 * 86_400_000));
  const add = f === 'monthly' ? 1 : f === 'quarterly' ? 3 : f === 'half_yearly' ? 6 : 12; let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)) + add;
  while (m > 12) { m -= 12; y++; } const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(anchorDay, last)).padStart(2, '0')}`;
}
export function canManage(app: App, u: Employee): boolean { return isAccounts(app, u); }
const need = (app: App, u: Employee): void => { if (!canManage(app, u)) throw new HttpError(403, 'Repeating payments are kept by Accounts.'); };
export function listRecurring(app: App, opts: { all?: boolean } = {}, today = localDateString(new Date())): Recurring[] {
  return app.db.all<Omit<Recurring, 'days'>>(`${SELECT} ${opts.all ? '' : "WHERE r.status = 'active'"} ORDER BY CASE r.status WHEN 'active' THEN 0 ELSE 1 END, r.next_due, r.name`).map((r) => withDays(r, today));
}
export function getRecurring(app: App, id: string): Recurring | undefined { const r = app.db.get<Omit<Recurring, 'days'>>(`${SELECT} WHERE r.id = ?`, [id]); return r ? withDays(r, localDateString(new Date())) : undefined; }
/** What the active payments come to in an average month. */
export function monthlyTotal(list: Recurring[]): number { return Math.round(list.filter((r) => r.status === 'active').reduce((n, r) => n + r.amount * (FREQ.find((f) => f.value === r.frequency)?.perMonth || 1), 0)); }
export function paymentsOf(app: App, id: string): { id: string; amount: number; expense_date: string; pay_mode: string; pay_ref: string }[] { return app.db.all('SELECT id, amount, expense_date, pay_mode, pay_ref FROM expenses WHERE recurring_id = ? ORDER BY expense_date DESC, created_at DESC LIMIT 36', [id]); }

export interface RecurringInput { name?: unknown; vendor?: unknown; category?: unknown; departmentId?: unknown; amount?: unknown; frequency?: unknown; nextDue?: unknown; remindDays?: unknown; payMode?: unknown; paidFrom?: unknown; ownerId?: unknown; notes?: unknown }
function fields(app: App, input: RecurringInput): { name: string; vendor: string; category: string; dept: string | null; amount: number; frequency: Frequency; nextDue: string; remind: number; payMode: string; paidFrom: string; owner: string | null; notes: string } {
  const name = clean(input.name, 100); if (name.length < 2) throw new HttpError(400, 'Give it a name, such as "ChatGPT Team" or "Office tea".');
  const amount = Math.round(Number(input.amount) * 100) / 100; if (!(amount > 0)) throw new HttpError(400, 'Enter the amount for each payment.');
  const frequency = FREQ.some((f) => f.value === input.frequency) ? input.frequency as Frequency : 'monthly';
  if (!isDay(input.nextDue)) throw new HttpError(400, 'Choose the date it is next due.');
  const remind = input.remindDays === undefined || input.remindDays === '' || input.remindDays === null ? 3 : Math.round(Number(input.remindDays)); if (!(remind >= 0 && remind <= 30)) throw new HttpError(400, 'The reminder can be 0 to 30 days before.');
  const dept = input.departmentId && app.db.get('SELECT 1 AS x FROM departments WHERE id = ?', [String(input.departmentId)]) ? String(input.departmentId) : null;
  const owner = input.ownerId && app.db.get("SELECT 1 AS x FROM employees WHERE id = ? AND status = 'active'", [String(input.ownerId)]) ? String(input.ownerId) : null;
  return { name, vendor: clean(input.vendor, 120), category: clean(input.category, 60) || 'Other', dept, amount, frequency, nextDue: input.nextDue, remind, payMode: PAY_MODES.includes(String(input.payMode)) ? String(input.payMode) : '', paidFrom: clean(input.paidFrom, 80), owner, notes: clean(input.notes, 500) };
}
export function addRecurring(app: App, actor: Employee, input: RecurringInput): Recurring {
  need(app, actor); const f = fields(app, input); const id = app.db.nextId('RP'); const at = new Date().toISOString();
  app.db.run('INSERT INTO recurring_payments (id, name, vendor, category, department_id, amount, frequency, next_due, anchor_day, remind_days, pay_mode, paid_from, owner_id, notes, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, f.name, f.vendor, f.category, f.dept, f.amount, f.frequency, f.nextDue, Number(f.nextDue.slice(8, 10)), f.remind, f.payMode, f.paidFrom, f.owner, f.notes, 'active', actor.id, at, at]);
  audit(app.db, { actorId: actor.id, entity: 'recurring', entityId: id, action: 'added', after: { name: f.name, amount: f.amount, frequency: f.frequency, nextDue: f.nextDue } });
  return getRecurring(app, id)!;
}
export function editRecurring(app: App, actor: Employee, id: string, input: RecurringInput): Recurring {
  need(app, actor); const r = getRecurring(app, id); if (!r) throw new HttpError(404, 'That repeating payment is not on record.'); const f = fields(app, input);
  app.db.run('UPDATE recurring_payments SET name = ?, vendor = ?, category = ?, department_id = ?, amount = ?, frequency = ?, next_due = ?, anchor_day = ?, remind_days = ?, pay_mode = ?, paid_from = ?, owner_id = ?, notes = ?, updated_at = ? WHERE id = ?',
    [f.name, f.vendor, f.category, f.dept, f.amount, f.frequency, f.nextDue, Number(f.nextDue.slice(8, 10)), f.remind, f.payMode, f.paidFrom, f.owner, f.notes, new Date().toISOString(), id]);
  audit(app.db, { actorId: actor.id, entity: 'recurring', entityId: id, action: 'changed', before: { amount: r.amount, next_due: r.next_due, frequency: r.frequency }, after: { amount: f.amount, nextDue: f.nextDue, frequency: f.frequency } });
  return getRecurring(app, id)!;
}
export function setStatus(app: App, actor: Employee, id: string, status: 'active' | 'stopped', reason = ''): Recurring {
  need(app, actor); const r = getRecurring(app, id); if (!r) throw new HttpError(404, 'That repeating payment is not on record.');
  if (status === 'stopped' && clean(reason, 200).length < 3) throw new HttpError(400, 'Write why it is being stopped (cancelled, replaced, no longer needed).');
  app.db.run('UPDATE recurring_payments SET status = ?, notes = CASE WHEN ? <> \'\' THEN trim(notes || \' \' || ?) ELSE notes END, updated_at = ? WHERE id = ?', [status, status === 'stopped' ? 'x' : '', status === 'stopped' ? `Stopped: ${clean(reason, 200)}.` : '', new Date().toISOString(), id]);
  audit(app.db, { actorId: actor.id, entity: 'recurring', entityId: id, action: status, after: { reason } }); return getRecurring(app, id)!;
}
/** Record that this round was paid. It goes in the ledger, and the due date moves on to the next round. */
export function payRecurring(app: App, actor: Employee, id: string, input: { amount?: unknown; date?: unknown; mode?: unknown; ref?: unknown; note?: unknown; doc?: string; docName?: string }): { r: Recurring; expense: Claim } {
  need(app, actor); const r = getRecurring(app, id); if (!r) throw new HttpError(404, 'That repeating payment is not on record.'); if (r.status !== 'active') throw new HttpError(400, 'This payment has been stopped. Start it again first.');
  const amount = input.amount === undefined || input.amount === '' || input.amount === null ? r.amount : Number(input.amount);
  const expense = recordStandingPayment(app, actor, { recurringId: r.id, name: r.name, vendor: r.vendor, category: r.category, departmentId: r.department_id, amount, date: isDay(input.date) ? input.date : localDateString(new Date()), mode: String(input.mode || r.pay_mode), ref: clean(input.ref, 80), note: clean(input.note, 200), doc: input.doc, docName: input.docName });
  // The next round is counted from the date it was due, not the day it happened to be paid, so the date does not drift.
  let next = nextAfter(r.next_due, r.frequency, r.anchor_day); const paidOn = expense.expense_date || localDateString(new Date()); while (next <= paidOn) next = nextAfter(next, r.frequency, r.anchor_day);
  app.db.run('UPDATE recurring_payments SET next_due = ?, last_paid_on = ?, last_amount = ?, pay_mode = CASE WHEN pay_mode = \'\' THEN ? ELSE pay_mode END, updated_at = ? WHERE id = ?', [next, paidOn, expense.amount, expense.pay_mode, new Date().toISOString(), id]);
  return { r: getRecurring(app, id)!, expense };
}
/** Daily: tell Accounts (and the person who uses it) before a payment is due, on the day, and each week it stays unpaid. */
export function recurringReminders(app: App, now = new Date()): number {
  const today = localDateString(now); let sent = 0;
  const accounts = app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'ACC' AND e.status = 'active'").map((x) => x.id);
  for (const r of listRecurring(app, {}, today)) {
    const when = r.days < 0 ? `late:${Math.floor(-r.days / 7)}` : r.days === 0 ? 'due' : r.days <= r.remind_days ? 'soon' : ''; if (!when) continue;
    if (!claimOnce(app, `recur:${r.id}:${r.next_due}:${when}`)) continue;
    const title = r.days < 0 ? `Not paid yet: ${r.name}, due ${-r.days} day${r.days === -1 ? '' : 's'} ago` : r.days === 0 ? `Due today: ${r.name}` : `Due in ${r.days} day${r.days === 1 ? '' : 's'}: ${r.name}`;
    const body = `₹${Math.round(r.amount).toLocaleString('en-IN')} · ${FREQ_LABEL[r.frequency].toLowerCase()}${r.paid_from ? ` · paid from ${r.paid_from}` : ''}. Record the payment once it is made.`;
    for (const id of new Set([...accounts, ...(r.owner_id ? [r.owner_id] : [])])) { app.notify.send({ employeeId: id, title, body, link: '/money/recurring', kind: r.days <= 0 ? 'warn' : 'info', email: false }); sent++; }
  }
  return sent;
}
