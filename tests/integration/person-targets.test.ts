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
    const b = emp(s.app, BDM); assert.equal(personTarget(s.app, 'sales_won', b.id, month), null); assert.deepEqual(myTargets(s.app, b), []);
    assert.throws(() => savePersonTargets(s.app, emp(s.app, SUPPORT_IC), month, { [`p:sales_won:${b.id}`]: '500000' }), /cannot set/);
    assert.throws(() => savePersonTargets(s.app, b, month, { [`p:sales_won:${b.id}`]: '500000' }), /cannot set/);
    assert.equal(savePersonTargets(s.app, emp(s.app, SALES_HEAD), month, { [`p:sales_won:${b.id}`]: '500000', [`p:collections:${b.id}`]: '' }), 1);
    assert.equal(savePersonTargets(s.app, emp(s.app, COO), month, { [`p:collections:${b.id}`]: '300000' }), 1);
    assert.equal(personTarget(s.app, 'sales_won', b.id, month)!.value, 500000); assert.equal(myTargets(s.app, b).length, 2);
    assert.equal(savePersonTargets(s.app, emp(s.app, COO), month, { [`p:collections:${b.id}`]: '300000' }), 0);
    // A sales measure cannot be given to someone in another team.
    assert.throws(() => savePersonTargets(s.app, emp(s.app, COO), month, { [`p:sales_won:${emp(s.app, SUPPORT_IC).id}`]: '1' }), /not a target for/);
    assert.throws(() => savePersonTargets(s.app, emp(s.app, COO), month, { [`p:sales_won:${b.id}`]: '-5' }), /enter a number/);
  });
  test('a target carries on to later months, and 0 removes it from that month on', () => {
    const b = emp(s.app, BDM); const next = addMonths(month, 1); const coo = emp(s.app, COO);
    const t = personTarget(s.app, 'sales_won', b.id, next)!; assert.equal(t.value, 500000); assert.equal(t.source, 'carried');
    savePersonTargets(s.app, coo, next, { [`p:sales_won:${b.id}`]: '0' }); assert.equal(personTarget(s.app, 'sales_won', b.id, next), null); assert.equal(personTarget(s.app, 'sales_won', b.id, month)!.value, 500000);
    assert.throws(() => savePersonTargets(s.app, emp(s.app, SALES_HEAD), addMonths(month, -1), { [`p:sales_won:${b.id}`]: '1' }), /past month/);
  });
  test('achieved is counted from the person\'s own won deals and collections', () => {
    const b = emp(s.app, BDM); const db = s.app.db; const today = localDateString(new Date()); const at = new Date().toISOString();
    db.run("UPDATE deals SET stage = 'new', won_at = NULL WHERE owner_id = ?", [b.id]); db.run("DELETE FROM dsr_items WHERE employee_id = ? AND kind = 'collection'", [b.id]);
    const d = db.get<{ id: string }>('SELECT id FROM deals WHERE owner_id = ? LIMIT 1', [b.id]); assert.ok(d, 'the sample data has a deal for this person');
    db.run("UPDATE deals SET stage = 'won', won_at = ?, value = 200000, discount_pct = 10 WHERE id = ?", [at, d!.id]);
    db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, amount_expected, amount_actual, created_by, created_at, updated_at) VALUES ('PTX1', ?, ?, ?, 'collection', 'Invoice', 90000, 75000, ?, ?, ?)", [b.department_id, today, b.id, b.id, at, at]);
    const mine = myTargets(s.app, b); const won = mine.find((c) => c.key === 'sales_won')!; const col = mine.find((c) => c.key === 'collections')!;
    assert.equal(won.actual, 180000); assert.equal(won.pct, 36); assert.equal(col.actual, 75000); assert.equal(col.pct, 25);
    const team = personTeams(s.app, emp(s.app, COO), month).find((t) => t.code === 'SAL')!; const tot = team.totals.find((x) => x.key === 'sales_won')!; assert.equal(tot.people, 500000); assert.equal(tot.set, 1);
  });
  test('the pages: set on Targets, linked from Settings, shown to the person on their day and to the COO on Home', async () => {
    const b = emp(s.app, BDM); const c = new Client(s.base); await c.login(COO);
    const page = await (await c.get('/targets')).text(); assert.match(page, /target for each person/); assert.ok(page.includes(`name="p:sales_won:${b.id}"`)); assert.match(page, /Pre-sales: target for each person/);
    const r = await c.postJson('/targets/people/save', { month, [`p:sales_won:${b.id}`]: '600000' }); assert.equal(r.status, 200); assert.equal(personTarget(s.app, 'sales_won', b.id, month)!.value, 600000);
    assert.match(await (await c.get('/settings')).text(), /href="\/targets">Targets</); assert.match(await (await c.get('/')).text(), /each person against their target/);
    const p = new Client(s.base); await p.login(BDM); const day = await (await p.get('/')).text(); assert.match(day, /Your targets for/); assert.match(day, /Sales won/);
    assert.ok((await p.postJson('/targets/people/save', { month, [`p:sales_won:${b.id}`]: '1' })).status >= 400);
    assert.ok(s.app.db.get("SELECT 1 AS x FROM notifications WHERE employee_id = ? AND title LIKE 'Your sales won target%'", [b.id]));
    const sup = new Client(s.base); await sup.login(SUPPORT_IC); assert.ok(!(await (await sup.get('/')).text()).includes('Your targets for'));
  });
});
