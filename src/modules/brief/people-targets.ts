// Monthly targets for one person (a salesperson's collections, a caller's calls and leads passed on).
// A person with no target set has none: nothing is assumed. A target carries on from the last month it was set, like team targets.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { localDateString, addDays, weekStart } from '../../lib/time.ts';
import type { Employee } from '../people/model.ts';
import { canSetTargets, isCompanyLevel, addMonths, measures, targetFor, workingDays, type Unit } from './service.ts';

const TZ = "'+330 minutes'"; const ld = (c: string): string => `date(${c}, ${TZ})`;
export interface PersonMeasure { key: string; dept: string; name: string; unit: Unit; help: string; actual(app: App, employeeId: string, from: string, to: string): number }
const v = (app: App, sql: string, p: (string | number)[]): number => app.db.get<{ v: number | null }>(sql, p)?.v || 0;
export const PERSON_MEASURES: PersonMeasure[] = [
  // Sales people are measured on money collected only (the COO's decision, 1 Dec 2026): no target for sales won.
  { key: 'collections', dept: 'SAL', name: 'Collections', unit: 'inr', help: 'Money this person recorded as received in the Sales daily review.',
    actual: (a, e, f, t) => v(a, "SELECT COALESCE(SUM(COALESCE(amount_actual, self_amount, 0)), 0) AS v FROM dsr_items WHERE kind = 'collection' AND employee_id = ? AND day BETWEEN ? AND ?", [e, f, t]) },
  { key: 'presales_calls', dept: 'PRE', name: 'Calls made', unit: 'count', help: 'Calls this person recorded on leads.',
    actual: (a, e, f, t) => v(a, `SELECT COUNT(*) AS v FROM lead_events WHERE kind = 'call' AND actor_id = ? AND ${ld('at')} BETWEEN ? AND ?`, [e, f, t]) },
  { key: 'leads_to_sales', dept: 'PRE', name: 'Leads passed to field sales', unit: 'count', help: 'Leads this person owned that were passed to field sales.',
    actual: (a, e, f, t) => v(a, `SELECT COUNT(*) AS v FROM leads WHERE handed_at IS NOT NULL AND owner_id = ? AND ${ld('handed_at')} BETWEEN ? AND ?`, [e, f, t]) }
];
const isMonth = (s: string): boolean => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const monthEnd = (m: string): string => `${m}-31`;

export interface PersonTarget { value: number; source: 'set' | 'carried'; from: string; setBy: string | null }
/** The person's target for the month, or null when none was ever set (or it was removed with a zero). */
export function personTarget(app: App, key: string, employeeId: string, month: string): PersonTarget | null {
  const r = app.db.get<{ value: number; month: string; by: string | null }>('SELECT t.value, t.month, e.full_name AS by FROM person_targets t LEFT JOIN employees e ON e.id = t.set_by WHERE t.measure = ? AND t.employee_id = ? AND t.month <= ? ORDER BY t.month DESC LIMIT 1', [key, employeeId, month]);
  return r && r.value > 0 ? { value: r.value, source: r.month === month ? 'set' : 'carried', from: r.month, setBy: r.by } : null;
}
export interface PersonCell { key: string; name: string; unit: Unit; target: PersonTarget | null; actual: number; pct: number | null }
export interface PersonRow { id: string; name: string; designation: string; cells: PersonCell[] }
export interface PersonTeam { code: string; deptId: string; team: string; editable: boolean; measures: PersonMeasure[]; rows: PersonRow[]; totals: { key: string; people: number; team: number | null; set: number }[] }

function cellsFor(app: App, employeeId: string, ms: PersonMeasure[], month: string): PersonCell[] {
  const today = localDateString(new Date()); const to = monthEnd(month) < today ? monthEnd(month) : today; const future = `${month}-01` > today;
  return ms.map((m) => { const target = personTarget(app, m.key, employeeId, month); const actual = future ? 0 : m.actual(app, employeeId, `${month}-01`, to); return { key: m.key, name: m.name, unit: m.unit, target, actual, pct: target ? Math.round((actual / target.value) * 100) : null }; });
}
/** The teams whose people have targets, for someone who may set them. */
export function personTeams(app: App, viewer: Employee, month: string): PersonTeam[] {
  const out: PersonTeam[] = []; const team = measures(app);
  for (const code of [...new Set(PERSON_MEASURES.map((m) => m.dept))]) {
    const d = app.db.get<{ id: string; name: string }>('SELECT id, name FROM departments WHERE code = ?', [code]); if (!d || !canSetTargets(app, viewer, d.id)) continue;
    const ms = PERSON_MEASURES.filter((m) => m.dept === code);
    const people = app.db.all<{ id: string; full_name: string; designation: string }>("SELECT id, full_name, designation FROM employees WHERE department_id = ? AND status = 'active' ORDER BY full_name", [d.id]);
    const rows = people.map((p) => ({ id: p.id, name: p.full_name, designation: p.designation, cells: cellsFor(app, p.id, ms, month) }));
    const totals = ms.map((m) => { const tm = team.find((x) => x.key === m.key); const withT = rows.map((r) => r.cells.find((c) => c.key === m.key)!.target).filter((t): t is PersonTarget => !!t); return { key: m.key, people: withT.reduce((n, t) => n + t.value, 0), team: tm ? targetFor(app, tm, month).value : null, set: withT.length }; });
    out.push({ code, deptId: d.id, team: d.name, editable: true, measures: ms, rows, totals });
  }
  return out;
}
/** One person's own targets for the month: only the measures that have a target. */
export function myTargets(app: App, u: Employee, month = localDateString(new Date()).slice(0, 7)): PersonCell[] {
  const code = app.db.get<{ code: string }>('SELECT code FROM departments WHERE id = ?', [u.department_id])?.code; const ms = PERSON_MEASURES.filter((m) => m.dept === code); if (!ms.length) return [];
  return cellsFor(app, u.id, ms, month).filter((c) => c.target);
}
/** Save the targets typed for people. Field names are p:<measure>:<employee>. Empty leaves it as it is; 0 removes the target from this month on. */
export function savePersonTargets(app: App, actor: Employee, month: string, values: Record<string, unknown>): number {
  if (!isMonth(month)) throw new HttpError(400, 'Choose a month.');
  const cur = localDateString(new Date()).slice(0, 7);
  if (month < cur && !isCompanyLevel(actor)) throw new HttpError(403, 'Targets for a past month can be changed only by an administrator or an executive.');
  if (month > addMonths(cur, 12)) throw new HttpError(400, 'Set targets at most a year ahead.');
  let n = 0; const at = new Date().toISOString();
  for (const [k, raw] of Object.entries(values)) {
    const m = /^p:([a-z_]+):(.+)$/.exec(k); if (!m || raw === '' || raw === null || raw === undefined) continue;
    const pm = PERSON_MEASURES.find((x) => x.key === m[1]); if (!pm) continue;
    const e = app.db.get<{ id: string; full_name: string; department_id: string; code: string }>("SELECT e.id, e.full_name, e.department_id, d.code FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.id = ? AND e.status = 'active'", [m[2]]);
    if (!e || e.code !== pm.dept) throw new HttpError(400, `${pm.name} is not a target for that person's team.`);
    const val = Number(raw); if (!Number.isFinite(val) || val < 0 || val > 1e11) throw new HttpError(400, `${e.full_name}, ${pm.name}: enter a number, or 0 to remove the target.`);
    if (!canSetTargets(app, actor, e.department_id)) throw new HttpError(403, `You cannot set targets for ${e.full_name}.`);
    const before = personTarget(app, pm.key, e.id, month); if ((before?.value || 0) === val && (val === 0 || before?.source === 'set')) continue;
    if (val === 0 && !before) continue;
    app.db.run('INSERT INTO person_targets (measure, employee_id, month, value, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(measure, employee_id, month) DO UPDATE SET value = excluded.value, set_by = excluded.set_by, set_at = excluded.set_at', [pm.key, e.id, month, val, actor.id, at]);
    audit(app.db, { entity: 'person_target', entityId: `${pm.key}:${e.id}:${month}`, action: val ? 'set' : 'removed', before: { value: before?.value ?? null }, after: { value: val }, actorId: actor.id });
    if (val && e.id !== actor.id && month >= cur) app.notify.send({ employeeId: e.id, title: `Your ${pm.name.toLowerCase()} target for ${month}`, body: `${pm.unit === 'inr' ? '₹' + Math.round(val).toLocaleString('en-IN') : val}, set by ${actor.full_name}.`, link: '/my-day', kind: 'info', email: false });
    n++;
  }
  return n;
}

// ---------- target against achieved for today, this week, this month and the last three months ----------
export interface PeriodCell { target: number | null; actual: number }
export interface PeriodRow { id: string; name: string; cells: PeriodCell[] }
export const PERIODS = ['Today', 'This week', 'This month', 'Last 3 months'];
/**
 * One line per person in the measure's team. The monthly target is spread evenly over the month's working days, so
 * today's target is one working day's share and the week's target is the share for the working days of this week (Monday to Sunday).
 * Three months is this month and the two before it. A month with no target adds nothing, and a person with no target shows none.
 */
export function periodBoard(app: App, key: string, now = new Date()): PeriodRow[] {
  const pm = PERSON_MEASURES.find((m) => m.key === key); if (!pm) return [];
  const today = localDateString(now); const month = today.slice(0, 7); const months = [addMonths(month, -2), addMonths(month, -1), month];
  const monday = localDateString(weekStart(now)); const week: string[] = []; for (let i = 0; i < 7; i++) week.push(localDateString(addDays(weekStart(now), i)));
  const wd = new Map<string, number>(); const daysIn = (m: string): number => { if (!wd.has(m)) wd.set(m, workingDays(app, `${m}-01`, monthEnd(m))); return wd.get(m)!; };
  const isWorking = (d: string): boolean => workingDays(app, d, d) > 0; const weekWorking = week.filter(isWorking); const todayWorking = isWorking(today);
  const people = app.db.all<{ id: string; full_name: string }>("SELECT e.id, e.full_name FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = ? AND e.status = 'active' ORDER BY e.full_name", [pm.dept]);
  return people.map((p) => {
    const t = new Map<string, number | null>(); const of = (m: string): number | null => { if (!t.has(m)) t.set(m, personTarget(app, key, p.id, m)?.value ?? null); return t.get(m)!; };
    const perDay = (d: string): number | null => { const m = d.slice(0, 7); const v = of(m); return v == null ? null : daysIn(m) ? v / daysIn(m) : 0; };
    const add = (xs: (number | null)[]): number | null => (xs.every((x) => x == null) ? null : Math.round(xs.reduce<number>((n, x) => n + (x || 0), 0)));
    const dayT = of(month) == null ? null : todayWorking ? Math.round(perDay(today) || 0) : 0;
    return { id: p.id, name: p.full_name, cells: [
      { target: dayT, actual: pm.actual(app, p.id, today, today) },
      { target: add(weekWorking.map(perDay)), actual: pm.actual(app, p.id, monday, week[6] < today ? week[6] : today) },
      { target: of(month), actual: pm.actual(app, p.id, `${month}-01`, today) },
      { target: add(months.map(of)), actual: pm.actual(app, p.id, `${months[0]}-01`, today) }] };
  });
}
