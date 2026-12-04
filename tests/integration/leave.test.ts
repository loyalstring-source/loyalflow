// Leave and attendance under the Attendance and Leave Policy HR-AL-001, in force from 1 January 2027.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, emp, HR, COO, CEO, SUPPORT_LEAD, SUPPORT_IC, BDM } from '../helpers.ts';
import * as lv from '../../src/modules/hr/leave.ts';
import { requestLeave, decideTask, getTask } from '../../src/modules/tasks/service.ts';
import { monthSheet } from '../../src/modules/hr/attendance.ts';
import { recomputeMonth } from '../../src/modules/hr/attendance-rules.ts';
import { monthAttendance } from '../../src/modules/hr/payroll.ts';
import { getSetting, setSetting } from '../../src/lib/settings.ts';
import { fromLocal } from '../../src/lib/time.ts';
import type { Employee } from '../../src/modules/people/model.ts';

let s: TestServer;
before(async () => { s = await startServer(); s.app.db.run('DELETE FROM leave_requests'); s.app.db.run("UPDATE employees SET join_date = '2024-04-01', probation_until = NULL WHERE functional_role <> 'executive'"); setSetting(s.app.db, 'payroll', { ...getSetting(s.app.db, 'payroll'), treatMissingAsPresent: false }, null); });
after(async () => { await s.close(); });
const who = (email: string): Employee => emp(s.app, email);
const bal = (e: Employee, on: string, t: 'EL' | 'SLCL'): number => lv.balances(s.app, e, on).find((b) => b.type === t)!.left;
/** Approve a leave all the way: the manager's step, then HR's. */
const approve = (leaveId: string): void => { const coo = who(COO); for (let i = 0; i < 2; i++) { const l = s.app.db.get<{ status: string; task_id: string; hr_task_id: string | null }>('SELECT status, task_id, hr_task_id FROM leave_requests WHERE id = ?', [leaveId])!; if (l.status === 'approved') return; decideTask(s.app, coo, l.status === 'manager_approved' ? l.hr_task_id! : l.task_id, 'approved', 'ok'); } };
const punch = (e: Employee, date: string, inAt: string, outAt = ''): void => { const [y, m, d] = date.split('-').map(Number); const at = (t: string): string => { const [h, mi] = t.split(':').map(Number); return fromLocal(y, m, d, h, mi).toISOString(); };
  s.app.db.run("INSERT INTO attendance (employee_id, date, check_in, check_out, source, status) VALUES (?, ?, ?, ?, 'self', 'present')", [e.id, date, at(inAt), outAt ? at(outAt) : null]); };

describe('what a person has', () => {
  test('earned leave is credited 1.5 a month to confirmed staff, sick or casual leave is 7 for the year', () => {
    const e = who(SUPPORT_IC);
    assert.equal(lv.elCredits(s.app, e, 2027).length, 12); assert.equal(bal(e, '2027-01-15', 'EL'), 0, 'credited at the month end, so nothing in January');
    assert.equal(bal(e, '2027-01-31', 'EL'), 1.5); assert.equal(bal(e, '2027-03-10', 'EL'), 3); assert.equal(bal(e, '2027-12-31', 'EL'), 18); assert.equal(bal(e, '2027-01-01', 'SLCL'), 7);
  });
  test('nothing during a six-month probation; afterwards earned leave by the month and sick or casual leave in proportion', () => {
    const e = who(BDM); s.app.db.run("UPDATE employees SET join_date = '2026-11-10' WHERE id = ?", [e.id]); const p = who(BDM);
    assert.equal(lv.probationEnds(s.app, p), '2027-05-09'); assert.ok(lv.onProbation(s.app, p, '2027-05-09')); assert.ok(!lv.onProbation(s.app, p, '2027-05-10'));
    assert.equal(bal(p, '2027-04-30', 'EL'), 0); assert.equal(bal(p, '2027-04-30', 'SLCL'), 0); assert.equal(lv.elCredits(s.app, p, 2027)[0].date, '2027-06-30'); assert.equal(bal(p, '2027-12-31', 'EL'), 10.5); assert.equal(bal(p, '2027-06-01', 'SLCL'), 4);
    assert.throws(() => lv.prepare(s.app, p, { type: 'SLCL', from: '2027-02-10', to: '2027-02-10', today: '2027-02-01' }), /on probation until 9 May 2027/);
    assert.equal(lv.prepare(s.app, p, { type: 'LWP', from: '2027-02-10', to: '2027-02-10', today: '2027-02-01' })!.days, 1);
    s.app.db.run("UPDATE employees SET probation_until = '2027-01-31' WHERE id = ?", [e.id]); assert.equal(lv.probationEnds(s.app, who(BDM)), '2027-01-31', 'the date on the record wins'); assert.equal(bal(who(BDM), '2027-02-28', 'EL'), 1.5);
    s.app.db.run("UPDATE employees SET join_date = '2024-04-01', probation_until = NULL WHERE id = ?", [e.id]);
  });
});

describe('asking for leave', () => {
  test('only working days are counted: a week off and a holiday inside the leave are free', () => {
    const e = who(SUPPORT_IC);
    assert.equal(lv.prepare(s.app, e, { type: 'SLCL', from: '2027-01-25', to: '2027-01-27', today: '2027-01-20' })!.days, 2, '26 January is a holiday');
    assert.equal(lv.prepare(s.app, e, { type: 'SLCL', from: '2027-02-06', to: '2027-02-08', today: '2027-02-01' })!.days, 2, 'Sunday is a week off');
    assert.throws(() => lv.prepare(s.app, e, { type: 'SLCL', from: '2027-02-07', to: '2027-02-07', today: '2027-02-01' }), /not working days/);
    assert.throws(() => lv.prepare(s.app, e, { type: 'EL', from: '2026-12-30', to: '2027-01-02', today: '2026-12-20' }), /rules change on 1 Jan 2027/);
    assert.equal(lv.prepare(s.app, e, { type: 'CL', from: '2026-12-10', to: '2026-12-11', today: '2026-12-04' }), null, 'before the policy the old way applies');
    assert.throws(() => lv.prepare(s.app, e, { type: 'CL', from: '2027-01-11', to: '2027-01-11', today: '2026-12-04' }), /choose earned leave/);
  });
  test('the balance is enforced: beyond it the rest is without pay, only when the person agrees', () => {
    const e = who(SUPPORT_IC);
    assert.throws(() => lv.prepare(s.app, e, { type: 'SLCL', from: '2027-02-01', to: '2027-02-09', today: '2027-01-28' }), /have 7 days of sick or casual leave.*needs 8 days. 1 day would be without pay/);
    const p = lv.prepare(s.app, e, { type: 'SLCL', from: '2027-02-01', to: '2027-02-09', today: '2027-01-28', lwpOk: true })!; assert.equal(p.days, 8); assert.equal(p.lwpDays, 1); assert.deepEqual(p.flags, ['long_run', 'medical']);
    const none = lv.prepare(s.app, e, { type: 'EL', from: '2027-01-12', to: '2027-01-12', today: '2027-01-02', lwpOk: true })!; assert.equal(none.type, 'LWP', 'no earned leave in January, so it goes without pay'); assert.equal(none.lwpDays, 0);
    assert.throws(() => lv.prepare(s.app, e, { type: 'EL', from: '2027-01-12', to: '2027-01-12', today: '2027-01-02' }), /no earned leave/);
  });
  test('exceptions are marked: short notice and too many days in a row', () => {
    const e = who(SUPPORT_IC);
    assert.deepEqual(lv.prepare(s.app, e, { type: 'EL', from: '2027-03-03', to: '2027-03-03', today: '2027-03-01' })!.flags, ['short_notice']);
    assert.deepEqual(lv.prepare(s.app, e, { type: 'EL', from: '2027-03-20', to: '2027-03-20', today: '2027-03-01' })!.flags, []);
    assert.deepEqual(lv.prepare(s.app, e, { type: 'EL', from: '2027-08-02', to: '2027-08-06', today: '2027-07-01' })!.flags, ['long_run']);
    assert.deepEqual(lv.prepare(s.app, e, { type: 'SLCL', from: '2027-03-03', to: '2027-03-04', today: '2027-03-03' })!.flags, ['medical']);
  });
  test('a half day costs half; the two halves of one day can be asked separately; a clash is refused', () => {
    const e = who(SUPPORT_IC); const a = requestLeave(s.app, e, { type: 'SLCL', from: '2027-02-15', to: '2027-02-15', half: 'first', reason: 'Bank' });
    assert.equal(s.app.db.get<{ days: number; half: string }>('SELECT days, half FROM leave_requests WHERE id = ?', [a.leaveId])!.days, 0.5); assert.equal(bal(e, '2027-02-15', 'SLCL'), 6.5, 'a request that is waiting holds its days');
    assert.throws(() => requestLeave(s.app, e, { type: 'SLCL', from: '2027-02-15', to: '2027-02-15' }), /already have sick or casual leave/); assert.throws(() => requestLeave(s.app, e, { type: 'SLCL', from: '2027-02-15', to: '2027-02-16', half: 'second' }), /single date/);
    const b = requestLeave(s.app, e, { type: 'SLCL', from: '2027-02-15', to: '2027-02-15', half: 'second' }); assert.equal(bal(e, '2027-02-15', 'SLCL'), 6);
    lv.cancelLeave(s.app, e, b.leaveId, '2027-02-01'); assert.equal(bal(e, '2027-02-15', 'SLCL'), 6.5, 'cancelling gives the days back'); assert.equal(getTask(s.app, b.task.id)!.status, 'cancelled');
    assert.throws(() => lv.cancelLeave(s.app, who(BDM), a.leaveId), /not on record/); lv.cancelLeave(s.app, who(HR), a.leaveId); assert.equal(bal(e, '2027-02-15', 'SLCL'), 7);
  });
  test('work from home is decided only by the COO or the CEO, and the day counts as worked', () => {
    const e = who(SUPPORT_IC); const lead = who(SUPPORT_LEAD); const r = requestLeave(s.app, e, { type: 'WFH', from: '2027-02-18', to: '2027-02-18', reason: 'Plumber at home' });
    assert.equal(r.task.assignee_id, who(COO).id); assert.throws(() => decideTask(s.app, lead, r.task.id, 'approved', 'ok'), /assigned to someone else/);
    decideTask(s.app, who(CEO), r.task.id, 'approved', 'ok'); assert.equal(s.app.db.get<{ status: string }>('SELECT status FROM leave_requests WHERE id = ?', [r.leaveId])!.status, 'approved', 'one step, no HR step');
    const day = monthSheet(s.app, e, '2027-02').rows.find((x) => x.date === '2027-02-18')!; assert.equal(day.status, 'work from home'); assert.equal(bal(e, '2027-02-18', 'SLCL'), 7, 'it is not leave');
    const mine = requestLeave(s.app, who(COO), { type: 'WFH', from: '2027-02-19', to: '2027-02-19', reason: 'Travel' }); assert.equal(mine.task.assignee_id, who(CEO).id, 'the COO\'s own request goes to the CEO');
  });
});

describe('pay and the month sheet', () => {
  test('leave without pay and the unpaid part of a leave cut pay; paid leave and a half day covered by leave do not', () => {
    const e = who(SUPPORT_IC); s.app.db.run('DELETE FROM leave_requests WHERE employee_id = ?', [e.id]);
    const full = requestLeave(s.app, e, { type: 'SLCL', from: '2027-03-01', to: '2027-03-09', lwpOk: true, reason: 'Unwell' }); approve(full.leaveId);
    const lwp = requestLeave(s.app, e, { type: 'LWP', from: '2027-03-15', to: '2027-03-15', reason: 'Personal' }); approve(lwp.leaveId);
    const sheet = monthSheet(s.app, e, '2027-03'); const st = (d: string): string => sheet.rows.find((x) => x.date === d)!.status;
    assert.equal(st('2027-03-01'), 'leave'); assert.equal(st('2027-03-07'), 'week off'); assert.equal(st('2027-03-09'), 'leave without pay', 'the eighth day is beyond the seven'); assert.equal(st('2027-03-15'), 'leave without pay');
    const real = Date.now; Date.now = () => new Date('2027-04-02T06:00:00Z').getTime(); const RealDate = Date;
    // @ts-expect-error a fixed clock for the month-end sums
    globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super('2027-04-02T06:00:00Z'); } static now(): number { return new RealDate('2027-04-02T06:00:00Z').getTime(); } };
    try {
      for (const d of sheet.rows.filter((x) => x.working && !['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05', '2027-03-06', '2027-03-08', '2027-03-09', '2027-03-15', '2027-03-22', '2027-03-23'].includes(x.date)).map((x) => x.date)) punch(e, d, '10:00', '19:00');
      punch(e, '2027-03-23', '10:00', '15:30'); recomputeMonth(s.app, e.id, '2027-03');
      let a = monthAttendance(s.app, e, '2027-03'); assert.equal(a.paidLeaveDays, 7); assert.equal(a.lopDays, 2.5, '1 beyond the balance, 1 without pay, half of the short day');
      const half = requestLeave(s.app, e, { type: 'EL', from: '2027-03-23', to: '2027-03-23', half: 'second', reason: 'Left early' }); approve(half.leaveId);
      a = monthAttendance(s.app, e, '2027-03'); assert.equal(a.lopDays, 2, 'the half day is now covered by earned leave'); assert.equal(a.paidLeaveDays, 7.5);
    } finally { globalThis.Date = RealDate; Date.now = real; }
  });
  test('late coming: three within 30 minutes are excused, later ones are violations with no cut, over 30 minutes is a half day, under five hours is no day', () => {
    const e = who(BDM); const days = ['2027-04-05', '2027-04-06', '2027-04-07', '2027-04-08', '2027-04-09', '2027-04-12', '2027-04-13'];
    for (const d of days.slice(0, 4)) punch(e, d, '09:25', '18:00'); punch(e, days[4], '09:45', '18:00'); punch(e, days[5], '09:00', '13:30'); punch(e, days[6], '09:00', '18:00');
    const r = recomputeMonth(s.app, e.id, '2027-04'); assert.equal(r.late, 5); assert.equal(r.penalised, 2);
    const row = (d: string): { day_value: number; penalty: string } => s.app.db.get<{ day_value: number; penalty: string }>('SELECT day_value, penalty FROM attendance WHERE employee_id = ? AND date = ?', [e.id, d])!;
    assert.deepEqual({ ...row(days[2]) }, { day_value: 1, penalty: '' }); assert.deepEqual({ ...row(days[3]) }, { day_value: 1, penalty: 'late_violation' }); assert.deepEqual({ ...row(days[4]) }, { day_value: 0.5, penalty: 'very_late' });
    assert.deepEqual({ ...row(days[5]) }, { day_value: 0, penalty: 'short_day' }); assert.deepEqual({ ...row(days[6]) }, { day_value: 1, penalty: '' });
    for (const d of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']) punch(e, d, '09:25', '18:00'); recomputeMonth(s.app, e.id, '2026-12');
    assert.equal(s.app.db.get<{ penalty: string }>("SELECT penalty FROM attendance WHERE employee_id = ? AND date = '2026-12-10'", [e.id])!.penalty, 'late_over_allowance', 'before the policy the old rule still applies');
  });
  test('the year end lists unused earned leave to pay out; HR can correct a balance', () => {
    const e = who(SUPPORT_IC); const hr = who(HR); let row = lv.yearEnd(s.app, 2027).find((x) => x.id === e.id)!; assert.equal(row.credited, 18); assert.equal(row.used, 0.5); assert.equal(row.unused, 17.5);
    assert.throws(() => lv.adjust(s.app, e, e.id, { type: 'EL', year: 2027, days: 2, note: 'Opening balance' }), /Only HR/); assert.throws(() => lv.adjust(s.app, hr, e.id, { type: 'EL', year: 2027, days: 0.3, note: 'Opening balance' }), /halves/);
    lv.adjust(s.app, hr, e.id, { type: 'EL', year: 2027, days: -2, note: 'Taken in January, recorded on paper' }); row = lv.yearEnd(s.app, 2027).find((x) => x.id === e.id)!; assert.equal(row.unused, 15.5);
    assert.ok(!lv.yearEnd(s.app, 2027).some((x) => x.id === who(COO).id), 'executives are not in the list');
  });
});

describe('the pages', () => {
  test('my leave, the form, another person\'s book, the rules and the certificate', async () => {
    const c = new Client(s.base); await c.login(SUPPORT_IC); const e = who(SUPPORT_IC);
    let t = await (await c.get('/leave?year=2027')).text(); assert.ok(t.includes('My leave') && t.includes('Earned leave left') && t.includes('Leave book'));
    t = await (await c.get('/approvals/leave/new')).text(); assert.ok(t.includes('Earned leave') && t.includes('take the rest without pay') && t.includes('The new leave rules start on'));
    assert.ok((await (await c.get('/approvals/leave/new?type=WFH')).text()).includes('Decided by the COO or the CEO'));
    let r = await c.postJson('/leave', { type: 'SLCL', from: '2027-05-10', to: '2027-05-11', reason: 'Fever', lwpOk: true }); assert.equal(r.status, 200, JSON.stringify(r.json));
    r = await c.postJson('/leave', { type: 'EL', from: '2027-01-20', to: '2027-01-20' }); assert.equal(r.status, 409); assert.match(JSON.stringify(r.json), /no earned leave/);
    const id = s.app.db.get<{ id: string }>("SELECT id FROM leave_requests WHERE employee_id = ? AND from_date = '2027-05-10'", [e.id])!.id;
    assert.equal((await c.get(`/leave?person=${who(BDM).id}`)).status, 404); assert.equal((await c.get('/leave/rules')).status, 403); assert.equal((await c.get('/leave/year-end')).status, 403);
    const hr = new Client(s.base); await hr.login(HR); assert.ok((await (await hr.get(`/leave?person=${e.id}&year=2027`)).text()).includes('Correct a balance'));
    assert.equal((await hr.postJson(`/leave/${id}/ask-paper`, {})).status, 200); assert.ok((await (await c.get('/leave?year=2027')).text()).includes('HR has asked for a medical certificate'));
    assert.equal((await c.postJson(`/leave/${id}/paper`, { file: Buffer.from('%PDF-1.4 certificate').toString('base64'), fileName: 'cert.pdf' })).status, 200);
    assert.equal((await c.get(`/leave/${id}/paper`)).status, 200); assert.equal((await hr.get(`/leave/${id}/paper`)).status, 200);
    const other = new Client(s.base); await other.login(BDM); assert.equal((await other.get(`/leave/${id}/paper`)).status, 404, 'a medical paper is open only to the person and HR');
    assert.equal((await hr.get('/leave/rules')).status, 200); assert.ok((await (await hr.get('/leave/year-end?year=2027')).text()).includes('to pay out'));
    r = await hr.postJson('/leave/rules', { startsOn: '2027-01-01', elPerMonth: 1.5, elCreditOn: 'start', slclPerYear: 7, probationMonths: 6, elNoticeDays: 7, elMaxRun: 4, slclMaxRun: 3, medicalAfterDays: 1 }); assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(lv.balances(s.app, e, '2027-01-01').find((b) => b.type === 'EL')!.credited, 1.5, 'credited on the first of the month once HR chooses that');
  });
});

describe('late coming: warnings and the two-week plan', () => {
  const disc = () => import('../../src/modules/hr/discipline.ts');
  test('after three violations Warning 1 is due; the steps go in order; HR, the manager, the COO and the CEO are told', async () => {
    const d = await disc(); const e = who(BDM); const hr = who(HR); const coo = who(COO); const today = '2027-04-20';
    let st = d.standing(s.app, e.id, today); assert.equal(st.monthLate, 5); assert.equal(st.excused, 3); assert.equal(st.monthViolations, 2); assert.equal(st.due, null, 'two violations so far');
    punch(e, '2027-04-14', '09:20', '18:00'); recomputeMonth(s.app, e.id, '2027-04'); st = d.standing(s.app, e.id, today); assert.equal(st.since, 3); assert.equal(st.due, 'warning1');
    const seen = (id: string): number => s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE employee_id = ? AND title LIKE 'Late coming:%'", [id])!.n;
    const before = [hr.id, coo.id, who(CEO).id, e.reporting_manager_id!].map(seen); const w = d.watch(s.app, new Date('2027-04-20T05:30:00Z')); assert.equal(w.due >= 1, true);
    assert.deepEqual([hr.id, coo.id, who(CEO).id, e.reporting_manager_id!].map(seen), before.map((x) => x + 1)); assert.equal(seen(e.id), 0, 'the person is not told by the system; a person speaks to them');
    assert.equal(d.watch(s.app, new Date('2027-04-20T06:30:00Z')).due, 0, 'told once, not every day');
    assert.throws(() => d.issue(s.app, who(SUPPORT_LEAD), e.id, 'warning1', 'Spoke about punctuality.', today), /HR, the COO or the CEO/); assert.throws(() => d.issue(s.app, hr, e.id, 'warning2', 'Spoke about punctuality.', today), /next step for .* is Warning 1/);
    assert.throws(() => d.issue(s.app, hr, e.id, 'warning1', 'ok', today), /what was said/); d.issue(s.app, hr, e.id, 'warning1', 'Spoke about punctuality; agreed to arrive by 9.', today);
    st = d.standing(s.app, e.id, today); assert.equal(st.since, 0, 'the count starts again after a step'); assert.equal(st.due, null); assert.equal(st.last!.kind, 'warning1');
    for (const day of ['2027-04-21', '2027-04-22', '2027-04-23']) punch(e, day, '09:20', '18:00'); recomputeMonth(s.app, e.id, '2027-04'); assert.equal(d.standing(s.app, e.id, '2027-04-26').due, 'warning2');
    d.issue(s.app, coo, e.id, 'warning2', 'Second written warning given by the COO.', '2027-04-26'); const plan = d.issue(s.app, hr, e.id, 'dap', 'Two-week plan: on time every day, daily check with manager.', '2027-04-27'); assert.equal(plan.dap_to, '2027-05-11');
    assert.throws(() => d.issue(s.app, hr, e.id, 'dap', 'Another plan on top of the first one.', '2027-04-28'), /Record its outcome first/);
    assert.equal(d.watch(s.app, new Date('2027-05-12T05:30:00Z')).plans, 1, 'HR is reminded when the two weeks are up'); assert.throws(() => d.closeDap(s.app, hr, plan.id, 'not_improved', ''), /what happened/);
    d.closeDap(s.app, hr, plan.id, 'improved', 'On time every day.'); assert.equal(d.standing(s.app, e.id, '2027-05-12').openDap, null);
  });
  test('who sees the page: HR and executives everyone, a manager their own people, others not at all', async () => {
    const d = await disc(); const e = who(BDM); assert.ok(d.board(s.app, who(HR), '2027-04-20').some((r) => r.e.id === e.id)); assert.ok(d.board(s.app, emp(s.app, s.app.db.get<{ email: string }>('SELECT email FROM employees WHERE id = ?', [e.reporting_manager_id])!.email), '2027-04-20').some((r) => r.e.id === e.id));
    assert.equal(d.managesPeople(s.app, who(SUPPORT_IC)), false); assert.deepEqual(d.visiblePeople(s.app, who(SUPPORT_IC)).map((x) => x.id), [who(SUPPORT_IC).id], 'a person sees only their own line');
    const c = new Client(s.base); await c.login(SUPPORT_IC); const mine = await (await c.get('/attendance/late')).text(); assert.ok(mine.includes('your own record') && !mine.includes(who(BDM).full_name)); assert.equal((await c.postJson(`/attendance/late/${who(BDM).id}`, { kind: 'warning1', note: 'A note that is long enough.' })).status, 403);
    const h = new Client(s.base); await h.login(HR); const t = await (await h.get('/attendance/late')).text(); assert.ok(t.includes('Late coming and warnings') && t.includes('On record this year'));
  });
  test('three working days absent with no leave and no word: HR and the manager are told once', async () => {
    const d = await disc(); const e = who(SUPPORT_IC); const others = s.app.db.all<{ id: string }>("SELECT id FROM employees WHERE status = 'active' AND id <> ? LIMIT 3", [e.id]);
    for (const day of ['2027-06-07', '2027-06-08', '2027-06-09']) for (const o of others) s.app.db.run("INSERT OR IGNORE INTO attendance (employee_id, date, check_in, source, status) VALUES (?, ?, ?, 'self', 'present')", [o.id, day, `${day}T04:00:00.000Z`]);
    const n = (): number => s.app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE title LIKE ? AND employee_id = ?", [`${e.full_name} has been absent three working days`, who(HR).id])!.n;
    assert.equal(n(), 0); d.watch(s.app, new Date('2027-06-10T05:30:00Z')); assert.equal(n(), 1); d.watch(s.app, new Date('2027-06-10T07:30:00Z')); assert.equal(n(), 1);
  });
});

describe('policies to read and accept', () => {
  test('HR publishes a policy; each person accepts once; a new version asks again', async () => {
    const pol = await import('../../src/modules/hr/policies.ts'); const hr = who(HR); const e = who(SUPPORT_IC);
    assert.throws(() => pol.savePolicy(s.app, e, { title: 'Attendance and Leave Policy', version: '1.0', body: 'Text' }), /HR or an executive/); assert.throws(() => pol.savePolicy(s.app, hr, { title: 'Attendance and Leave Policy', version: '1.0', body: '' }), /Paste the text/);
    const p = pol.savePolicy(s.app, hr, { title: 'Attendance and Leave Policy', version: '1.0', body: 'Office timing is 9 to 6. Earned leave is 1.5 days a month after probation.' });
    assert.equal(pol.toAccept(s.app, e).length, 1); const c = new Client(s.base); await c.login(SUPPORT_IC); assert.ok((await (await c.get('/')).text()).includes('Please read and accept: Attendance and Leave Policy'));
    assert.ok((await (await c.get(`/policies/${p.id}`)).text()).includes('I have read and understood')); assert.equal((await c.postJson(`/policies/${p.id}/accept`, {})).status, 200);
    assert.equal(pol.toAccept(s.app, e).length, 0); assert.ok(!(await (await c.get('/')).text()).includes('Please read and accept')); assert.equal((await c.get('/policies/new')).status, 403);
    assert.equal(pol.acks(s.app, p.id).filter((a) => a.current).length, 1); pol.savePolicy(s.app, hr, { id: p.id, title: 'Attendance and Leave Policy', version: '1.1', body: 'Office timing is 9 to 6. Earned leave is 1.5 days a month.' });
    assert.equal(pol.toAccept(s.app, e).length, 1, 'a changed version is put to everyone again'); assert.equal(pol.acks(s.app, p.id).filter((a) => a.current).length, 0);
    const h = new Client(s.base); await h.login(HR); assert.ok((await (await h.get(`/policies/${p.id}`)).text()).includes('Who has accepted'));
  });
});

describe('work timing for each person', () => {
  test('HR adds a timing and it can be chosen on a person\'s record; lateness is counted from it', async () => {
    const { addTiming, lateStanding } = await import('../../src/modules/hr/attendance-rules.ts'); const hr = who(HR);
    assert.throws(() => addTiming(s.app, who(SUPPORT_IC), { name: '10 to 7, five days', start: '10:00', end: '19:00', days: [1, 2, 3, 4, 5] }), /Only HR/);
    const t = addTiming(s.app, hr, { name: '10 to 7, five days', start: '10:00', end: '19:00', days: [1, 2, 3, 4, 5] }); assert.match(t.code, /^T\d+$/);
    assert.throws(() => addTiming(s.app, hr, { name: 'Same again', start: '10:00', end: '19:00', days: [1, 2, 3, 4, 5] }), /already exists/);
    const h = new Client(s.base); await h.login(HR); const page = await (await h.get('/attendance/rules')).text(); assert.ok(page.includes('Work timings') && page.includes('10 to 7, five days'));
    const e = who(BDM); s.app.db.run('UPDATE employees SET shift_code = ? WHERE id = ?', [t.code, e.id]); punch(who(BDM), '2027-07-05', '09:50', '19:00'); punch(who(BDM), '2027-07-06', '10:20', '19:00'); recomputeMonth(s.app, e.id, '2027-07');
    assert.equal(lateStanding(s.app, e.id, '2027-07').late, 1, '9:50 is on time for a 10 o\'clock start; 10:20 is late');
    assert.equal(lv.prepare(s.app, who(BDM), { type: 'LWP', from: '2027-07-09', to: '2027-07-12', today: '2027-07-01' })!.days, 2, 'Saturday and Sunday are off on a five-day timing');
  });
});
