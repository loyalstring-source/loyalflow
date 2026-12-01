// The Wins wall: deals won, everything-done days, birthdays, anniversaries, and congratulating.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SUPPORT_IC, SUPPORT_LEAD, DEV_LEAD, emp } from '../helpers.ts';
import { buildWall, cheer, announceDeal } from '../../src/modules/wins/service.ts';
import { localDateString, addDays } from '../../src/lib/time.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const today = localDateString(new Date()); const yday = localDateString(addDays(new Date(), -1));
const item = (empId: string, dept: string, day: string, status: string, n: number) => s.app.db.run("INSERT INTO dsr_items (id, department_id, day, employee_id, kind, title, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'task', ?, ?, ?, ?, ?)", [`W${empId}${day}${n}`, dept, day, empId, `Task ${n}`, status, empId, new Date().toISOString(), new Date().toISOString()]);

describe('wins wall', () => {
  test('everyone can open it, and an empty wall says so without inventing anything', async () => {
    s.app.db.run('UPDATE employees SET date_of_birth = NULL, join_date = NULL'); s.app.db.run("UPDATE deals SET won_at = '2020-01-01T00:00:00Z' WHERE stage = 'won'"); s.app.db.run('DELETE FROM dsr_items');
    const ic = await login(SUPPORT_IC); const res = await ic.get('/wins'); assert.equal(res.status, 200);
    const page = await res.text(); assert.ok(page.includes('No deals closed in the last 14 days') && page.includes('Nothing to celebrate just yet'));
    const w = buildWall(s.app, emp(s.app, SUPPORT_IC)); assert.equal(w.deals.length + w.full.length + w.people.length, 0); assert.equal(w.latestKey, '');
  });
  test('only people whose every planned task was confirmed Done are shown, with a streak', () => {
    const a = emp(s.app, SUPPORT_IC); const b = emp(s.app, DEV_LEAD); const d2 = localDateString(addDays(new Date(), -2));
    item(a.id, a.department_id, yday, 'done', 1); item(a.id, a.department_id, yday, 'done', 2); item(a.id, a.department_id, d2, 'done', 1);
    item(b.id, b.department_id, yday, 'done', 1); item(b.id, b.department_id, yday, 'partial', 2);
    const w = buildWall(s.app, emp(s.app, COO)); assert.equal(w.fullDay, yday);
    assert.deepEqual(w.full.map((x) => x.employeeId), [a.id]); assert.match(w.full[0].headline, /all 2 planned tasks/); assert.equal(w.full[0].detail, '2 days in a row');
  });
  test('a deal won shows without its amount and the company is told', async () => {
    const bdm = emp(s.app, BDM); const cust = s.app.db.get<{ id: string; name: string }>('SELECT id, name FROM customers LIMIT 1') || (() => { s.app.db.run("INSERT INTO customers (id, name, owner_id, created_at) VALUES ('CW1', 'Shree Jewellers', ?, ?)", [bdm.id, new Date().toISOString()]); return { id: 'CW1', name: 'Shree Jewellers' }; })();
    const now = new Date().toISOString();
    s.app.db.run("INSERT INTO deals (id, customer_id, title, stage, value, currency, owner_id, stage_since, won_at, created_at, updated_at) VALUES ('DW1', ?, 'RFID kit', 'won', 987654, 'INR', ?, ?, ?, ?, ?)", [cust.id, bdm.id, now, now, now, now]);
    const n = announceDeal(s.app, bdm, cust.name); assert.ok(n >= 30);
    const note = s.app.db.get<{ title: string; body: string }>('SELECT title, body FROM notifications WHERE employee_id = ? ORDER BY rowid DESC LIMIT 1', [emp(s.app, SUPPORT_IC).id])!;
    assert.match(note.title, /Deal won/); assert.ok(!/987|₹|INR/.test(note.title + note.body));
    const ic = await login(SUPPORT_IC); const page = await (await ic.get('/wins')).text();
    assert.ok(page.includes(`Closed a deal with ${cust.name}`) && page.includes(bdm.full_name)); assert.ok(!page.includes('987654') && !page.includes('9,87,654'), 'no amount on a company-wide page');
    const home = await (await ic.get('/')).text(); assert.ok(home.includes('wins-strip') && home.includes('data-win-key="deal:DW1'));
  });
  test('birthdays show the day only, anniversaries count the years', () => {
    const a = emp(s.app, SUPPORT_LEAD); const soon = localDateString(addDays(new Date(), 3));
    s.app.db.run('UPDATE employees SET date_of_birth = ?, join_date = ? WHERE id = ?', [`1990-${today.slice(5)}`, `${Number(today.slice(0, 4)) - 3}-${today.slice(5)}`, a.id]);
    s.app.db.run('UPDATE employees SET date_of_birth = ? WHERE id = ?', [`1992-${soon.slice(5)}`, emp(s.app, DEV_LEAD).id]);
    const w = buildWall(s.app, emp(s.app, COO));
    assert.deepEqual(w.people.map((p) => p.kind).sort(), ['anniversary', 'birthday']); assert.ok(w.people.some((p) => p.headline === '3 years at Loyal String'));
    assert.ok(!JSON.stringify(w).includes('1990'), 'the year of birth never leaves the server');
    assert.ok(w.upcoming.some((u) => u.kind === 'birthday' && u.day === soon));
  });
  test('congratulating works once, tells the person, and not for your own win', async () => {
    const ic = await login(SUPPORT_IC); const bdm = emp(s.app, BDM);
    const r1 = await ic.postJson('/wins/cheer', { key: 'deal:DW1' }); assert.equal(r1.status, 200); assert.equal(r1.json.cheers, 1);
    const r2 = await ic.postJson('/wins/cheer', { key: 'deal:DW1' }); assert.equal(r2.json.cheers, 1, 'a second click does not count twice');
    assert.equal(s.app.db.all('SELECT 1 FROM notifications WHERE employee_id = ? AND title LIKE ?', [bdm.id, '%congratulated you']).length, 1);
    assert.throws(() => cheer(s.app, bdm, 'deal:DW1'), /yours/);
    assert.equal((await ic.postJson('/wins/cheer', { key: 'deal:NOPE' })).status, 404);
    const w = buildWall(s.app, emp(s.app, SUPPORT_IC)); assert.ok(w.deals[0].cheered && w.deals[0].cheeredBy.length === 1);
  });
});
