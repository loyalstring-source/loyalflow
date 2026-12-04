// Leave, as the Attendance and Leave Policy HR-AL-001 sets it out. In force for leave dated on or after the policy's start
// date (1 January 2027 unless HR changes it). Earlier leave keeps the old types and is left exactly as it was.
//
//   · Earned leave (EL): 1.5 days credited each month to confirmed staff, so 18 a year. None during probation.
//   · Sick or casual leave (SL/CL): 7 a year, in proportion for a person confirmed during the year. None during probation.
//   · Leave without pay (LWP): for probation, and for days beyond a balance.
//   · Maternity leave: as the law gives; no balance is kept.
//   · Work from home: not leave. Approved only by the COO or the CEO; the day counts as worked.
//   · Days are working days: week offs and holidays inside a leave are not counted. A single day can be a half day.
//   · The leave year is the calendar year. Every balance starts fresh on 1 January; unused earned leave is paid out.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { can } from '../../lib/scope.ts';
import { getSetting, shiftByCode, holidaySet } from '../../lib/settings.ts';
import { fromLocal, isWorkingDay, localDateString, addDays } from '../../lib/time.ts';
import type { Employee } from '../people/model.ts';

export interface LeavePolicy {
  /** First day the policy applies to. Leave before this date uses the old types. */
  startsOn: string;
  elPerMonth: number;
  /** Earned leave is credited on the first or the last day of each month. */
  elCreditOn: 'start' | 'end';
  slclPerYear: number;
  probationMonths: number;
  /** Planned earned leave should be asked this many days ahead. */
  elNoticeDays: number;
  /** More earned leave days in a row than this needs specific approval. */
  elMaxRun: number;
  /** More sick or casual days in a row than this needs specific approval. */
  slclMaxRun: number;
  /** HR may ask for a medical certificate for sick leave longer than this many working days. */
  medicalAfterDays: number;
}
export const DEFAULT_POLICY: LeavePolicy = { startsOn: '2027-01-01', elPerMonth: 1.5, elCreditOn: 'end', slclPerYear: 7, probationMonths: 6, elNoticeDays: 7, elMaxRun: 4, slclMaxRun: 3, medicalAfterDays: 1 };
export function policy(app: App): LeavePolicy {
  const row = app.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'leavePolicy'"); let saved: Partial<LeavePolicy> = {};
  if (row) { try { saved = JSON.parse(row.value) as Partial<LeavePolicy>; } catch { saved = {}; } }
  return { ...DEFAULT_POLICY, ...saved };
}
export const canManageLeave = (app: App, e: Employee): boolean => can(app.db, e, 'attendance.manage');
export function savePolicy(app: App, actor: Employee, input: Partial<Record<keyof LeavePolicy, unknown>>): LeavePolicy {
  if (!canManageLeave(app, actor)) throw new HttpError(403, 'Only HR and the executives change the leave rules.');
  const before = policy(app); const num = (v: unknown, min: number, max: number, label: string, step = 1): number => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max || Math.round(n / step) * step !== n) throw new HttpError(400, `${label} must be from ${min} to ${max}${step === 1 ? ', a whole number' : `, in steps of ${step}`}.`); return n; };
  const next: LeavePolicy = {
    startsOn: input.startsOn === undefined ? before.startsOn : /^\d{4}-\d{2}-\d{2}$/.test(String(input.startsOn)) ? String(input.startsOn) : (() => { throw new HttpError(400, 'Pick the date the policy starts.'); })(),
    elPerMonth: input.elPerMonth === undefined ? before.elPerMonth : num(input.elPerMonth, 0, 5, 'Earned leave a month', 0.5),
    elCreditOn: input.elCreditOn === undefined ? before.elCreditOn : input.elCreditOn === 'start' ? 'start' : 'end',
    slclPerYear: input.slclPerYear === undefined ? before.slclPerYear : num(input.slclPerYear, 0, 30, 'Sick or casual leave a year', 0.5),
    probationMonths: input.probationMonths === undefined ? before.probationMonths : num(input.probationMonths, 0, 24, 'Probation months'),
    elNoticeDays: input.elNoticeDays === undefined ? before.elNoticeDays : num(input.elNoticeDays, 0, 60, 'Days of notice'),
    elMaxRun: input.elMaxRun === undefined ? before.elMaxRun : num(input.elMaxRun, 1, 60, 'Earned leave days in a row'),
    slclMaxRun: input.slclMaxRun === undefined ? before.slclMaxRun : num(input.slclMaxRun, 1, 30, 'Sick or casual days in a row'),
    medicalAfterDays: input.medicalAfterDays === undefined ? before.medicalAfterDays : num(input.medicalAfterDays, 0, 30, 'Days before a certificate')
  };
  app.db.run('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by', ['leavePolicy', JSON.stringify(next), new Date().toISOString(), actor.id]);
  audit(app.db, { entity: 'settings', entityId: 'leavePolicy', action: 'update', actorId: actor.id, before, after: next });
  return next;
}

export type LeaveType = 'EL' | 'SLCL' | 'LWP' | 'ML' | 'WFH';
export const TYPE_LABEL: Record<LeaveType, string> = { EL: 'Earned leave', SLCL: 'Sick or casual leave', LWP: 'Leave without pay', ML: 'Maternity leave', WFH: 'Work from home' };
export const isNewType = (t: string): t is LeaveType => t in TYPE_LABEL;
export const typeLabel = (t: string): string => (isNewType(t) ? TYPE_LABEL[t] : t);
/** Requests that hold a balance: sent, part approved, or approved. */
const LIVE = "('pending', 'manager_approved', 'approved')";
const iso = (y: number, m: number, d: number): string => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lastDay = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
const dayAfter = (d: string): string => new Date(new Date(`${d}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
const fmt = (d: string): string => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dayWord = (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}`;

// ---------- probation ----------
/** The last day of probation: the date on the record, or the joining date plus the probation months. Empty when neither is known, which is read as confirmed. */
export function probationEnds(app: App, e: Employee): string {
  const set = (e as Employee & { probation_until?: string | null }).probation_until; if (set) return set;
  if (!e.join_date) return ''; const p = policy(app); if (!p.probationMonths) return '';
  const d = new Date(`${e.join_date}T00:00:00Z`); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + p.probationMonths); d.setUTCDate(Math.min(day, lastDay(d.getUTCFullYear(), d.getUTCMonth() + 1)));
  return new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
}
export const onProbation = (app: App, e: Employee, date: string): boolean => { const end = probationEnds(app, e); return !!end && date <= end; };
/** The first day a person can earn and take paid leave in a year: the later of the policy's start, 1 January, the joining date and the day after probation. */
function eligibleFrom(app: App, e: Employee, year: number): string {
  const p = policy(app); const end = probationEnds(app, e); const c = [`${year}-01-01`, p.startsOn, ...(end ? [dayAfter(end)] : []), ...(e.join_date ? [e.join_date] : [])];
  return c.sort().pop()!;
}

// ---------- what a person has ----------
export interface Credit { date: string; days: number; what: string }
/** Earned leave credits in a year, one for each full month worked as confirmed staff. A month counts when the person was eligible on its first day. */
export function elCredits(app: App, e: Employee, year: number): Credit[] {
  const p = policy(app); const from = eligibleFrom(app, e, year); const out: Credit[] = [];
  const left = (e as Employee & { left_on?: string | null }).left_on || '';
  for (let m = 1; m <= 12; m++) {
    if (iso(year, m, 1) < from) continue; const date = p.elCreditOn === 'start' ? iso(year, m, 1) : iso(year, m, lastDay(year, m));
    if (left && date > left) break; out.push({ date, days: p.elPerMonth, what: `Earned leave for ${new Date(Date.UTC(year, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' })}` });
  }
  return out;
}
/** Sick or casual leave for the year: all of it for someone eligible on 1 January, otherwise in proportion to the full months left, to the nearest half day. */
export function slclGrant(app: App, e: Employee, year: number): Credit | null {
  const p = policy(app); const from = eligibleFrom(app, e, year); if (from > `${year}-12-31`) return null;
  const m = Number(from.slice(5, 7)); const months = from <= `${year}-01-01` ? 12 : from.endsWith('-01') ? 13 - m : 12 - m; if (months <= 0) return null;
  const days = months >= 12 ? p.slclPerYear : Math.round((p.slclPerYear * months / 12) * 2) / 2;
  return days > 0 ? { date: from <= `${year}-01-01` ? `${year}-01-01` : from, days, what: months >= 12 ? 'Sick or casual leave for the year' : `Sick or casual leave for ${months} ${months === 1 ? 'month' : 'months'} of the year` } : null;
}
export interface Adjustment { id: number; type: string; year: number; days: number; note: string; created_at: string; by_name: string | null }
export const adjustments = (app: App, employeeId: string, year: number): Adjustment[] => app.db.all<Adjustment>('SELECT a.id, a.type, a.year, a.days, a.note, a.created_at, e.full_name AS by_name FROM leave_adjustments a LEFT JOIN employees e ON e.id = a.by_id WHERE a.employee_id = ? AND a.year = ? ORDER BY a.id', [employeeId, year]);
/** Days of a type already asked for or approved in a year, without the unpaid part. */
function taken(app: App, employeeId: string, type: string, year: number, exceptId = ''): number {
  return app.db.get<{ d: number | null }>(`SELECT SUM(days - lwp_days) AS d FROM leave_requests WHERE employee_id = ? AND type = ? AND status IN ${LIVE} AND from_date >= ? AND from_date <= ? AND id <> ?`, [employeeId, type, `${year}-01-01`, `${year}-12-31`, exceptId])?.d || 0;
}
export interface Balance { type: 'EL' | 'SLCL'; label: string; credited: number; adjusted: number; used: number; left: number; yearTotal: number }
/** What a person has of earned and sick or casual leave on a date: credited up to that date, plus HR's corrections, less what is asked for or approved in that year. */
export function balances(app: App, e: Employee, asOf: string, exceptId = ''): Balance[] {
  const year = Number(asOf.slice(0, 4)); const adj = adjustments(app, e.id, year); const a = (t: string): number => adj.filter((x) => x.type === t).reduce((s, x) => s + x.days, 0);
  const el = elCredits(app, e, year); const sl = slclGrant(app, e, year);
  const row = (type: 'EL' | 'SLCL', credited: number, yearTotal: number): Balance => { const used = taken(app, e.id, type, year, exceptId); const adjusted = a(type); return { type, label: TYPE_LABEL[type], credited, adjusted, used, left: Math.round((credited + adjusted - used) * 2) / 2, yearTotal }; };
  return [row('EL', el.filter((c) => c.date <= asOf).reduce((s, c) => s + c.days, 0), el.reduce((s, c) => s + c.days, 0)), row('SLCL', sl && sl.date <= asOf ? sl.days : 0, sl ? sl.days : 0)];
}
export function adjust(app: App, actor: Employee, employeeId: string, input: { type: string; year: number; days: number; note: string }): void {
  if (!canManageLeave(app, actor)) throw new HttpError(403, 'Only HR and the executives correct a leave balance.');
  if (input.type !== 'EL' && input.type !== 'SLCL') throw new HttpError(400, 'Choose earned leave or sick or casual leave.');
  if (!Number.isFinite(input.days) || input.days === 0 || Math.abs(input.days) > 60 || Math.round(input.days * 2) !== input.days * 2) throw new HttpError(400, 'Days must be in halves, for example 1.5 or -2.');
  if (input.note.trim().length < 5) throw new HttpError(400, 'Write why the balance is being corrected.');
  app.db.run('INSERT INTO leave_adjustments (employee_id, type, year, days, note, by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [employeeId, input.type, input.year, input.days, input.note.trim().slice(0, 300), actor.id, new Date().toISOString()]);
  audit(app.db, { entity: 'leave', entityId: employeeId, action: 'balance_corrected', actorId: actor.id, after: { type: input.type, year: input.year, days: input.days } });
}

// ---------- asking for leave ----------
/** The working days of a person between two dates: their shift's days, without holidays. */
export function workingDates(app: App, e: Employee, from: string, to: string): string[] {
  const shift = shiftByCode(app.db, e.shift_code); const holidays = holidaySet(app.db); const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = dayAfter(d)) { const [y, m, dd] = d.split('-').map(Number); if (isWorkingDay(fromLocal(y, m, dd, 12, 0), shift, holidays)) out.push(d); }
  return out;
}
export const FLAG_TEXT: Record<string, string> = {
  short_notice: 'Asked with less notice than the policy asks for planned leave',
  long_run: 'More days in a row than the policy normally allows',
  notice_period: 'Planned leave during the notice period needs Management approval',
  medical: 'HR may ask for a medical certificate'
};
export const flagList = (flags: string): string[] => flags.split(',').filter((f) => FLAG_TEXT[f]);
export interface Prepared { type: LeaveType; days: number; lwpDays: number; half: '' | 'first' | 'second'; flags: string[]; note: string }
/**
 * Check a request against the policy and work out what it costs. Returns null for dates before the policy starts, which
 * the caller handles the old way. Throws with a plain reason when the request cannot be sent as it stands.
 */
export function prepare(app: App, e: Employee, input: { type: string; from: string; to: string; half?: string; lwpOk?: boolean; today?: string; exceptId?: string }): Prepared | null {
  const p = policy(app); const today = input.today || localDateString(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to) || input.to < input.from) throw new HttpError(400, 'Check the dates.');
  if (input.to < p.startsOn) { if (isNewType(input.type)) throw new HttpError(400, `${TYPE_LABEL[input.type]} starts on ${fmt(p.startsOn)}. For earlier dates choose one of the current leave types.`); return null; }
  if (input.from < p.startsOn) throw new HttpError(400, `The leave rules change on ${fmt(p.startsOn)}. Send one request up to the day before and another from that date.`);
  if (!isNewType(input.type)) throw new HttpError(400, `From ${fmt(p.startsOn)} choose earned leave, sick or casual leave, leave without pay, maternity leave or work from home.`);
  if (input.from.slice(0, 4) !== input.to.slice(0, 4)) throw new HttpError(400, 'Leave cannot run across the new year, because balances start fresh on 1 January. Send one request for each year.');
  const type = input.type; const half = input.half === 'first' || input.half === 'second' ? input.half : '';
  if (half && input.from !== input.to) throw new HttpError(400, 'A half day is for a single date. Set From and To to the same day.');
  if (half && type === 'ML') throw new HttpError(400, 'Maternity leave is taken in full days.');
  const dates = workingDates(app, e, input.from, input.to); if (!dates.length) throw new HttpError(400, 'Those dates are not working days for you, so no leave is needed.');
  const clash = app.db.get<{ type: string; from_date: string; to_date: string }>(`SELECT type, from_date, to_date FROM leave_requests WHERE employee_id = ? AND status IN ${LIVE} AND from_date <= ? AND to_date >= ? AND id <> ? AND NOT (half <> '' AND ? <> '' AND half <> ?)`, [e.id, input.to, input.from, input.exceptId || '', half, half]);
  if (clash) throw new HttpError(409, `You already have ${typeLabel(clash.type).toLowerCase()} from ${fmt(clash.from_date)} to ${fmt(clash.to_date)}. Cancel or change that request first.`);
  const days = half ? 0.5 : dates.length; const flags: string[] = []; let lwpDays = 0; let outType: LeaveType = type;
  if (type === 'EL' || type === 'SLCL') {
    if (onProbation(app, e, input.from)) throw new HttpError(400, `You are on probation until ${fmt(probationEnds(app, e))}. Paid leave starts after that. For time off now, choose leave without pay.`);
    const have = Math.max(0, balances(app, e, input.from, input.exceptId).find((b) => b.type === type)!.left); const short = Math.max(0, days - have);
    if (short > 0 && !input.lwpOk) throw new HttpError(409, have > 0 ? `You will have ${dayWord(have)} of ${TYPE_LABEL[type].toLowerCase()} on ${fmt(input.from)}, and this needs ${dayWord(days)}. ${dayWord(short)} would be without pay. Tick "take the rest without pay" to send it, or shorten the leave.`
      : `You will have no ${TYPE_LABEL[type].toLowerCase()} on ${fmt(input.from)}. Tick "take the rest without pay" to send it as leave without pay, or pick another type.`);
    lwpDays = short; if (short >= days) { outType = 'LWP'; lwpDays = 0; }
    if (type === 'EL' && input.from < localDateString(addDays(new Date(`${today}T06:30:00Z`), p.elNoticeDays))) flags.push('short_notice');
    if (dates.length > (type === 'EL' ? p.elMaxRun : p.slclMaxRun)) flags.push('long_run');
    if (type === 'SLCL' && dates.length > p.medicalAfterDays) flags.push('medical');
    const leaving = (e as Employee & { left_on?: string | null }).left_on; if (type === 'EL' && leaving && leaving >= input.from) flags.push('notice_period');
  }
  const bits: string[] = []; if (half) bits.push(half === 'first' ? 'First half of the day.' : 'Second half of the day.');
  if (lwpDays) bits.push(`${dayWord(days - lwpDays)} from the balance, ${dayWord(lwpDays)} without pay.`); if (outType === 'LWP' && type !== 'LWP') bits.push('No balance, so all of it is without pay.');
  for (const f of flags) bits.push(`${f === 'medical' ? 'Note' : 'Exception'}: ${FLAG_TEXT[f]}${f === 'short_notice' ? ` (${p.elNoticeDays} days)` : f === 'long_run' ? ` (${type === 'EL' ? p.elMaxRun : p.slclMaxRun})` : ''}.`);
  return { type: outType, days, lwpDays, half, flags, note: bits.join(' ') };
}

// ---------- what each day is, for the month sheet and for pay ----------
export interface Cover { type: string; paid: number; unpaid: number; wfh: boolean; half: string }
/**
 * For each date in a span, what approved leave covers it: how much of the day is paid leave, how much is without pay, or
 * that it is a work-from-home day. Leave from before the policy covers every date in its range and is paid, as it always was.
 */
export function cover(app: App, e: Employee, from: string, to: string): Map<string, Cover> {
  const p = policy(app); const out = new Map<string, Cover>();
  const rows = app.db.all<{ type: string; from_date: string; to_date: string; days: number; lwp_days: number; half: string }>("SELECT type, from_date, to_date, days, lwp_days, half FROM leave_requests WHERE employee_id = ? AND status = 'approved' AND from_date <= ? AND to_date >= ? ORDER BY from_date", [e.id, to, from]);
  for (const r of rows) {
    if (r.from_date < p.startsOn || !isNewType(r.type)) { for (let d = r.from_date; d <= r.to_date; d = dayAfter(d)) if (d >= from && d <= to) out.set(d, { type: r.type, paid: 1, unpaid: 0, wfh: false, half: '' }); continue; }
    const dates = workingDates(app, e, r.from_date, r.to_date); const each = r.half ? 0.5 : 1; let paidLeft = r.type === 'LWP' ? 0 : r.days - r.lwp_days;
    for (const d of dates) {
      const paid = r.type === 'WFH' ? 0 : Math.min(each, Math.max(0, paidLeft)); paidLeft -= paid; if (d < from || d > to) continue;
      const prev = out.get(d); const c: Cover = { type: r.type, paid, unpaid: r.type === 'WFH' ? 0 : each - paid, wfh: r.type === 'WFH', half: r.half };
      out.set(d, prev ? { type: prev.type === c.type ? c.type : `${prev.type}+${c.type}`, paid: prev.paid + c.paid, unpaid: prev.unpaid + c.unpaid, wfh: prev.wfh || c.wfh, half: '' } : c);
    }
  }
  return out;
}
/** True when the policy's rules for hours, late coming and pay apply to a date. */
export const policyOn = (app: App, date: string): boolean => date >= policy(app).startsOn;

// ---------- a person's leave book ----------
export interface LeaveRow { id: string; type: string; from_date: string; to_date: string; days: number; lwp_days: number; half: string; status: string; reason: string; flags: string; doc_asked: number; doc_name: string; manager_note: string | null; hr_note: string | null; created_at: string }
export interface LeaveBook { year: number; today: string; probationEnds: string; onProbation: boolean; balances: Balance[]; credits: Credit[]; adjustments: Adjustment[]; rows: LeaveRow[]; unpaidDays: number; wfhDays: number; active: boolean }
export function leaveBook(app: App, e: Employee, year: number, today = localDateString(new Date())): LeaveBook {
  const asOf = today.slice(0, 4) === String(year) ? today : today < `${year}-01-01` ? `${year}-01-01` : `${year}-12-31`;
  const rows = app.db.all<LeaveRow>('SELECT id, type, from_date, to_date, days, lwp_days, half, status, reason, flags, doc_asked, doc_name, manager_note, hr_note, created_at FROM leave_requests WHERE employee_id = ? AND from_date >= ? AND from_date <= ? ORDER BY from_date DESC', [e.id, `${year}-01-01`, `${year}-12-31`]);
  const live = rows.filter((r) => r.status === 'approved'); const sl = slclGrant(app, e, year);
  return { year, today, probationEnds: probationEnds(app, e), onProbation: onProbation(app, e, asOf), balances: balances(app, e, asOf), credits: [...(sl ? [sl] : []), ...elCredits(app, e, year)].sort((a, b) => a.date.localeCompare(b.date)), adjustments: adjustments(app, e.id, year), rows,
    unpaidDays: live.reduce((s, r) => s + (r.type === 'LWP' ? r.days : r.lwp_days), 0), wfhDays: live.filter((r) => r.type === 'WFH').reduce((s, r) => s + r.days, 0), active: `${year}-12-31` >= policy(app).startsOn };
}

// ---------- cancelling, and medical papers ----------
/** A person cancels their own leave before it starts; HR can cancel any. The days go back to the balance and open approvals are closed. */
export function cancelLeave(app: App, actor: Employee, leaveId: string, today = localDateString(new Date())): void {
  const l = app.db.get<{ id: string; employee_id: string; status: string; from_date: string; task_id: string | null; hr_task_id: string | null; type: string }>('SELECT id, employee_id, status, from_date, task_id, hr_task_id, type FROM leave_requests WHERE id = ?', [leaveId]);
  const hr = canManageLeave(app, actor); if (!l || (l.employee_id !== actor.id && !hr)) throw new HttpError(404, 'That leave request is not on record.');
  if (!['pending', 'manager_approved', 'approved'].includes(l.status)) throw new HttpError(409, 'This request is already closed.');
  if (!hr && l.from_date <= today && l.status === 'approved') throw new HttpError(409, 'This leave has already started. Ask HR to change it.');
  const at = new Date().toISOString(); app.db.run("UPDATE leave_requests SET status = 'cancelled', cancelled_by = ?, cancelled_at = ? WHERE id = ?", [actor.id, at, leaveId]);
  for (const t of [l.task_id, l.hr_task_id]) if (t) app.db.run("UPDATE tasks SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'open'", [at, t]);
  audit(app.db, { entity: 'leave', entityId: leaveId, action: 'cancelled', actorId: actor.id });
  if (l.employee_id !== actor.id) app.notify.send({ employeeId: l.employee_id, title: `Your ${typeLabel(l.type).toLowerCase()} from ${fmt(l.from_date)} was cancelled`, body: `By ${actor.full_name}.`, link: '/leave', kind: 'info', email: false });
}
const folder = (app: App): string => join(app.cfg.dataDir, 'vault', 'leave');
export function askForPaper(app: App, actor: Employee, leaveId: string): void {
  if (!canManageLeave(app, actor)) throw new HttpError(403, 'HR asks for a medical certificate.'); const l = app.db.get<{ employee_id: string; from_date: string }>('SELECT employee_id, from_date FROM leave_requests WHERE id = ?', [leaveId]); if (!l) throw new HttpError(404, 'That leave request is not on record.');
  app.db.run('UPDATE leave_requests SET doc_asked = 1 WHERE id = ?', [leaveId]); app.notify.send({ employeeId: l.employee_id, title: 'HR needs a medical certificate', body: `For your leave from ${fmt(l.from_date)}. Open My leave and attach it.`, link: '/leave', kind: 'warn', email: false });
}
export function attachPaper(app: App, actor: Employee, leaveId: string, file: { base64: string; name: string }): void {
  const l = app.db.get<{ employee_id: string }>('SELECT employee_id FROM leave_requests WHERE id = ?', [leaveId]); if (!l || (l.employee_id !== actor.id && !canManageLeave(app, actor))) throw new HttpError(404, 'That leave request is not on record.');
  const ext = (file.name.split('.').pop() || '').toLowerCase(); if (!['pdf', 'png', 'jpg', 'jpeg'].includes(ext)) throw new HttpError(400, 'Attach a PDF or a photo.');
  const buf = Buffer.from(file.base64.replace(/^data:[^;]+;base64,/, ''), 'base64'); if (!buf.length || buf.length > 5 * 1024 * 1024) throw new HttpError(400, 'The file must be under 5 MB.');
  mkdirSync(folder(app), { recursive: true }); const stored = `${leaveId}-${Date.now()}.${ext}`; writeFileSync(join(folder(app), stored), buf);
  app.db.run('UPDATE leave_requests SET doc_path = ?, doc_name = ? WHERE id = ?', [stored, file.name.replace(/[^\w.\- ()]/g, '_').slice(-100), leaveId]); audit(app.db, { entity: 'leave', entityId: leaveId, action: 'paper_attached', actorId: actor.id });
}
/** Medical papers are private: the person, their approver chain is not included, only HR and the executives. */
export function paper(app: App, actor: Employee, leaveId: string): { buf: Buffer; name: string; mime: string } {
  const l = app.db.get<{ employee_id: string; doc_path: string; doc_name: string }>('SELECT employee_id, doc_path, doc_name FROM leave_requests WHERE id = ?', [leaveId]);
  if (!l || !l.doc_path || (l.employee_id !== actor.id && !canManageLeave(app, actor))) throw new HttpError(404, 'No paper is attached to that request.');
  const path = join(folder(app), l.doc_path); if (!existsSync(path)) throw new HttpError(404, 'No paper is attached to that request.');
  return { buf: readFileSync(path), name: l.doc_name || 'certificate', mime: l.doc_path.endsWith('.pdf') ? 'application/pdf' : l.doc_path.endsWith('.png') ? 'image/png' : 'image/jpeg' };
}

// ---------- the year end ----------
export interface YearEndRow { id: string; name: string; department: string; credited: number; adjusted: number; used: number; unused: number }
/** Unused earned leave at 31 December, person by person. This is what is paid out; the new year starts from nothing. */
export function yearEnd(app: App, year: number): YearEndRow[] {
  const people = app.db.all<Employee & { dept: string }>("SELECT e.*, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive' ORDER BY d.name, e.full_name");
  return people.map((e) => { const b = balances(app, e, `${year}-12-31`).find((x) => x.type === 'EL')!; return { id: e.id, name: e.full_name, department: e.dept, credited: b.credited, adjusted: b.adjusted, used: b.used, unused: Math.max(0, b.left) }; });
}
