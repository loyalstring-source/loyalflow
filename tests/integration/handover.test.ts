// Handing over a person's open work in one step.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SUPPORT_IC, emp } from '../helpers.ts';
import { openWorkOf, handOver } from '../../src/modules/people/handover.ts';

let s: TestServer;
before(async () => { s = await startServer({ demo: true }); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };

describe('hand over work', () => {
  test('only People administrators can open or use it', async () => {
    const ic = await login(SUPPORT_IC); const bdm = emp(s.app, BDM);
    assert.equal((await ic.get(`/people/${bdm.id}/handover`)).status, 403);
    assert.equal((await ic.postJson(`/people/${bdm.id}/handover`, { all: emp(s.app, COO).id })).status, 403);
    assert.throws(() => handOver(s.app, emp(s.app, SUPPORT_IC), bdm.id, { deals: emp(s.app, COO).id }), /administrators/);
  });
  test('the profile shows the card and the form lists what is open', async () => {
    const coo = await login(COO); const bdm = emp(s.app, BDM);
    const lines = openWorkOf(s.app, bdm.id); assert.ok(lines.find((l) => l.kind.key === 'deals'), 'the demo BDM has open deals');
    const page = await (await coo.get(`/people/${bdm.id}`)).text(); assert.ok(page.includes('Hand over work'));
    const form = await (await coo.get(`/people/${bdm.id}/handover`)).text(); assert.ok(form.includes('Open deals') && form.includes('Give everything to'));
  });
  test('open work moves, closed work stays, the new owner is told and it is audited', async () => {
    const coo = await login(COO); const bdm = emp(s.app, BDM); const to = emp(s.app, 'muruganandam.k@loyalstring.com');
    const openDeals = s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM deals WHERE owner_id = ? AND stage NOT IN ('won','lost')", [bdm.id])!.n;
    const closed = s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM deals WHERE owner_id = ? AND stage IN ('won','lost')", [bdm.id])!.n;
    const customers = s.app.db.get<{ n: number }>('SELECT count(*) AS n FROM customers WHERE owner_id = ?', [bdm.id])!.n;
    const toBefore = s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM deals WHERE owner_id = ? AND stage NOT IN ('won','lost')", [to.id])!.n;
    const res = await coo.postJson(`/people/${bdm.id}/handover`, { all: to.id, to_customers: 'keep', note: 'Quotes are in the shared drive' });
    assert.equal(res.status, 200); assert.match(res.json.toast.title, /handed over/);
    assert.equal(s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM deals WHERE owner_id = ? AND stage NOT IN ('won','lost')", [bdm.id])!.n, 0);
    assert.equal(s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM deals WHERE owner_id = ? AND stage NOT IN ('won','lost')", [to.id])!.n, toBefore + openDeals);
    assert.equal(s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM deals WHERE owner_id = ? AND stage IN ('won','lost')", [bdm.id])!.n, closed, 'closed deals stay');
    assert.equal(s.app.db.get<{ n: number }>('SELECT count(*) AS n FROM customers WHERE owner_id = ?', [bdm.id])!.n, customers, '"Leave with" is respected');
    const note = s.app.db.get<{ title: string; body: string }>('SELECT title, body FROM notifications WHERE employee_id = ? ORDER BY rowid DESC LIMIT 1', [to.id])!;
    assert.match(note.title, /work is now yours/); assert.match(note.body, /shared drive/);
    assert.ok(s.app.db.get("SELECT 1 FROM audit_log WHERE entity = 'employee' AND entity_id = ? AND action = 'work.handed_over'", [bdm.id]));
    assert.equal(openWorkOf(s.app, bdm.id).filter((l) => l.kind.key !== 'customers').length, 0);
  });
  test('refuses a missing choice, the same person, and an inactive new owner', async () => {
    const coo = await login(COO); const ic = emp(s.app, SUPPORT_IC); const me = emp(s.app, COO);
    assert.equal((await coo.postJson(`/people/${ic.id}/handover`, {})).status, 400);
    assert.throws(() => handOver(s.app, me, ic.id, { tickets: ic.id }), /someone other/);
    s.app.db.run("UPDATE employees SET status = 'inactive' WHERE id = 'LS999'");
    assert.throws(() => handOver(s.app, me, ic.id, { tickets: 'LS999' }), /not active/);
    s.app.db.run("UPDATE employees SET status = 'active' WHERE id = 'LS999'");
  });
});
