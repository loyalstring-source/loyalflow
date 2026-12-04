// Late coming under the Attendance and Leave Policy HR-AL-001: counting violations, the written warnings and the two-week
// Disciplinary Action Plan (DAP), and the daily watch that tells HR, the manager, the COO and the CEO when a step is due.
// LoyalFlow only counts and reminds. A person decides and records each step, and nothing here ends anyone's employment.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { getSetting } from '../../lib/settings.ts';
import { isExecutive } from '../../lib/scope.ts';
import { localDateString, addDays } from '../../lib/time.ts';
import { getEmployee, type Employee } from '../people/model.ts';
import { rules } from './attendance-rules.ts';
import { policy, canManageLeave, workingDates, cover } from './leave.ts';
import { hrPeople } from '../assets/service.ts';

export type ActionKind = 'warning1' | 'warning2' | 'dap';
export const ACTION_LABEL: Record<ActionKind, string> = { warning1: 'Warning 1', warning2: 'Warning 2', dap: 'Disciplinary Action Plan' };
export interface Action { id: number; employee_id: string; kind: ActionKind; note: string; issued_on: string; dap_to: string | null; outcome: string; closed_at: string | null; issued_by_name: string | null }
export interface Standing { monthLate: number; excused: number; monthViolations: number; yearViolations: number; since: number; warnAfter: number; last: Action | null; openDap: Action | null; due: ActionKind | 'management' | null; actions: Action[] }
const VIOLATION = "penalty IN ('late_violation', 'very_late')";

export function standing(app: App, employeeId: string, today = localDateString(new Date())): Standing {
  const r = rules(app); const year = today.slice(0, 4); const p = policy(app); const from = p.startsOn > `${year}-01-01` ? p.startsOn : `${year}-01-01`; const month = today.slice(0, 7);
  const n = (sql: string, params: string[]): number => app.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM attendance WHERE employee_id = ? AND ${sql}`, [employeeId, ...params])?.n || 0;
  const actions = app.db.all<Action>('SELECT a.id, a.employee_id, a.kind, a.note, a.issued_on, a.dap_to, a.outcome, a.closed_at, e.full_name AS issued_by_name FROM attendance_actions a LEFT JOIN employees e ON e.id = a.issued_by WHERE a.employee_id = ? AND a.issued_on >= ? ORDER BY a.issued_on, a.id', [employeeId, from]);
  const last = actions[actions.length - 1] || null; const openDap = last && last.kind === 'dap' && !last.closed_at ? last : null;
  const monthLate = n('minutes_late > 0 AND date LIKE ? AND date >= ?', [`${month}-%`, p.startsOn]); const since = n(`${VIOLATION} AND date >= ? AND date > ?`, [from, last ? last.issued_on : '0000-00-00']);
  const due = openDap || since < r.warnAfter ? null : !last ? 'warning1' : last.kind === 'warning1' ? 'warning2' : last.kind === 'warning2' ? 'dap' : 'management';
  return { monthLate, excused: Math.min(monthLate, r.lateAllowedPerMonth), monthViolations: n(`${VIOLATION} AND date LIKE ? AND date >= ?`, [`${month}-%`, p.startsOn]), yearViolations: n(`${VIOLATION} AND date >= ?`, [from]), since, warnAfter: r.warnAfter, last, openDap, due, actions };
}

/** HR and the executives see everyone. A manager sees the people who report to them and the team they head. Everyone sees their own line. */
export const canRecord = (app: App, me: Employee): boolean => canManageLeave(app, me) || isExecutive(me);
export function visiblePeople(app: App, me: Employee): (Employee & { dept: string })[] {
  const all = app.db.all<Employee & { dept: string; hod_id: string | null }>("SELECT e.*, d.name AS dept, d.hod_id FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive' ORDER BY d.name, e.full_name");
  return canRecord(app, me) ? all : all.filter((e) => e.id === me.id || e.reporting_manager_id === me.id || e.hod_id === me.id);
}
export const managesPeople = (app: App, me: Employee): boolean => canRecord(app, me) || visiblePeople(app, me).some((e) => e.id !== me.id);
export interface BoardRow { e: Employee & { dept: string }; s: Standing }
export function board(app: App, me: Employee, today = localDateString(new Date())): BoardRow[] {
  const rank = (s: Standing): number => (s.due ? 0 : s.openDap ? 1 : s.since ? 2 : 3);
  return visiblePeople(app, me).map((e) => ({ e, s: standing(app, e.id, today) })).filter((r) => r.s.monthLate || r.s.yearViolations || r.s.actions.length).sort((a, b) => rank(a.s) - rank(b.s) || b.s.since - a.s.since);
}
const tell = (app: App, ids: (string | null | undefined)[], title: string, body: string, kind: 'info' | 'warn' = 'warn', skip = ''): void => { for (const id of new Set(ids.filter((x): x is string => !!x && x !== skip))) app.notify.send({ employeeId: id, title, body, link: '/attendance/late', kind, email: false }); };
const watchers = (app: App, e: Employee): string[] => { const c = getSetting(app.db, 'company'); return [...hrPeople(app), e.reporting_manager_id || '', c.cooId, c.ceoId].filter((x) => x && x !== e.id); };

/** Record the next step for a person. The steps go in order: Warning 1, Warning 2, then the two-week plan. */
export function issue(app: App, actor: Employee, employeeId: string, kind: string, note: string, today = localDateString(new Date())): Action {
  if (!canRecord(app, actor)) throw new HttpError(403, 'Warnings are recorded by HR, the COO or the CEO.'); const e = getEmployee(app.db, employeeId); if (!e) throw new HttpError(404, 'That person is not on record.');
  const s = standing(app, employeeId, today); if (s.openDap) throw new HttpError(409, `${e.full_name} is on a Disciplinary Action Plan until ${s.openDap.dap_to}. Record its outcome first.`);
  const next: ActionKind = !s.last ? 'warning1' : s.last.kind === 'warning1' ? 'warning2' : 'dap';
  if (kind !== next) throw new HttpError(409, `The next step for ${e.full_name} is ${ACTION_LABEL[next]}.`);
  if (note.trim().length < 10) throw new HttpError(400, 'Write what was said to the person, in a line or two. It stays on their record.');
  const dapTo = kind === 'dap' ? localDateString(addDays(new Date(`${today}T06:30:00Z`), 14)) : null;
  const res = app.db.run('INSERT INTO attendance_actions (employee_id, kind, note, issued_by, issued_on, dap_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [employeeId, kind, note.trim().slice(0, 1000), actor.id, today, dapTo, new Date().toISOString()]);
  audit(app.db, { entity: 'attendance_action', entityId: String(res.lastInsertRowid), action: kind, actorId: actor.id, after: { employee: employeeId } });
  app.notify.send({ employeeId, title: `${ACTION_LABEL[next]} for late coming`, body: kind === 'dap' ? `A two-week plan runs until ${dapTo}. Speak to HR about what is expected.` : 'HR has recorded a written warning. Speak to HR or your manager if anything is unclear.', link: '/attendance', kind: 'warn', email: false });
  tell(app, watchers(app, e), `${ACTION_LABEL[next]} recorded: ${e.full_name}`, `By ${actor.full_name}.${dapTo ? ` The plan runs until ${dapTo}.` : ''}`, 'info', actor.id);
  return standing(app, employeeId, today).last!;
}
export function closeDap(app: App, actor: Employee, id: number, outcome: string, note: string): void {
  if (!canRecord(app, actor)) throw new HttpError(403, 'The outcome is recorded by HR, the COO or the CEO.'); const a = app.db.get<{ id: number; employee_id: string; kind: string; closed_at: string | null }>('SELECT id, employee_id, kind, closed_at FROM attendance_actions WHERE id = ?', [id]);
  if (!a || a.kind !== 'dap' || a.closed_at) throw new HttpError(404, 'No open plan with that number.'); if (outcome !== 'improved' && outcome !== 'not_improved') throw new HttpError(400, 'Choose improved or not improved.');
  if (outcome === 'not_improved' && note.trim().length < 10) throw new HttpError(400, 'Write what happened during the plan. Any further step is for Management, after due process.');
  app.db.run('UPDATE attendance_actions SET outcome = ?, note = note || ?, closed_by = ?, closed_at = ? WHERE id = ?', [outcome, note.trim() ? `\nOutcome: ${note.trim().slice(0, 600)}` : '', actor.id, new Date().toISOString(), id]);
  audit(app.db, { entity: 'attendance_action', entityId: String(id), action: `dap_${outcome}`, actorId: actor.id }); const e = getEmployee(app.db, a.employee_id);
  if (e) tell(app, watchers(app, e), `Plan closed: ${e.full_name}, ${outcome === 'improved' ? 'improved' : 'not improved'}`, outcome === 'improved' ? `Recorded by ${actor.full_name}.` : `Recorded by ${actor.full_name}. Any further step is for Management, after due process.`, outcome === 'improved' ? 'info' : 'warn', actor.id);
}

const claim = (app: App, key: string): boolean => app.db.run('INSERT OR IGNORE INTO job_marks (key, at) VALUES (?, ?)', [key, new Date().toISOString()]).changes > 0;
/**
 * Once a day: tell HR, the manager, the COO and the CEO when a warning or plan is due, tell HR when a plan's two weeks are up,
 * and tell HR and the manager when someone has been absent three working days running with no leave and no word.
 */
export function watch(app: App, now = new Date()): { due: number; plans: number; absent: number } {
  const today = localDateString(now); const p = policy(app); const out = { due: 0, plans: 0, absent: 0 }; if (today < p.startsOn) return out;
  const people = app.db.all<Employee>("SELECT * FROM employees WHERE status = 'active' AND functional_role <> 'executive'");
  const yesterday = localDateString(addDays(new Date(`${today}T06:30:00Z`), -1)); const back = localDateString(addDays(new Date(`${today}T06:30:00Z`), -12));
  const punched = new Set(app.db.all<{ date: string }>('SELECT DISTINCT date FROM attendance WHERE check_in IS NOT NULL AND date >= ?', [back]).map((r) => r.date));
  for (const e of people) {
    const s = standing(app, e.id, today);
    if (s.due && claim(app, `late-due:${e.id}:${s.due}:${s.last?.id || 0}`)) { out.due++; tell(app, watchers(app, e), `Late coming: ${s.due === 'management' ? 'a decision is' : `${ACTION_LABEL[s.due]} is`} due for ${e.full_name}`, `${s.since} ${s.since === 1 ? 'violation' : 'violations'} since ${s.last ? `${ACTION_LABEL[s.last.kind]} on ${s.last.issued_on}` : 'the start of the year'}.${s.due === 'management' ? ' The plan is over; any further step is for Management, after due process.' : ''}`); }
    if (s.openDap && s.openDap.dap_to && s.openDap.dap_to < today && claim(app, `dap-end:${s.openDap.id}`)) { out.plans++; tell(app, hrPeople(app), `The two-week plan for ${e.full_name} has ended`, 'Record whether attendance improved.'); }
    // three working days in a row with no punch and no leave, counted only on days when the office was punching at all
    const days = workingDates(app, e, back, yesterday).filter((d) => d >= p.startsOn && (!e.join_date || d >= e.join_date)).slice(-3);
    if (days.length === 3 && days.every((d) => punched.has(d))) {
      const mine = new Set(app.db.all<{ date: string }>('SELECT date FROM attendance WHERE employee_id = ? AND check_in IS NOT NULL AND date >= ?', [e.id, days[0]]).map((r) => r.date)); const c = cover(app, e, days[0], days[2]);
      if (days.every((d) => !mine.has(d) && !c.has(d)) && claim(app, `absent3:${e.id}:${days[2]}`)) { out.absent++; tell(app, [...hrPeople(app), e.reporting_manager_id], `${e.full_name} has been absent three working days`, `No attendance and no leave on ${days.join(', ')}. Contact them today; the policy treats continued absence without word as unauthorised.`); }
    }
  }
  return out;
}
/** How many people have a step due, for the Waiting on me list. */
export const dueCount = (app: App, today = localDateString(new Date())): number => (today < policy(app).startsOn ? 0 : app.db.all<{ id: string }>("SELECT id FROM employees WHERE status = 'active' AND functional_role <> 'executive'").filter((e) => standing(app, e.id, today).due).length);
