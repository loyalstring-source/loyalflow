// Morning summary for leadership, and a gentle reminder for people who are checked in but have not started any work.
// Each reminder goes once a day. The mark is kept in the database, so a server restart does not send it twice.
import type { App } from '../../app.ts';
import { getSetting, shiftByCode, holidaySet } from '../../lib/settings.ts';
import { isWorkingDay, localDateString, addDays } from '../../lib/time.ts';
import { listEmployees, type Employee } from '../people/model.ts';

/** True the first time it is called for a key; false after that. */
export function claim(app: App, key: string): boolean {
  return app.db.run('INSERT OR IGNORE INTO job_marks (key, at) VALUES (?, ?)', [key, new Date().toISOString()]).changes > 0;
}
const workingToday = (app: App, e: Employee, now: Date, holidays: Set<string>): boolean => isWorkingDay(now, shiftByCode(app.db, e.shift_code), holidays);
const dayStartIso = (day: string): string => new Date(`${day}T00:00:00+05:30`).toISOString();
const names = (list: string[], max = 5): string => (list.length <= max ? list.join(', ') : `${list.slice(0, max).join(', ')} and ${list.length - max} more`);

export interface Morning { day: string; expected: number; checkedIn: number; onLeave: string[]; notIn: string[]; yesterdayNotDone: number; yesterdayBlocked: number; approvals: number; overdueTickets: number; text: string }

/** The facts of the morning for a set of people (the whole company, or one department). */
export function morningFacts(app: App, now: Date, people: Employee[], approverId: string): Morning {
  const day = localDateString(now); const holidays = holidaySet(app.db);
  const expected = people.filter((e) => workingToday(app, e, now, holidays));
  const ids = new Set(expected.map((e) => e.id));
  const inToday = new Set(app.db.all<{ employee_id: string }>('SELECT employee_id FROM attendance WHERE date = ? AND check_in IS NOT NULL', [day]).map((r) => r.employee_id));
  const leaveToday = new Set(app.db.all<{ employee_id: string }>("SELECT employee_id FROM leave_requests WHERE status = 'approved' AND from_date <= ? AND to_date >= ?", [day, day]).map((r) => r.employee_id));
  const onLeave = expected.filter((e) => leaveToday.has(e.id)).map((e) => e.full_name);
  const notIn = expected.filter((e) => !inToday.has(e.id) && !leaveToday.has(e.id)).map((e) => e.full_name);
  // The last day anything was planned before today, which is the last working day for most teams.
  const last = app.db.get<{ d: string | null }>('SELECT max(day) AS d FROM dsr_items WHERE day < ?', [day])?.d || localDateString(addDays(now, -1));
  let notDone = 0, blocked = 0;
  for (const r of app.db.all<{ employee_id: string; status: string; self_status: string }>('SELECT employee_id, status, self_status FROM dsr_items WHERE day = ?', [last])) {
    if (!ids.has(r.employee_id)) continue; const st = r.status !== 'planned' ? r.status : r.self_status || 'planned';
    if (st === 'blocked') blocked++; else if (st === 'not_done' || st === 'planned') notDone++;
  }
  const approvals = app.db.get<{ n: number }>("SELECT count(*) AS n FROM tasks WHERE kind = 'approval' AND status = 'open' AND assignee_id = ?", [approverId])?.n || 0;
  const overdueTickets = app.db.all<{ assignee_id: string | null }>("SELECT assignee_id FROM tickets WHERE status IN ('new','assigned','in_progress','waiting_dev') AND resolve_due_at IS NOT NULL AND resolve_due_at < ?", [now.toISOString()]).filter((t) => !t.assignee_id || ids.has(t.assignee_id)).length;
  const lines = [`In: ${expected.filter((e) => inToday.has(e.id)).length} of ${expected.length}`];
  if (onLeave.length) lines.push(`On leave: ${names(onLeave)}`);
  if (notIn.length) lines.push(`Not checked in yet: ${names(notIn)}`);
  if (notDone || blocked) lines.push(`From the last working day: ${notDone} not finished${blocked ? `, ${blocked} blocked` : ''}`);
  if (overdueTickets) lines.push(`Tickets past their due time: ${overdueTickets}`);
  if (approvals) lines.push(`Waiting for your approval: ${approvals}`);
  return { day, expected: expected.length, checkedIn: expected.filter((e) => inToday.has(e.id)).length, onLeave, notIn, yesterdayNotDone: notDone, yesterdayBlocked: blocked, approvals, overdueTickets, text: lines.join('\n') };
}

/** 9:30 on a working day: executives get the company, each head of department gets their own team. */
export function morningSummary(app: App, now = new Date()): number {
  const day = localDateString(now); const all = listEmployees(app.db, { status: 'active' }); const holidays = holidaySet(app.db);
  const company = getSetting(app.db, 'company'); let sent = 0;
  const exec = new Set<string>([company.ceoId, company.cooId]);
  for (const e of all) if (e.functional_role === 'executive') exec.add(e.id);
  for (const e of all) {
    const isExec = exec.has(e.id); if (!isExec && e.functional_role !== 'hod') continue;
    if (!workingToday(app, e, now, holidays) || !claim(app, `morning:${day}:${e.id}`)) continue;
    const people = isExec ? all : all.filter((p) => p.department_id === e.department_id);
    const f = morningFacts(app, now, people, e.id);
    app.notify.send({ employeeId: e.id, title: `This morning: ${f.checkedIn} of ${f.expected} in${f.approvals ? `, ${f.approvals} to approve` : ''}`, body: f.text, link: isExec ? '/' : '/tasks/team', kind: 'info', email: false });
    sent++;
  }
  return sent;
}

/** People who checked in today and have not started a task, logged time or updated their day. Executives are left out. */
export function idlePeople(app: App, now = new Date()): Employee[] {
  const day = localDateString(now); const from = dayStartIso(day);
  const inToday = new Set(app.db.all<{ employee_id: string }>('SELECT employee_id FROM attendance WHERE date = ? AND check_in IS NOT NULL AND check_out IS NULL', [day]).map((r) => r.employee_id));
  const busy = new Set<string>();
  for (const r of app.db.all<{ employee_id: string }>('SELECT DISTINCT employee_id FROM work_sessions WHERE started_at >= ? OR ended_at IS NULL', [from])) busy.add(r.employee_id);
  for (const r of app.db.all<{ employee_id: string }>('SELECT DISTINCT employee_id FROM time_logs WHERE started_at >= ?', [from])) busy.add(r.employee_id);
  for (const r of app.db.all<{ employee_id: string }>('SELECT DISTINCT employee_id FROM dsr_items WHERE day = ? AND (self_at >= ? OR (slot_from IS NOT NULL AND slot_from != \'\'))', [day, from])) busy.add(r.employee_id);
  return listEmployees(app.db, { status: 'active' }).filter((e) => inToday.has(e.id) && !busy.has(e.id) && e.functional_role !== 'executive' && e.functional_role !== 'hod');
}

/** 11:00: a private reminder to the person. 11:45: if nothing has started, one message to their lead naming who. */
export function idleNudges(app: App, now = new Date(), step: 'self' | 'lead' = 'self'): number {
  const day = localDateString(now); const idle = idlePeople(app, now); let sent = 0;
  if (step === 'self') {
    for (const e of idle) { if (!claim(app, `idle:${day}:${e.id}`)) continue; app.notify.send({ employeeId: e.id, title: 'You are checked in, but no task is started', body: 'Open My work and press Start on what you are doing, so your day is recorded.', link: '/tasks', kind: 'warn', email: false }); sent++; }
    return sent;
  }
  const byLead = new Map<string, string[]>();
  for (const e of idle) { if (!e.reporting_manager_id) continue; byLead.set(e.reporting_manager_id, [...(byLead.get(e.reporting_manager_id) || []), e.full_name]); }
  for (const [lead, list] of byLead) { if (!claim(app, `idle-lead:${day}:${lead}`)) continue; app.notify.send({ employeeId: lead, title: `${list.length} of your team ${list.length === 1 ? 'has' : 'have'} not started any task`, body: `${names(list, 8)}. They were reminded at 11:00.`, link: '/tasks/team', kind: 'warn', email: false }); sent++; }
  return sent;
}
