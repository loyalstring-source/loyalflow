// New tickets and tasks reach the right people, and the open page can ask for them without a refresh.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, emp, SUPPORT_LEAD, SUPPORT_IC, HR } from '../helpers.ts';
import { createTicket } from '../../src/modules/desk/service.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });

test('a ticket with no owner alerts the Support lead, not the person who raised it; an owned one alerts its owner', () => {
  const lead = emp(s.app, SUPPORT_LEAD); const ic = emp(s.app, SUPPORT_IC); const hr = emp(s.app, HR);
  const count = (id: string) => s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM notifications WHERE employee_id = ? AND title LIKE '%needs an owner%'", [id])!.n;
  const before = { lead: count(lead.id), ic: count(ic.id), hr: count(hr.id) };
  createTicket(s.app, ic, { subject: 'Scanner will not pair', priority: 'P2' });
  assert.equal(count(lead.id), before.lead + 1, 'the lead is told');
  assert.equal(count(ic.id), before.ic, 'the person who raised it is not told');
  assert.equal(count(hr.id), before.hr, 'other teams are not told');
  const t = createTicket(s.app, lead, { subject: 'Printer jams', priority: 'P3', assigneeId: ic.id });
  assert.ok(s.app.db.get("SELECT 1 FROM notifications WHERE employee_id = ? AND title = ?", [ic.id, `${t.id} assigned to you`]), 'the owner is told');
});

test('the page asks for what is new since the last one it saw', async () => {
  const lead = emp(s.app, SUPPORT_LEAD); const c = new Client(s.base); await c.login(SUPPORT_LEAD);
  const first = await (await c.get('/api/pulse')).json() as { ok: boolean; max: number; items: unknown[] };
  assert.equal(first.ok, true); assert.deepEqual(first.items, [], 'the first ask only sets the starting point');
  createTicket(s.app, emp(s.app, SUPPORT_IC), { subject: 'Labels print blank', priority: 'P1' });
  const next = await (await c.get(`/api/pulse?after=${first.max}`)).json() as { unread: number; items: { title: string; kind: string }[] };
  assert.equal(next.items.length, 1); assert.match(next.items[0].title, /needs an owner/); assert.equal(next.items[0].kind, 'critical');
  assert.ok(next.unread >= 1);
  const again = await (await c.get(`/api/pulse?after=${first.max + 100000}`)).json() as { items: unknown[] };
  assert.deepEqual(again.items, []);
});
