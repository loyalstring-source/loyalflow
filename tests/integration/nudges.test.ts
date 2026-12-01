// Morning summary and the "checked in, nothing started" reminders.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, type TestServer, COO, SUPPORT_IC, SUPPORT_LEAD, emp } from '../helpers.ts';
import { morningSummary, morningFacts, idlePeople, idleNudges, claim } from '../../src/modules/nudges/service.ts';
import { listEmployees } from '../../src/modules/people/model.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
// A Tuesday, 9:30 IST.
const NOW = new Date('2027-03-02T04:00:00Z');
const notes = (id: string, like: string) => s.app.db.all<{ title: string; body: string }>('SELECT title, body FROM notifications WHERE employee_id = ? AND title LIKE ?', [id, like]);
const checkIn = (id: string) => s.app.db.run("INSERT INTO attendance (employee_id, date, check_in, source, status) VALUES (?, ?, ?, 'app', 'present')", [id, localDateString(NOW), NOW.toISOString()]);

describe('morning summary', () => {
  test('a mark is claimed only once', () => { assert.equal(claim(s.app, 't:1'), true); assert.equal(claim(s.app, 't:1'), false); });
  test('counts who is in, on leave and not in, and never invents', () => {
    const ic = emp(s.app, SUPPORT_IC); checkIn(ic.id);
    const all = listEmployees(s.app.db, { status: 'active' });
    const f = morningFacts(s.app, NOW, all, emp(s.app, COO).id);
    assert.equal(f.checkedIn, 1); assert.ok(f.expected >= 30); assert.equal(f.notIn.length + f.onLeave.length + f.checkedIn, f.expected);
    assert.match(f.text, /^In: 1 of /);
  });
  test('goes once a day to executives and heads, not to team members', () => {
    const sent = morningSummary(s.app, NOW); assert.ok(sent >= 2);
    assert.equal(notes(emp(s.app, COO).id, 'This morning:%').length, 1);
    assert.equal(notes(emp(s.app, SUPPORT_IC).id, 'This morning:%').length, 0);
    assert.equal(morningSummary(s.app, NOW), 0, 'a second run the same day sends nothing');
  });
  test('nothing goes out on a Sunday', () => { assert.equal(morningSummary(s.app, new Date('2027-03-07T04:00:00Z')), 0); });
});

describe('checked in with nothing started', () => {
  test('the person is reminded once, then the lead; starting work stops it', () => {
    const ic = emp(s.app, SUPPORT_IC); const eleven = new Date('2027-03-02T05:30:00Z');
    assert.ok(idlePeople(s.app, eleven).some((e) => e.id === ic.id));
    assert.equal(idleNudges(s.app, eleven, 'self'), 1); assert.equal(idleNudges(s.app, eleven, 'self'), 0);
    assert.equal(notes(ic.id, 'You are checked in%').length, 1);
    assert.equal(idleNudges(s.app, eleven, 'lead'), 1);
    const lead = ic.reporting_manager_id!; const n = notes(lead, '%not started any task'); assert.equal(n.length, 1); assert.ok(n[0].body.includes(ic.full_name));
    s.app.db.run("INSERT INTO work_sessions (employee_id, entity_type, entity_id, title, kind, note, started_at) VALUES (?, 'task', 'x', 'Call customer', 'work', '', ?)", [ic.id, eleven.toISOString()]);
    assert.ok(!idlePeople(s.app, eleven).some((e) => e.id === ic.id));
    void SUPPORT_LEAD;
  });
});
