// A target for each salesperson and caller: who can set it, how it carries on, and what the person sees.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SALES_HEAD, SUPPORT_IC, emp } from '../helpers.ts';
import { personTarget, savePersonTargets, myTargets, personTeams } from '../../src/modules/brief/people-targets.ts';
import { addMonths } from '../../src/modules/brief/service.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer; const month = localDateString(new Date()).slice(0, 7);
before(async () => { s = await startServer(); s.app.db.run('DELETE FROM person_targets'); });
after(async () => { await s.close(); });

describe('targets for each person', () => {
  test('nobody has a target until one is set; the Sales head and the COO can set, others cannot', () => {
    const b = emp(s.app, BDM); assert.equal(personTarget(s.app, 'collections', b.id, month), null); assert.deepEqual(myTargets(s.app, b), []);
    assert.throws(() => savePersonTargets(s.app, emp(s.app, SUPPORT_IC), month, { [`p:collections:${b.id}`]: '500000' }), /cannot set/);
    assert.throws(() => savePersonTargets(s.app, b, month, { [`p:collections:${b.id}`]: '500000' }), /cannot set/);
    assert.equal(savePersonTargets(s.app, emp(s.app, SALES_HEAD), month, { [`p:collections:${b.id}`]: '500000', [`p:collections:${emp(s.app, SALES_HEAD).id}`]: '' }), 1);
    assert.equal(personTarget(s.app, 'collections', b.id, month)!.value, 500000); assert.equal(myTargets(s.app, b).length, 1);
    assert.equal(savePersonTargets(s.app, emp(s.app, COO), month, { [`p:collections:${b.id}`]: '500000' }), 0);
    // Sales people have a collection target only: a sales-won target is not taken.
    assert.equal(savePersonTargets(s.app, emp(s.app, COO), month, { [`p:sales_won:${b.id}`]: '900000' }), 0);
    // A sales measure cannot be given to someone in another team.
    assert.throws(() => savePersonTargets(s.app, emp(s.app, COO), month, { [`p:collections:${emp(s.app, SUPPORT_IC).id}`]: '1' }), /not a target for/);
    assert.throws(() => savePersonTargets(s.app, emp(s.app, COO), month, { [`p:collections:${b.id}`]: '-5' }), /enter a number/);
  });
  test('a target carries on to later months, and 0 removes it from that month on', () => {
    const b = emp(s.app, BDM); const next = addMonths(month, 1); const coo = emp(s.app, COO);
    const t = personTarget(s.app, 'collections', b.id, next)!; assert.equal(t.value, 500000); assert.equal(t.source, 'carried');
    savePersonTargets(s.app, coo, next, { [`p:collections:${b.id}`]: '0' }); assert.equal(personTarget(s.app, 'collections', b.id, next), null); assert.equal(personTarget(s.app, 'collections', b.id, month)!.value, 500000);
    assert.throws(() => savePersonTargets(s.app, emp(s.app, SALES_HEAD), addMonths(month, -1), { [`p:collections:${b.id}`]: '1' }), /past month/);
  });
  test('achieved is counted from what the person recorded as collected', () => {
    const b = emp(s.app, BDM); const db = s.app.db; const today = localDateString(new Date()); const at = new Date().toISOString();
    db.run("DELETE FROM dsr_items WHERE employee_id = ? AND kind = 'collection'", [b.id]);
    db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, amount_expected, amount_actual, created_by, created_at, updated_at) VALUES ('PTX1', ?, ?, ?, 'collection', 'Invoice', 90000, 75000, ?, ?, ?)", [b.department_id, today, b.id, b.id, at, at]);
    const col = myTargets(s.app, b).find((c) => c.key === 'collections')!; assert.equal(col.actual, 75000); assert.equal(col.pct, 15);
    const team = personTeams(s.app, emp(s.app, COO), month).find((t) => t.code === 'SAL')!; assert.deepEqual(team.measures.map((m) => m.key), ['collections']); const tot = team.totals.find((x) => x.key === 'collections')!; assert.equal(tot.people, 500000); assert.equal(tot.set, 1);
  });
  test('the pages: set on Targets, linked from Settings, shown to the person on their day and to the COO on Home', async () => {
    const b = emp(s.app, BDM); const c = new Client(s.base); await c.login(COO);
    const page = await (await c.get('/targets')).text(); assert.match(page, /target for each person/); assert.ok(page.includes(`name="p:collections:${b.id}"`)); assert.ok(!page.includes('name="p:sales_won:')); assert.match(page, /Pre-sales: target for each person/);
    const r = await c.postJson('/targets/people/save', { month, [`p:collections:${b.id}`]: '600000' }); assert.equal(r.status, 200); assert.equal(personTarget(s.app, 'collections', b.id, month)!.value, 600000);
    assert.match(await (await c.get('/settings')).text(), /href="\/targets">Targets</); assert.match(await (await c.get('/')).text(), /each person against their target/);
    const p = new Client(s.base); await p.login(BDM); const day = await (await p.get('/')).text(); assert.match(day, /Your targets for/); assert.match(day, /Collections/);
    assert.ok((await p.postJson('/targets/people/save', { month, [`p:collections:${b.id}`]: '1' })).status >= 400);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE 'Your collections target%'", [b.id]));
    const sup = new Client(s.base); await sup.login(SUPPORT_IC); assert.ok(!(await (await sup.get('/')).text()).includes('Your targets for'));
  });
});

describe('target against collected', () => {
  test('the target is for the month only; day, week and three months show what was collected', async () => {
    const { periodBoard } = await import('../../src/modules/brief/people-targets.ts');
    const b = emp(s.app, BDM); const coo = emp(s.app, COO); const db = s.app.db; const at = new Date().toISOString();
    db.run('DELETE FROM person_targets'); savePersonTargets(s.app, coo, month, { [`p:collections:${b.id}`]: '440000' });
    db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, amount_actual, created_by, created_at, updated_at) VALUES ('PTX2', ?, ?, ?, 'collection', 'Old invoice', 40000, ?, ?, ?)", [b.department_id, `${addMonths(month, -1)}-15`, b.id, b.id, at, at]);
    db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, amount_actual, created_by, created_at, updated_at) VALUES ('PTX3', ?, ?, ?, 'collection', 'Too old', 99000, ?, ?, ?)", [b.department_id, `${addMonths(month, -3)}-15`, b.id, b.id, at, at]);
    const row = periodBoard(s.app, 'collections').find((r) => r.id === b.id)!;
    assert.equal(row.target, 440000); assert.equal(row.today, 75000); assert.equal(row.month, 75000); assert.ok(row.week >= 75000); assert.equal(row.quarter, 115000);
    assert.deepEqual(Object.keys(row).sort(), ['id', 'month', 'name', 'quarter', 'target', 'today', 'week']);
    assert.equal(periodBoard(s.app, 'collections').find((r) => r.id !== b.id)!.target, null);
  });
  test('the report opens for Sales, as a page and as Excel, and a salesperson sees only their own line', async () => {
    const c = new Client(s.base); await c.login(COO); const page = await (await c.get('/reports/sales-target-collected')).text();
    assert.match(page, /Target against collected, by person/); assert.match(page, /Collected today/); assert.match(page, /Collected this week/); assert.match(page, /Target for the month/); assert.match(page, /Collected in the last 3 months/); assert.ok(!/Today: target|This week: target/.test(page)); assert.match(page, /for the month only/);
    assert.equal((await c.get('/reports/sales-target-collected.xlsx')).status, 200); assert.ok((await c.get('/reports/sales-target-won')).status >= 400);
    const p = new Client(s.base); await p.login(BDM); const mine = await (await p.get('/reports/sales-target-collected')).text(); const me = emp(s.app, BDM); const head = emp(s.app, SALES_HEAD);
    assert.ok(mine.includes(`/people/${me.id}`)); assert.ok(!mine.includes(`/people/${head.id}"`));
  });
});
