// Travel plans, the map of where people are and plan to be, and travel money: verified first, then approved by the COO or CEO.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, CEO, BDM, SUPPORT_IC, SALES_HEAD, DEV_LEAD, emp } from '../helpers.ts';
import * as trips from '../../src/modules/geo/trips.ts';
import * as geo from '../../src/modules/geo/service.ts';
import { onMap } from '../../src/modules/geo/india.ts';
import { MAP_W, MAP_H } from '../../src/modules/geo/india-shapes.ts';
import { submitClaim, getClaim, travelVerifier, saveTravelVerifier, sharedTravelApprovals, statusText } from '../../src/modules/money/service.ts';
import { decideTask, getTask, payloadOf } from '../../src/modules/tasks/service.ts';
import { localDateString, addDays } from '../../src/lib/time.ts';

let s: TestServer;
before(async () => { s = await startServer(); for (const t of ['trip_stops', 'trips', 'location_pings', 'notifications']) s.app.db.run(`DELETE FROM ${t}`); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const RUDRAT = 'rudrat.dey@loyalstring.com'; const today = localDateString(new Date()); const d = (n: number) => localDateString(addDays(new Date(), n));
const notes = (id: string, like: string) => s.app.db.all<{ title: string }>('SELECT title FROM notifications WHERE employee_id = ? AND title LIKE ?', [id, like]).length;

describe('travel money', () => {
  test('Rudrat is the verifier unless the COO or CEO chooses someone else', () => {
    assert.equal(travelVerifier(s.app), emp(s.app, RUDRAT).id);
    assert.throws(() => saveTravelVerifier(s.app, emp(s.app, BDM), emp(s.app, BDM).id), /COO or CEO/);
  });
  test('a travel claim goes to Rudrat first; it is not approved until the COO or CEO approves; Accounts hears only then', () => {
    const b = emp(s.app, BDM); const r = emp(s.app, RUDRAT); const coo = emp(s.app, COO); const ceo = emp(s.app, CEO);
    const c = submitClaim(s.app, b, { category: 'Travel', amount: 4200, description: 'Train to Surat and back' });
    assert.equal(c.verify_status, 'waiting'); assert.equal(c.status, 'pending'); assert.equal(statusText(c).text, 'Waiting to be verified');
    const t1 = getTask(s.app, c.task_id!)!; assert.equal(t1.assignee_id, r.id); assert.match(t1.title, /^Verify: /); assert.equal(payloadOf<{ travelStep: string }>(t1).travelStep, 'verify');
    assert.throws(() => decideTask(s.app, emp(s.app, SALES_HEAD), t1.id, 'approved'), /assigned to someone else/, 'the manager cannot approve travel money');
    decideTask(s.app, r, t1.id, 'approved', 'Tickets match');
    const c2 = getClaim(s.app, c.id)!; assert.equal(c2.status, 'pending', 'verified is not approved'); assert.equal(c2.verify_status, 'verified'); assert.equal(c2.verified_by, r.id); assert.equal(c2.verify_note, 'Tickets match'); assert.equal(statusText(c2).text, 'Verified, with the COO or CEO');
    assert.equal(s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM expense_ledger WHERE expense_id = ?", [c.id])!.n, 0, 'nothing is owed yet');
    const t2 = getTask(s.app, c2.task_id!)!; assert.notEqual(t2.id, t1.id); assert.equal(t2.assignee_id, coo.id); assert.equal(t2.status, 'open'); assert.match(t2.details, /Verified by Rudrat/);
    assert.deepEqual(sharedTravelApprovals(s.app, ceo), [t2.id], 'the CEO sees it too'); assert.deepEqual(sharedTravelApprovals(s.app, coo), []); assert.deepEqual(sharedTravelApprovals(s.app, r), []);
    assert.ok(notes(b.id, 'Verified, now with the COO or CEO%') === 1); assert.ok(notes(ceo.id, 'Travel approval needed%') >= 1);
    assert.throws(() => decideTask(s.app, r, t2.id, 'approved'), /assigned to someone else/, 'the verifier cannot give the final approval');
    decideTask(s.app, ceo, t2.id, 'approved');
    const c3 = getClaim(s.app, c.id)!; assert.equal(c3.status, 'approved'); assert.equal(s.app.db.get<{ n: number }>("SELECT count(*) AS n FROM expense_ledger WHERE expense_id = ? AND type = 'claim_approved'", [c.id])!.n, 1);
  });
  test('an advance for travel follows the same two steps; a decline at verification ends it; other categories are unchanged', () => {
    const b = emp(s.app, BDM); const r = emp(s.app, RUDRAT);
    const adv = submitClaim(s.app, b, { kind: 'advance', category: 'Fuel', amount: 3000, description: 'Fuel for the Nashik week' }); assert.equal(adv.verify_status, 'waiting');
    decideTask(s.app, r, adv.task_id!, 'declined', 'Trip not in the plan'); const a2 = getClaim(s.app, adv.id)!; assert.equal(a2.status, 'declined'); assert.equal(a2.verify_status, 'declined');
    const other = submitClaim(s.app, b, { category: 'Courier', amount: 300, description: 'Sample tags to a customer' }); assert.equal(other.verify_status, ''); assert.notEqual(getTask(s.app, other.task_id!)!.assignee_id, r.id);
  });
  test('the COO can decide at once; the verifier’s own travel and the COO’s own travel skip to the right person', () => {
    const b = emp(s.app, BDM); const r = emp(s.app, RUDRAT); const coo = emp(s.app, COO); const ceo = emp(s.app, CEO);
    const c = submitClaim(s.app, b, { category: 'Travel', amount: 900, description: 'Cab to the exhibition' }); decideTask(s.app, coo, c.task_id!, 'approved'); const c2 = getClaim(s.app, c.id)!; assert.equal(c2.status, 'approved'); assert.equal(c2.verify_status, 'skipped');
    const own = submitClaim(s.app, r, { category: 'Travel', amount: 500, description: 'Bus to the client' }); assert.equal(own.verify_status, 'skipped'); assert.equal(getTask(s.app, own.task_id!)!.assignee_id, coo.id);
    const mine = submitClaim(s.app, coo, { category: 'Travel', amount: 8000, description: 'Flight to Hyderabad' }); assert.equal(getTask(s.app, mine.task_id!)!.assignee_id, ceo.id);
    // Support and Pre-sales are verified as well: Rudrat checks, then the COO or CEO approves.
    for (const who of [SUPPORT_IC, 'madhuri.vichare@loyalstring.com']) {
      const sup = submitClaim(s.app, emp(s.app, who), { category: 'Travel', amount: 1200, description: 'Cab to the customer site' }); assert.equal(sup.verify_status, 'waiting'); assert.equal(getTask(s.app, sup.task_id!)!.assignee_id, r.id);
      decideTask(s.app, r, sup.task_id!, 'approved'); const mid = getClaim(s.app, sup.id)!; assert.equal(mid.status, 'pending'); assert.equal(mid.verify_status, 'verified'); assert.equal(getTask(s.app, mid.task_id!)!.assignee_id, coo.id);
      decideTask(s.app, ceo, mid.task_id!, 'approved'); assert.equal(getClaim(s.app, sup.id)!.status, 'approved');
    }
    // Other teams are not verified: a developer's travel goes straight to the COO or CEO.
    const dev = submitClaim(s.app, emp(s.app, DEV_LEAD), { category: 'Travel', amount: 600, description: 'Cab to the client office' }); assert.equal(dev.verify_status, 'skipped'); assert.equal(statusText(dev).text, 'With the COO or CEO');
    saveTravelVerifier(s.app, coo, ''); const none = submitClaim(s.app, b, { category: 'Fuel', amount: 700, description: 'Fuel, local visits' }); assert.equal(none.verify_status, 'skipped'); saveTravelVerifier(s.app, coo, r.id);
  });
  test('the pages show it: Rudrat’s approvals, the CEO’s approvals, and the claim page', async () => {
    const b = emp(s.app, BDM); const c = submitClaim(s.app, b, { category: 'Travel', amount: 1500, description: 'Bus to Kolhapur' });
    const rud = await login(RUDRAT); assert.ok((await (await rud.get('/approvals')).text()).includes('Bus to Kolhapur') || (await (await rud.get('/approvals')).text()).includes('Verify:'));
    const res = await rud.postJson(`/tasks/${c.task_id}/decide`, { decision: 'approved', note: 'Checked' }); assert.equal(res.status, 200);
    const ceo = await login(CEO); const list = await (await ceo.get('/approvals')).text(); assert.ok(list.includes('1,500'), 'the CEO finds the travel request although it is assigned to the COO');
    const page = await (await (await login(BDM)).get(`/money/${c.id}`)).text(); assert.ok(page.includes('Verified by Rudrat') && page.includes('Waiting for the COO or CEO'));
  });
});

describe('travel plans and the map', () => {
  test('a plan needs days, a purpose and a place; the manager is told; an advance can be tied to it', async () => {
    const b = emp(s.app, BDM);
    assert.throws(() => trips.addTrip(s.app, b, { from: d(3), to: d(1), purpose: 'Demos', stops: [{ city: 'Surat' }] }), /before the first day/);
    assert.throws(() => trips.addTrip(s.app, b, { from: d(1), to: d(3), purpose: 'Demos', stops: [] }), /at least one place/);
    assert.throws(() => trips.addTrip(s.app, b, { from: d(-5), to: d(-2), purpose: 'Demos', stops: [{ city: 'Surat' }] }), /already over/);
    assert.throws(() => trips.addTrip(s.app, b, { from: d(1), to: d(3), purpose: 'Demos', stops: [{ city: 'Surat', from: d(1), to: d(9) }] }), /outside the trip/);
    assert.throws(() => trips.addTrip(s.app, emp(s.app, DEV_LEAD), { from: d(1), to: d(3), purpose: 'Demos', stops: [{ city: 'Surat' }] }), /sales and support/);
    const t = trips.addTrip(s.app, b, { from: d(1), to: d(3), purpose: 'Demos for three jewellers', mode: 'Train', estCost: 6000, stops: [{ city: 'surat', from: d(1), to: d(2) }, { city: 'Ahmedabad', from: d(3) }] });
    assert.deepEqual(t.stops.map((x) => [x.city, x.state, x.from_date, x.to_date]), [['Surat', 'Gujarat', d(1), d(2)], ['Ahmedabad', 'Gujarat', d(3), d(3)]]); assert.equal(notes(b.reporting_manager_id!, `${b.full_name} plans to travel%`), 1);
    const adv = submitClaim(s.app, b, { kind: 'advance', category: 'Other', amount: 5000, description: 'Advance for the Gujarat trip', tripId: t.id }); assert.equal(adv.trip_id, t.id); assert.equal(adv.verify_status, 'waiting', 'money for a trip is travel money whatever the category');
    assert.equal(trips.getTrip(s.app, t.id)!.money.length, 1);
    const c = await login(BDM); const page = await (await c.get('/trips')).text(); assert.ok(page.includes('Surat → Ahmedabad') && page.includes('Ask for an advance') && page.includes('waiting to be verified'));
    const m = await (await c.get(`/money/new?kind=advance&trip=${t.id}`)).text(); assert.ok(m.includes(`value="${t.id}"`) && m.includes('For the trip'));
    assert.equal((await c.get('/trips/new')).status, 200);
    const r = await c.postJson('/trips', { from: d(10), to: d(11), purpose: 'Installation at a customer', city_0: 'Nashik' }); assert.equal(r.status, 200); assert.equal(trips.myTrips(s.app, b.id).length, 2);
  });
  test('where people are today and where they plan to be on a later day, on the map and in the table', async () => {
    const b = emp(s.app, BDM); const coo = emp(s.app, COO);
    geo.recordPing(s.app, b, { lat: 18.52, lng: 73.86, source: 'checkin' });
    const now = trips.whereabouts(s.app, coo, today).find((w) => w.e.id === b.id)!; assert.ok(now.seen && now.seen.lat === 18.52); assert.equal(now.plan, null);
    const later = trips.whereabouts(s.app, coo, d(2)).find((w) => w.e.id === b.id)!; assert.equal(later.seen, null); assert.equal(later.plan!.city, 'Surat'); assert.equal(trips.whereabouts(s.app, coo, d(3)).find((w) => w.e.id === b.id)!.plan!.city, 'Ahmedabad');
    const p = onMap(18.52, 73.86); assert.ok(p.x > 0 && p.x < MAP_W && p.y > 0 && p.y < MAP_H); assert.ok(onMap(28.6, 77.2).y < p.y && onMap(13.08, 80.27).x > p.x, 'Delhi is north of Pune, Chennai is east of it');
    const c = await login(COO); const t = await (await c.get('/track')).text(); assert.ok(t.includes('who-seen') && t.includes(b.full_name) && t.includes('Travel in the next 14 days') && t.includes('Surat → Ahmedabad'));
    const f = await (await c.get(`/track?day=${d(2)}`)).text(); assert.ok(f.includes('where they plan to be') && f.includes('who-plan') && f.includes('<b>Surat</b>'));
    const head = await login(SALES_HEAD); assert.ok((await (await head.get('/trips')).text()).includes(b.full_name)); assert.equal((await (await login(SUPPORT_IC)).get('/track')).status, 303);
  });
  test('a plan can be cancelled with a reason by the person or their manager, and then leaves the map', () => {
    const b = emp(s.app, BDM); const t = trips.myTrips(s.app, b.id).find((x) => x.stops[0].city === 'Surat')!;
    assert.throws(() => trips.cancelTrip(s.app, emp(s.app, SUPPORT_IC), t.id, 'No'), /your own plan/); assert.throws(() => trips.cancelTrip(s.app, b, t.id, ''), /why/);
    assert.equal(trips.cancelTrip(s.app, emp(s.app, SALES_HEAD), t.id, 'Customer postponed').status, 'cancelled'); assert.equal(trips.whereabouts(s.app, emp(s.app, COO), d(2)).find((w) => w.e.id === b.id)!.plan, null);
  });
});
