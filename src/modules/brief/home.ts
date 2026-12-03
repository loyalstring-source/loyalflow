import { getSetting } from '../../lib/settings.ts';
// Home for the people who run the company: what is happening today, team by team.
// Everything here is for one day and is worked out when the page opens. Where a team has entered nothing, the figure is left empty, never shown as zero.
import type { App } from '../../app.ts';
import { localDateString } from '../../lib/time.ts';
import { dsrStyles } from '../dsr/service.ts';
import { measures, targetFor, workingDays } from './service.ts';

const TZ = "'+330 minutes'"; const ld = (c: string): string => `date(${c}, ${TZ})`;
type Num = Record<string, number | null>;

export interface AttRow { id: string; code: string; name: string; heads: number; inn: number; out: number; leave: number; notIn: number }
export interface TaskRow { id: string; code: string; name: string; style: string; heads: number; planned: number; lines: number; done: number; partial: number; notDone: number; waiting: number; hours: number }
export interface CollLine { who: string; customer: string; title: string; expected: number | null; got: number | null }
export interface TeamCard { code: string; name: string; href: string; facts: { label: string; value: string; tone?: 'good' | 'warn' | 'crit' }[]; empty?: string }
export interface Home {
  day: string; working: boolean;
  att: { rows: AttRow[]; heads: number; inn: number; out: number; leave: number; notIn: number; missing: { id: string; name: string; team: string }[]; onLeave: { id: string; name: string; team: string }[] };
  tasks: { rows: TaskRow[]; lines: number; done: number; idle: number };
  coll: { any: boolean; expected: number; got: number; month: number; target: number | null; lines: CollLine[] };
  cards: TeamCard[];
}

export function buildHome(app: App, now = new Date()): Home {
  const db = app.db; const day = localDateString(now); const month = day.slice(0, 7); const first = `${month}-01`;
  const one = (sql: string, p: (string | number)[] = []): Num => db.get<Num>(sql, p) || {};
  const n = (v: number | null | undefined): number => v || 0;
  const inr = (v: number): string => `₹${Math.round(v).toLocaleString('en-IN')}`;

  // ----- attendance -----
  // The CEO does not check in, so he is left out of the count and of the not-in list.
  const ceo = getSetting(db, 'company').ceoId || '';
  const LEAVE = "EXISTS (SELECT 1 FROM leave_requests l WHERE l.employee_id = e.id AND l.status = 'approved' AND l.from_date <= ? AND l.to_date >= ?)";
  const rows = db.all<AttRow>(`SELECT d.id, d.code, d.name, COUNT(e.id) AS heads, SUM(CASE WHEN a.check_in IS NOT NULL THEN 1 ELSE 0 END) AS inn, SUM(CASE WHEN a.check_out IS NOT NULL THEN 1 ELSE 0 END) AS out,
    SUM(CASE WHEN a.check_in IS NULL AND ${LEAVE} THEN 1 ELSE 0 END) AS leave, 0 AS notIn
    FROM employees e JOIN departments d ON d.id = e.department_id LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = ? WHERE e.status = 'active' AND e.id <> ? AND e.functional_role <> 'executive' GROUP BY d.id ORDER BY d.name`, [day, day, day, ceo]);
  for (const r of rows) r.notIn = Math.max(0, r.heads - r.inn - r.leave);
  const people = db.all<{ id: string; name: string; team: string; lv: number }>(`SELECT e.id, e.full_name AS name, d.name AS team, CASE WHEN ${LEAVE} THEN 1 ELSE 0 END AS lv FROM employees e JOIN departments d ON d.id = e.department_id
    LEFT JOIN attendance a ON a.employee_id = e.id AND a.date = ? WHERE e.status = 'active' AND e.id <> ? AND e.functional_role <> 'executive' AND a.check_in IS NULL ORDER BY d.name, e.full_name`, [day, day, day, ceo]);
  const sum = (k: 'heads' | 'inn' | 'out' | 'leave' | 'notIn'): number => rows.reduce((t, r) => t + r[k], 0);
  const att = { rows, heads: sum('heads'), inn: sum('inn'), out: sum('out'), leave: sum('leave'), notIn: sum('notIn'), missing: people.filter((p) => !p.lv), onLeave: people.filter((p) => p.lv) };

  // ----- today's tasks, from each team's daily review -----
  const styles = dsrStyles(app); const st = "(CASE WHEN status <> 'planned' THEN status ELSE self_status END)"; const tasks: TaskRow[] = [];
  for (const r of rows) {
    const style = styles[r.id]; if (!style || style === 'off') continue;
    const t = one(`SELECT COUNT(*) AS lines, COUNT(DISTINCT employee_id) AS planned, SUM(CASE WHEN ${st} = 'done' THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN ${st} = 'partial' THEN 1 ELSE 0 END) AS partial,
      SUM(CASE WHEN ${st} IN ('not_done', 'blocked') THEN 1 ELSE 0 END) AS bad, COALESCE(SUM(CASE WHEN slot_from <> '' THEN planned_hours ELSE 0 END), 0) AS hours FROM dsr_items WHERE department_id = ? AND day = ?`, [r.id, day]);
    const lines = n(t.lines); const done = n(t.done); const partial = n(t.partial); const bad = n(t.bad);
    tasks.push({ id: r.id, code: r.code, name: r.name, style, heads: r.heads, planned: n(t.planned), lines, done, partial, notDone: bad, waiting: Math.max(0, lines - done - partial - bad), hours: Math.round(n(t.hours) * 10) / 10 });
  }
  const plain = tasks.filter((t) => t.style !== 'hourly');

  // ----- collections -----
  const c = one("SELECT COUNT(*) AS k, COALESCE(SUM(amount_expected), 0) AS exp, COALESCE(SUM(COALESCE(amount_actual, self_amount, 0)), 0) AS got FROM dsr_items WHERE kind = 'collection' AND day = ?", [day]);
  const cm = measures(app).find((m) => m.key === 'collections');
  const lines = db.all<CollLine>(`SELECT e.full_name AS who, i.customer, i.title, i.amount_expected AS expected, COALESCE(i.amount_actual, i.self_amount) AS got FROM dsr_items i JOIN employees e ON e.id = i.employee_id
    WHERE i.kind = 'collection' AND i.day = ? ORDER BY COALESCE(i.amount_expected, 0) DESC LIMIT 8`, [day]);
  const coll = { any: n(c.k) > 0, expected: n(c.exp), got: n(c.got), month: cm ? n(cm.actual(app, first, day)) : 0, target: cm ? targetFor(app, cm, month).value : null, lines };

  // ----- one card for each team's main work -----
  const cards: TeamCard[] = []; const has = (code: string): AttRow | undefined => rows.find((r) => r.code === code); const nowIso = now.toISOString();
  if (has('SAL')) {
    const w = one(`SELECT COUNT(*) AS k, COALESCE(SUM(value * (1 - COALESCE(discount_pct, 0) / 100.0)), 0) AS v FROM deals WHERE stage = 'won' AND ${ld('won_at')} = ?`, [day]);
    const m = one(`SELECT COUNT(*) AS k, COALESCE(SUM(value * (1 - COALESCE(discount_pct, 0) / 100.0)), 0) AS v FROM deals WHERE stage = 'won' AND ${ld('won_at')} BETWEEN ? AND ?`, [first, day]);
    const open = one("SELECT COUNT(*) AS k, COALESCE(SUM(value), 0) AS v FROM deals WHERE stage NOT IN ('won', 'lost')"); const late = one("SELECT COUNT(*) AS k FROM deals WHERE stage NOT IN ('won', 'lost') AND next_step_due IS NOT NULL AND next_step_due < ?", [day]);
    cards.push({ code: 'SAL', name: has('SAL')!.name, href: '/pipeline', facts: [{ label: 'Won today', value: n(w.k) ? `${n(w.k)} · ${inr(n(w.v))}` : 'None yet', tone: n(w.k) ? 'good' : undefined }, { label: 'Won this month', value: `${n(m.k)} · ${inr(n(m.v))}` }, { label: 'Open deals', value: `${n(open.k)} · ${inr(n(open.v))}` }, { label: 'Next step overdue', value: String(n(late.k)), tone: n(late.k) ? 'warn' : undefined }] });
  }
  if (has('PRE')) {
    if (db.get('SELECT 1 AS x FROM leads LIMIT 1')) {
      const calls = one(`SELECT COUNT(*) AS k, COUNT(DISTINCT actor_id) AS p FROM lead_events WHERE kind = 'call' AND ${ld('at')} = ?`, [day]); const demo = one(`SELECT COUNT(*) AS k FROM lead_events WHERE kind = 'demo' AND outcome = 'given' AND ${ld('at')} = ?`, [day]);
      const handed = one(`SELECT COUNT(*) AS k FROM leads WHERE handed_at IS NOT NULL AND ${ld('handed_at')} = ?`, [day]); const due = one("SELECT COUNT(*) AS k FROM leads WHERE stage NOT IN ('handed', 'closed') AND next_follow_up IS NOT NULL AND substr(next_follow_up, 1, 10) <= ?", [day]);
      cards.push({ code: 'PRE', name: has('PRE')!.name, href: '/presales', facts: [{ label: 'Calls today', value: n(calls.k) ? `${n(calls.k)} by ${n(calls.p)} ${n(calls.p) === 1 ? 'person' : 'people'}` : 'None yet' }, { label: 'Demos given today', value: String(n(demo.k)) }, { label: 'Passed to field sales today', value: String(n(handed.k)), tone: n(handed.k) ? 'good' : undefined }, { label: 'Follow-ups due', value: String(n(due.k)), tone: n(due.k) ? 'warn' : undefined }] });
    } else cards.push({ code: 'PRE', name: has('PRE')!.name, href: '/presales', facts: [], empty: 'No leads are on the list yet.' });
  }
  if (has('SUP')) {
    const OPEN = "('new','assigned','in_progress','waiting_customer','waiting_dev')";
    const opened = one(`SELECT COUNT(*) AS k FROM tickets WHERE ${ld('created_at')} = ?`, [day]); const res = one(`SELECT COUNT(*) AS k FROM tickets WHERE resolved_at IS NOT NULL AND ${ld('resolved_at')} = ?`, [day]);
    const open = one(`SELECT COUNT(*) AS k FROM tickets WHERE status IN ${OPEN}`); const late = one(`SELECT COUNT(*) AS k FROM tickets WHERE status IN ${OPEN} AND resolve_due_at IS NOT NULL AND resolve_due_at < ?`, [nowIso]);
    cards.push({ code: 'SUP', name: has('SUP')!.name, href: '/desk', facts: [{ label: 'Opened today', value: String(n(opened.k)) }, { label: 'Resolved today', value: String(n(res.k)), tone: n(res.k) ? 'good' : undefined }, { label: 'Open now', value: String(n(open.k)) }, { label: 'Past the promised time', value: String(n(late.k)), tone: n(late.k) ? 'crit' : undefined }] });
  }
  if (has('PRD')) {
    const disp = one(`SELECT COUNT(*) AS k FROM work_orders WHERE kind = 'order' AND dispatched_at IS NOT NULL AND ${ld('dispatched_at')} = ?`, [day]); const open = one("SELECT COUNT(*) AS k FROM work_orders WHERE kind = 'order' AND dispatched_at IS NULL");
    const due = one("SELECT COUNT(*) AS k FROM work_orders WHERE kind = 'order' AND dispatched_at IS NULL AND promised_date = ?", [day]); const late = one("SELECT COUNT(*) AS k FROM work_orders WHERE kind = 'order' AND dispatched_at IS NULL AND promised_date IS NOT NULL AND promised_date < ?", [day]);
    cards.push({ code: 'PRD', name: has('PRD')!.name, href: '/production', facts: [{ label: 'Dispatched today', value: String(n(disp.k)), tone: n(disp.k) ? 'good' : undefined }, { label: 'Promised for today', value: String(n(due.k)) }, { label: 'Orders in hand', value: String(n(open.k)) }, { label: 'Past the promised date', value: String(n(late.k)), tone: n(late.k) ? 'crit' : undefined }] });
  }
  if (has('DEV')) {
    // The team's delivery only: no figures for one developer.
    const rel = one(`SELECT COUNT(*) AS k FROM dev_issues WHERE released_at IS NOT NULL AND ${ld('released_at')} = ?`, [day]); const prog = one("SELECT COUNT(*) AS k FROM dev_issues WHERE status NOT IN ('backlog', 'released')");
    const bugs = one("SELECT COUNT(*) AS k FROM dev_issues WHERE type = 'bug' AND status <> 'released'"); const blocked = one("SELECT COUNT(*) AS k FROM dev_issues WHERE blocked = 1 AND status <> 'released'");
    cards.push({ code: 'DEV', name: has('DEV')!.name, href: '/dev', facts: [{ label: 'Released today', value: String(n(rel.k)), tone: n(rel.k) ? 'good' : undefined }, { label: 'In progress', value: String(n(prog.k)) }, { label: 'Open bugs', value: String(n(bugs.k)) }, { label: 'Blocked', value: String(n(blocked.k)), tone: n(blocked.k) ? 'warn' : undefined }] });
  }
  {
    const pay = one("SELECT COUNT(*) AS k, COALESCE(SUM(amount), 0) AS v FROM expenses WHERE status = 'approved' AND kind NOT IN ('settlement', 'petty')"); const paid = one("SELECT COUNT(*) AS k, COALESCE(SUM(amount), 0) AS v FROM expenses WHERE status = 'paid' AND substr(paid_at, 1, 10) = ?", [day]);
    const wait = one("SELECT COUNT(*) AS k, COALESCE(SUM(amount), 0) AS v FROM expenses WHERE status = 'pending'"); const week = localDateString(new Date(now.getTime() + 7 * 86_400_000));
    const ren = one("SELECT COUNT(*) AS k, COALESCE(SUM(amount), 0) AS v, SUM(CASE WHEN next_due < ? THEN 1 ELSE 0 END) AS late FROM recurring_payments WHERE status = 'active' AND next_due <= ?", [day, week]);
    const unc = one("SELECT COUNT(*) AS k, COALESCE(SUM(amount - claimed_amount), 0) AS v FROM payments_received WHERE status IN ('unclaimed', 'part')");
    cards.push({ code: 'ACC', name: has('ACC')?.name || 'Accounts', href: '/money/accounts', facts: [{ label: 'Payments nobody has claimed', value: n(unc.k) ? `${n(unc.k)} · ${inr(n(unc.v))}` : 'None', tone: n(unc.k) ? 'warn' : undefined }, { label: 'Paid out today', value: n(paid.k) ? `${n(paid.k)} · ${inr(n(paid.v))}` : 'Nothing yet' }, { label: 'Approved, to be paid', value: n(pay.k) ? `${n(pay.k)} · ${inr(n(pay.v))}` : 'Nothing', tone: n(pay.k) ? 'warn' : undefined }, { label: 'Claims waiting for approval', value: n(wait.k) ? `${n(wait.k)} · ${inr(n(wait.v))}` : 'None' },
      { label: 'Renewals due in 7 days', value: n(ren.k) ? `${n(ren.k)} · ${inr(n(ren.v))}${n(ren.late) ? ` (${n(ren.late)} late)` : ''}` : 'None', tone: n(ren.late) ? 'crit' : n(ren.k) ? 'warn' : undefined }] });
  }
  {
    const seen = one('SELECT COUNT(DISTINCT employee_id) AS k FROM location_pings WHERE day = ?', [day]); const trips = one("SELECT COUNT(*) AS k FROM trips WHERE status <> 'cancelled' AND from_date <= ? AND to_date >= ?", [day, day]);
    const visits = one(`SELECT COUNT(*) AS k FROM lead_events WHERE kind = 'visit' AND ${ld('at')} = ?`, [day]);
    cards.push({ code: 'FLD', name: 'Field team', href: '/track', facts: [{ label: 'People seen on the map today', value: String(n(seen.k)) }, { label: 'On a planned trip today', value: String(n(trips.k)) }, { label: 'Visits saved today', value: String(n(visits.k)) }] });
  }
  return { day, working: workingDays(app, day, day) > 0, att, tasks: { rows: tasks, lines: plain.reduce((t, r) => t + r.lines, 0), done: plain.reduce((t, r) => t + r.done, 0), idle: tasks.reduce((t, r) => t + Math.max(0, r.heads - r.planned), 0) }, coll, cards };
}
