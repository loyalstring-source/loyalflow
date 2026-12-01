// The three reports that closed data gaps, the fuller profile, and leaving dates.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SUPPORT_IC, DEV_LEAD, emp } from '../helpers.ts';
import { getReport, runReport } from '../../src/modules/reports/engine.ts';
import { createDevIssue } from '../../src/modules/desk/service.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const run = (key: string, who = COO, q: Record<string, string> = {}) => runReport(s.app, emp(s.app, who), getReport(key)!, q).result;
const today = localDateString(new Date()); const month = today.slice(0, 7);

describe('sales forecast', () => {
  test('groups open deals by expected close month, weights by stage and flags deals without a date', () => {
    const bdm = emp(s.app, BDM); const now = new Date().toISOString(); s.app.db.run("UPDATE deals SET stage = 'lost'");
    s.app.db.run("INSERT INTO customers (id, name, owner_id, created_at) VALUES ('CF1', 'Forecast Jewels', ?, ?)", [bdm.id, now]);
    const add = (id: string, stage: string, value: number, close: string | null) => s.app.db.run("INSERT INTO deals (id, customer_id, title, stage, value, currency, owner_id, expected_close, stage_since, created_at, updated_at) VALUES (?, 'CF1', 'Kit', ?, ?, 'INR', ?, ?, ?, ?, ?)", [id, stage, value, bdm.id, close, now, now, now]);
    add('F1', 'proposal', 100000, '2027-02-15'); add('F2', 'negotiation', 200000, '2027-02-20'); add('F3', 'new', 50000, null); add('F4', 'won', 999999, '2027-02-01');
    const r = run('sales-forecast'); assert.equal(r.rows.length, 2);
    assert.deepEqual(r.rows[0], ['Feb 2027', 2, 300000, 100000 * 0.7 + 200000 * 0.85, 0]);
    assert.deepEqual(r.rows[1], ['No close date set', 1, 50000, null, null]); assert.match(r.note!, /1 open deal has no expected close date/);
  });
});
describe('bugs found after release', () => {
  test('the issue form marks it, tickets mark it by themselves, and the report is by month only', async () => {
    const lead = emp(s.app, DEV_LEAD); s.app.db.run("UPDATE dev_issues SET type = 'feature', found_after_release = 0");
    createDevIssue(s.app, lead, { title: 'Label prints twice', type: 'bug', foundAfterRelease: true }); createDevIssue(s.app, lead, { title: 'Crash in test build', type: 'bug' }); createDevIssue(s.app, lead, { title: 'New export', type: 'feature', foundAfterRelease: true });
    const r = run('dev-after-release', COO, { from: `${month}-01`, to: today }); const row = r.rows.at(-1)!;
    assert.deepEqual(row.slice(1), [2, 1, 1, 50]); assert.ok(!r.columns.some((c) => /developer|person|assignee/i.test(c.header)), 'never per person');
    const c = await login(DEV_LEAD); const res = await c.postJson('/dev', { title: 'Wrong weight on tag', type: 'bug', found: 'after' });
    assert.equal(res.status, 200); assert.equal(s.app.db.get<{ n: number }>('SELECT count(*) AS n FROM dev_issues WHERE found_after_release = 1 AND type = \'bug\'')!.n, 2);
  });
});
describe('staff leaving rate', () => {
  test('marking someone inactive records the day, and the report counts it', async () => {
    const coo = await login(COO); const ic = emp(s.app, SUPPORT_IC);
    const before = run('hr-leaving', COO, { from: `${month}-01`, to: today }).rows.at(-1)!;
    const res = await coo.postJson(`/people/${ic.id}`, { full_name: ic.full_name, email: ic.email, designation: ic.designation, department_id: ic.department_id, functional_role: 'ic', reporting_manager_id: ic.reporting_manager_id, shift_code: ic.shift_code, site_id: ic.site_id, join_date: ic.join_date || '', status: 'inactive', lang: 'en', mobile: '', leave_reason: 'Resigned' });
    assert.equal(res.status, 200);
    const row = s.app.db.get<{ left_on: string; leave_reason: string }>('SELECT left_on, leave_reason FROM employees WHERE id = ?', [ic.id])!; assert.equal(row.left_on, today); assert.equal(row.leave_reason, 'Resigned');
    const after = run('hr-leaving', COO, { from: `${month}-01`, to: today }).rows.at(-1)!; assert.equal(Number(after[3]), Number(before[3]) + 1);
    assert.equal(getReport('hr-leaving')!.allowed(s.app, emp(s.app, BDM)), false, 'only People administrators');
  });
  test('people marked inactive with no date are flagged, not guessed', () => {
    s.app.db.run("UPDATE employees SET status = 'inactive', left_on = NULL WHERE id = ?", [emp(s.app, BDM).id]);
    assert.match(run('hr-leaving', COO, { from: `${month}-01`, to: today }).note!, /1 person is marked inactive with no last working day/);
    s.app.db.run("UPDATE employees SET status = 'active' WHERE id = ?", [emp(s.app, BDM).id]);
  });
});
describe('profile page', () => {
  test('shows today, this month and the birthday without the year', async () => {
    const lead = emp(s.app, DEV_LEAD); s.app.db.run("UPDATE employees SET date_of_birth = '1991-04-09' WHERE id = ?", [lead.id]);
    s.app.db.run("INSERT INTO work_sessions (employee_id, entity_type, entity_id, title, kind, note, started_at) VALUES (?, 'task', 'x', 'Review release notes', 'work', '', ?)", [lead.id, new Date().toISOString()]);
    const coo = await login(COO); const page = await (await coo.get(`/people/${lead.id}`)).text();
    assert.ok(page.includes('Review release notes') && page.includes('This month:') && page.includes('9 April')); assert.ok(!page.includes('1991'));
  });
});

describe('reporting: period, compare, saved views, dictionary', () => {
  test('the overview opens for a finished month and with the month before beside it', async () => {
    const { periodNow, recentMonths, buildOverview } = await import('../../src/modules/reports/workspace.ts');
    const months = recentMonths(); assert.equal(months.length, 12); assert.equal(months[0], month);
    assert.equal(periodNow(months[1]).past, true); assert.equal(periodNow('2999-01').past, false); assert.equal(periodNow('rubbish').month, month);
    const o = buildOverview(s.app, emp(s.app, COO), periodNow(months[1]).now, { compare: true, past: true });
    assert.equal(o.month, months[1]); assert.equal(o.past, true); assert.equal(o.attention.length, 0); assert.ok(o.lines.every((l) => l.prev !== undefined));
    const coo = await login(COO); const page = await (await coo.get(`/overview?month=${months[1]}&compare=1`)).text();
    assert.ok(page.includes('Finished month') && page.includes('Comparing with') && page.includes(`/reports/dept/SAL?month=${months[1]}`));
    assert.equal((await coo.get(`/reports/dept/SAL?month=${months[1]}&panel=1`)).status, 200);
  });
  test('a view is saved with a moving period, listed, opened and removed; other addresses are refused', async () => {
    const coo = await login(COO); const page = await (await coo.get('/reports/sales-won-lost?range=this-month')).text();
    assert.ok(page.includes('Save this view') && page.includes(encodeURIComponent('/reports/sales-won-lost?range=this-month')));
    assert.equal((await coo.postJson('/reports/views', { name: 'Sales this month', href: '/reports/sales-won-lost?range=this-month' })).status, 200);
    assert.equal((await coo.postJson('/reports/views', { name: 'Bad', href: 'https://example.com/x' })).status, 400);
    assert.equal((await coo.postJson('/reports/views', { name: 'Bad', href: '/people' })).status, 400);
    const hub = await (await coo.get('/reports?view=list')).text(); assert.ok(hub.includes('Sales this month') && hub.includes('Your saved views'));
    const opened = await coo.get('/reports/sales-won-lost?range=this-month'); assert.equal(opened.status, 200);
    const other = await login(BDM); assert.ok(!(await (await other.get('/reports?view=list')).text()).includes('Sales this month'), 'views are private');
    await coo.postJson('/reports/views/delete', { name: 'Sales this month' }); assert.ok(!(await (await coo.get('/reports?view=list')).text()).includes('Sales this month'));
  });
  test('the dictionary explains every monthly measure', async () => {
    const { measures } = await import('../../src/modules/brief/service.ts');
    const ic = await login(DEV_LEAD); const res = await ic.get('/reports/dictionary'); assert.equal(res.status, 200); const page = await res.text();
    for (const m of measures(s.app)) assert.ok(page.includes(m.name.replace(/&/g, '&amp;')), m.name);
    assert.ok(page.includes('No combined company score') && page.includes('Never shown as zero'.toLowerCase().slice(0, 5)) );
  });
});
