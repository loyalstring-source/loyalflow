// Home for the COO and CEO (today across the company), the left menu and the panel on the right.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, emp } from '../helpers.ts';
import { buildHome } from '../../src/modules/brief/home.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer; const today = localDateString(new Date());
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

describe('home', () => {
  test('attendance adds up team by team, and people on leave are not counted as missing', () => {
    const db = s.app.db; const b = emp(s.app, BDM); db.run('DELETE FROM attendance WHERE date = ?', [today]);
    const heads = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM employees WHERE status = 'active' AND id <> 'LS001' AND functional_role <> 'executive'")!.n;
    let h = buildHome(s.app); assert.ok(!h.att.missing.some((p) => p.id === 'LS001'), 'the CEO does not check in, so he is not counted'); assert.ok(!h.att.missing.some((p) => p.id === 'LS002'), 'executives are left out'); assert.equal(h.att.heads, heads); assert.equal(h.att.inn, 0); assert.equal(h.att.notIn + h.att.leave, heads);
    db.run("INSERT INTO attendance (employee_id, date, check_in, status) VALUES (?, ?, ?, 'present')", [b.id, today, new Date().toISOString()]);
    h = buildHome(s.app); assert.equal(h.att.inn, 1); assert.ok(!h.att.missing.some((p) => p.id === b.id));
    for (const r of h.att.rows) assert.equal(r.inn + r.leave + r.notIn, r.heads);
    assert.equal(h.att.rows.reduce((n, r) => n + r.heads, 0), heads);
  });
  test('tasks and collections come from the daily review; nothing planned is not shown as zero collected', async () => {
    const db = s.app.db; db.run("DELETE FROM dsr_items WHERE day = ?", [today]);
    let h = buildHome(s.app); assert.equal(h.coll.any, false); assert.equal(h.tasks.lines, 0);
    const c = new Client(s.base); await c.login(COO); const page = await (await c.get('/')).text();
    assert.match(page, /No collection is planned for today/); assert.match(page, /Nothing planned/);
    const b = emp(s.app, BDM); const at = new Date().toISOString();
    db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, customer, amount_expected, self_amount, self_status, created_by, created_at, updated_at) VALUES ('DX1', ?, ?, ?, 'collection', 'Invoice due', 'Test Jewels', 50000, 20000, 'partial', ?, ?, ?)", [b.department_id, today, b.id, b.id, at, at]);
    db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, self_status, created_by, created_at, updated_at) VALUES ('DX2', ?, ?, ?, 'task', 'Visit', 'done', ?, ?, ?)", [b.department_id, today, b.id, b.id, at, at]);
    h = buildHome(s.app); assert.equal(h.coll.any, true); assert.equal(h.coll.expected, 50000); assert.equal(h.coll.got, 20000); assert.equal(h.coll.lines[0].customer, 'Test Jewels');
    const row = h.tasks.rows.find((r) => r.id === b.department_id)!; assert.equal(row.lines, 2); assert.equal(row.done, 1); assert.equal(row.partial, 1);
  });
  test('the development card shows the team only, never one developer', () => {
    const dev = buildHome(s.app).cards.find((c) => c.code === 'DEV')!; assert.ok(dev); assert.deepEqual(dev.facts.map((f) => f.label), ['Released today', 'In progress', 'Open bugs', 'Blocked']);
  });
  test('only the people who run the company get this Home; everyone gets the left menu', async () => {
    const b = new Client(s.base); await b.login(BDM); const mine = await (await b.get('/')).text();
    assert.ok(!mine.includes('Attendance today')); assert.match(mine, /class="side"/); assert.match(mine, /data-side-toggle/); assert.ok(!/class="side-link[^"]*" href="\/overview"/.test(mine));
    const c = new Client(s.base); await c.login(COO); const home = await (await c.get('/')).text();
    for (const l of ['Home', 'Company overview', 'My day', 'Wins', 'Daily review', 'Approvals', 'Tasks', 'Expenses', 'Notifications']) assert.ok(home.includes(`<span class="side-label">${l}</span>`), l);
    // Older links to the overview at the front address still open it.
    assert.match(await (await c.get('/?view=wall')).text(), /What needs your attention/);
  });
  test('the panel on the right appears on narrow pages and not on wide ones', async () => {
    const c = new Client(s.base); await c.login(COO);
    assert.match(await (await c.get('/notifications')).text(), /class="rail"/); assert.ok(!(await (await c.get('/')).text()).includes('class="rail"'));
    const n = await (await c.get('/notifications')).text(); assert.ok(!n.includes('New for you')); assert.match(n, /Your day/);
  });
});
