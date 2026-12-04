// Marking attendance from home and from the phone's bottom bar, the miss-punch request for everyone, and the check-in to first task report.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, emp, COO, SUPPORT_IC, BDM, PRODUCTION_LEAD } from '../helpers.ts';
import { createTask } from '../../src/modules/tasks/service.ts';
import { startWork, takeBreak, stopWork } from '../../src/modules/work/service.ts';
import { runReport, getReport } from '../../src/modules/reports/engine.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer; const today = localDateString(new Date());
before(async () => { s = await startServer(); s.app.db.run('DELETE FROM attendance WHERE date = ?', [today]); s.app.db.run('DELETE FROM work_sessions'); });
after(async () => { await s.close(); });
const foot = (h: string): string => h.slice(h.indexOf('<nav class="mobile-nav"'), h.indexOf('</nav>', h.indexOf('<nav class="mobile-nav"')));

describe('marking attendance', () => {
  test('home and the bottom bar offer Check in, then Check out, then the day\'s times; management has neither', async () => {
    const ic = emp(s.app, SUPPORT_IC); const c = new Client(s.base); await c.login(SUPPORT_IC);
    let h = await (await c.get('/')).text(); assert.match(h, /Check in for today/); assert.match(h, /Missed a punch\?/); assert.match(foot(h), /data-modal="\/attendance\/punch\?kind=in"/); assert.match(foot(h), /Check in/);
    assert.match(foot(await (await c.get('/desk')).text()), /Check in/, 'the bar is the same on every page');
    const at = (h0: number, m = 0): string => new Date(`${today}T${String(h0).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`).toISOString();
    s.app.db.run("INSERT INTO attendance (employee_id, date, check_in, source, status) VALUES (?, ?, ?, 'machine', 'present')", [ic.id, today, at(9, 0)]);
    h = await (await c.get('/')).text(); assert.match(foot(h), /data-modal="\/attendance\/punch\?kind=out"/); assert.match(foot(h), /Check out/); assert.doesNotMatch(foot(h), /Check in/);
    s.app.db.run('UPDATE attendance SET check_out = ? WHERE employee_id = ? AND date = ?', [at(18, 30), ic.id, today]);
    h = await (await c.get('/')).text(); assert.match(foot(h), /09:00 to 18:30/); assert.doesNotMatch(foot(h), /data-modal="\/attendance\/punch/);
    const coo = new Client(s.base); await coo.login(COO); const ch = await (await coo.get('/')).text(); assert.doesNotMatch(foot(ch), /mn-punch/); assert.doesNotMatch(ch, /attendance\/regularise/);
  });
  test('anyone who marks attendance can raise a miss-punch request, from the New menu on any page', async () => {
    for (const who of [SUPPORT_IC, BDM, PRODUCTION_LEAD]) { const c = new Client(s.base); await c.login(who); const h = await (await c.get('/tasks')).text(); assert.match(h, /data-modal="\/attendance\/regularise"/, who); assert.equal((await c.get('/attendance/regularise')).status, 200, who); }
  });
});

describe('from check-in to first task', () => {
  test('the report shows the gap after a biometric punch, the time on tasks and breaks, and people who started nothing', () => {
    const ic = emp(s.app, SUPPORT_IC); const bdm = emp(s.app, BDM); const coo = emp(s.app, COO);
    const at = (h0: number, m = 0): Date => new Date(`${today}T${String(h0).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
    s.app.db.run("INSERT INTO attendance (employee_id, date, check_in, source, status) VALUES (?, ?, ?, 'self', 'present')", [bdm.id, today, at(9, 30).toISOString()]);
    const t = createTask(s.app, ic, { title: 'Reader firmware check', assigneeId: ic.id });
    startWork(s.app, ic, 'task', t.id, at(10, 15)); takeBreak(s.app, ic, 'Lunch', at(12, 15)); stopWork(s.app, ic, at(12, 45));
    const r = runReport(s.app, coo, getReport('att-first-task')!, { from: today, to: today }).result;
    const row = (name: string) => r.rows.find((x) => (x[1] as { text: string }).text === name)!;
    const a = row(ic.full_name); assert.equal(a[3], '09:00'); assert.equal(a[4], 'Biometric device'); assert.equal(a[5], '10:15'); assert.equal(a[6], 75); assert.equal(a[7], 9.5); assert.equal(a[8], 2); assert.equal(a[9], 0.5); assert.equal(a[10], 7); assert.equal(a[11], 1);
    const b = row(bdm.full_name); assert.equal(b[4], 'LoyalFlow'); assert.equal(b[5], 'No task started'); assert.equal(b[6], null); assert.equal(b[7], null);
    assert.match(String(r.note), /On average 75 minutes/); assert.match(String(r.totals![5]), /1 with no task/);
    assert.equal(r.rows.some((x) => (x[1] as { text: string }).text === coo.full_name), false);
  });
});
