// Places: states, the hotspot map, PIN and Google positions, where field staff were, and Near me.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SUPPORT_IC, SUPPORT_LEAD, DEV_LEAD, SALES_HEAD, emp } from '../helpers.ts';
import * as geo from '../../src/modules/geo/service.ts';
import { stateName, stateOfPin, stateOfCity, STATES } from '../../src/modules/geo/india.ts';
import * as ps from '../../src/modules/presales/service.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer;
before(async () => { s = await startServer(); for (const t of ['lead_events', 'leads', 'lead_batches', 'location_pings']) s.app.db.run(`DELETE FROM ${t}`); s.app.db.run("UPDATE customers SET lat = NULL, lng = NULL, geo_source = ''"); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const PRE1 = 'madhuri.vichare@loyalstring.com'; const today = localDateString(new Date());
const csv = (lines: string[]) => Buffer.from(['Shop,Mobile,City,State,PIN,Area', ...lines].join('\n'));
const checkIn = (id: string) => s.app.db.run("INSERT OR REPLACE INTO attendance (id, employee_id, date, check_in, source, status) VALUES ((SELECT id FROM attendance WHERE employee_id = ? AND date = ?), ?, ?, ?, 'gps', 'present')", [id, today, id, today, new Date().toISOString()]);

describe('states', () => {
  test('a state is recognised however it is typed, from the PIN code, or from a well-known city', () => {
    assert.equal(stateName('orissa'), 'Odisha'); assert.equal(stateName('MH'), 'Maharashtra'); assert.equal(stateName('Tamilnadu'), 'Tamil Nadu'); assert.equal(stateName('Jammu & Kashmir'), 'Jammu and Kashmir'); assert.equal(stateName('Narnia'), '');
    assert.equal(stateOfPin('395003'), 'Gujarat'); assert.equal(stateOfPin('411001'), 'Maharashtra'); assert.equal(stateOfPin('403001'), 'Goa'); assert.equal(stateOfPin('834001'), 'Jharkhand'); assert.equal(stateOfPin('800001'), 'Bihar'); assert.equal(stateOfPin('110001'), 'Delhi'); assert.equal(stateOfPin('12345'), '');
    assert.equal(stateOfCity('surat'), 'Gujarat'); assert.equal(stateOfCity('Nowhere'), '');
    assert.equal(new Set(STATES.map((x) => `${x.col},${x.row}`)).size, STATES.length, 'no two states share a square'); assert.equal(STATES.length, 36);
  });
  test('imported leads get their state; the hotspot counts by state and lists towns; unknown towns are set once', async () => {
    const a = emp(s.app, PRE1);
    ps.importLeads(s.app, a, 'x.csv', csv(['A Jewels,9100000001,Surat,,395003,Zaveri Bazaar', 'B Jewels,9100000002,surat,gujrat,,', 'C Gold,9100000003,Pune,MH,,', 'D Gold,9100000004,Kolhapur,,416002,', 'E Gems,9100000005,Smalltown,,,', 'F Gems,9100000006,Smalltown,,,']));
    const by = Object.fromEntries(ps.listLeads(s.app, { limit: 50 }).map((l) => [l.name, l.state])); assert.equal(by['A Jewels'], 'Gujarat'); assert.equal(by['B Jewels'], 'Gujarat', 'a mistyped state falls back to the town'); assert.equal(by['C Gold'], 'Maharashtra'); assert.equal(by['D Gold'], 'Maharashtra'); assert.equal(by['E Gems'], '');
    const h = geo.hotspots(s.app); const st = (n: string) => h.states.find((x) => x.name === n)!; assert.equal(st('Gujarat').leads, 2); assert.equal(st('Maharashtra').leads, 2); assert.equal(h.unknown, 2); assert.deepEqual(h.unknownCities, [{ city: 'Smalltown', n: 2 }]); assert.equal(h.max, 2);
    assert.deepEqual(geo.places(s.app, 'Maharashtra').filter((p) => p.leads).map((p) => [p.city, p.leads]).sort(), [['Kolhapur', 1], ['Pune', 1]]);
    const c = await login(PRE1); const page = await (await c.get('/presales/map?state=Gujarat')).text(); assert.ok(page.includes('Gujarat: towns') && page.includes('Surat') && page.includes('State not known') && page.includes('Smalltown'));
    const { SHAPES } = await import('../../src/modules/geo/india-shapes.ts'); assert.deepEqual(Object.keys(SHAPES).sort(), STATES.map((x) => x.name).sort(), 'every state has an outline'); assert.equal((page.match(/class="hot-state/g) || []).length, 36);
    assert.equal((await c.postJson('/presales/map/state', { city: 'Smalltown', state: 'Rajasthan' })).status, 200); assert.equal(geo.hotspots(s.app).unknown, 0); assert.equal(geo.hotspots(s.app).states.find((x) => x.name === 'Rajasthan')!.leads, 2);
    assert.equal((await (await login(SUPPORT_IC)).get('/presales/map')).status, 403);
    assert.equal(geo.hotspots(s.app, { ownerId: a.id }).total, 0, 'filters apply');
  });
});

describe('positions', () => {
  test('the PIN list gives a position to records that have a PIN and no position, and never replaces a better one', () => {
    assert.throws(() => geo.loadPins(s.app, 'a,b\n1,2'), /Pincode, Latitude and Longitude/);
    const r = geo.loadPins(s.app, 'CircleName,OfficeName,Pincode,District,StateName,Latitude,Longitude\nGujarat,Surat HO,395003,Surat,GUJARAT,21.19,72.83\nGujarat,Zaveri SO,395003,Surat,GUJARAT,21.21,72.85\nMaharashtra,Kolhapur HO,416002,Kolhapur,MAHARASHTRA,16.70,74.24\nBad,Bad,999999,X,X,NA,NA\nBad,Bad,400001,X,X,95.0,10.0');
    assert.equal(r.pins, 2); assert.equal(geo.pinCount(s.app), 2);
    assert.equal(geo.fillFromPins(s.app), 2); const a = ps.listLeads(s.app, { q: 'A Jewels' })[0]; assert.equal(a.lat, 21.2); assert.equal(a.lng, 72.84); assert.equal(a.geo_source, 'pin');
    geo.learnPosition(s.app, 'leads', a.id, 21.1957, 72.8311); assert.equal(geo.fillFromPins(s.app), 0); assert.equal(ps.getLead(s.app, a.id)!.geo_source, 'visit');
  });
  test('Google lookup runs only with a key, fills what is missing, stops politely on a refused key, and marks what it cannot find', async () => {
    delete process.env.GOOGLE_MAPS_KEY; await assert.rejects(() => geo.googleLookup(s.app), /not switched on/);
    process.env.GOOGLE_MAPS_KEY = 'test-key'; const asked: string[] = []; const real = geo.googleHook.fetch;
    geo.googleHook.fetch = async (url) => { asked.push(url); return url.includes('C%20Gold') ? { status: 'OK', results: [{ geometry: { location: { lat: 18.52, lng: 73.85 } } }] } : url.includes('B%20Jewels') ? { status: 'OK', results: [{ geometry: { location: { lat: 51.5, lng: -0.12 } } }] } : { status: 'ZERO_RESULTS', results: [] }; };
    const r = await geo.googleLookup(s.app, 50); assert.ok(r.looked >= 5); assert.ok(asked.every((u) => u.includes('key=test-key') && u.includes('country:IN')));
    const c = ps.listLeads(s.app, { q: 'C Gold' })[0]; assert.equal(c.lat, 18.52); assert.equal(c.geo_source, 'google');
    const b = ps.listLeads(s.app, { q: 'B Jewels' })[0]; assert.equal(b.lat, null, 'a position outside India is not accepted'); assert.equal(b.geo_source, 'google_none');
    const before = asked.length; await geo.googleLookup(s.app, 50); assert.ok(asked.length - before < r.looked, 'addresses already tried are not asked for again');
    s.app.db.run("UPDATE leads SET geo_source = '' WHERE geo_source = 'google_none'"); geo.googleHook.fetch = async () => ({ status: 'REQUEST_DENIED' }); const d = await geo.googleLookup(s.app, 50); assert.match(d.stopped, /refused the key/); assert.equal(d.found, 0);
    geo.googleHook.fetch = real; delete process.env.GOOGLE_MAPS_KEY;
  });
});

describe('where field staff were', () => {
  test('sales and support are tracked by default; others and executives are not; the leadership can change it', () => {
    assert.equal(geo.isTracked(s.app, emp(s.app, BDM)), true); assert.equal(geo.isTracked(s.app, emp(s.app, SUPPORT_IC)), true); assert.equal(geo.isTracked(s.app, emp(s.app, DEV_LEAD)), false); assert.equal(geo.isTracked(s.app, emp(s.app, COO)), false);
    assert.throws(() => geo.saveTracked(s.app, emp(s.app, BDM), ['SAL']), /leadership/);
    assert.deepEqual(geo.saveTracked(s.app, emp(s.app, COO), ['SAL', 'SUP', 'NOPE']), ['SAL', 'SUP']);
  });
  test('the phone’s own position is kept only after the notice is read, on duty, and not too often', async () => {
    const b = emp(s.app, BDM); const at = (m: number) => new Date(Date.now() + m * 60000); s.app.db.run('DELETE FROM attendance WHERE employee_id = ? AND date = ?', [b.id, today]); s.app.db.run('DELETE FROM tracking_ack');
    const auto = (lat: number, lng: number, m: number, acc = 20) => geo.recordPing(s.app, b, { lat, lng, accuracy: acc, source: 'auto', at: at(m) });
    assert.equal(auto(18.52, 73.85, 0), false, 'not before the notice is read');
    const c = await login(BDM); const home = await (await c.get('/')).text(); assert.ok(home.includes('Your position during working hours') && home.includes('/track/ack'));
    assert.equal((await c.postJson('/track/ack', {})).status, 200); assert.ok(geo.hasAcked(s.app, b.id)); assert.ok(!(await (await c.get('/')).text()).includes('Your position during working hours'));
    assert.equal(auto(18.52, 73.85, 0), false, 'not before check-in'); checkIn(b.id);
    assert.equal(auto(18.52, 73.85, 0), true); assert.equal(auto(18.53, 73.86, 2), false, 'not within four minutes'); assert.equal(auto(18.5201, 73.8501, 6), false, 'standing still is not repeated'); assert.equal(auto(18.56, 73.90, 12), true);
    assert.equal(auto(18.6, 73.95, 20, 5000), false, 'a tower guess is not a position'); assert.equal(auto(0, 0, 30), false);
    s.app.db.run('UPDATE attendance SET check_out = ? WHERE employee_id = ? AND date = ?', [new Date().toISOString(), b.id, today]); assert.equal(auto(18.7, 74.0, 40), false, 'nothing after check-out');
    assert.equal(geo.recordPing(s.app, emp(s.app, DEV_LEAD), { lat: 18.5, lng: 73.8, source: 'checkin' }), false, 'an untracked team leaves no trail at check-in');
    const r = await c.postJson('/track/ping', { lat: 18.8, lng: 74.1, accuracy: 15 }); assert.equal(r.json.kept, false); assert.equal(r.json.on, false);
  });
  test('a visit adds to the trail and teaches the shop’s exact position; the day reads in order with distance', async () => {
    const b = emp(s.app, BDM); const v = ps.logVisit(s.app, b, { name: 'Trail Jewels', city: 'Pune', outcome: 'interested', lat: 18.58, lng: 73.93 }); assert.equal(v.lead.geo_source, 'visit');
    const t = geo.dayTrail(s.app, b.id, today); assert.equal(t.points.length, 3); assert.equal(t.visits, 1); assert.ok(t.km > 5 && t.km < 15); const vp = t.points.find((p) => p.source === 'visit')!; assert.equal(vp.near, 'Trail Jewels'); assert.equal(vp.place, 'Pune'); assert.deepEqual(geo.monthDays(s.app, b.id, today.slice(0, 7)).map((d) => d.day), [today]);
    const own = await login(BDM); const mine = await (await own.get(`/track/${b.id}`)).text(); assert.ok(mine.includes('My trail') && mine.includes('Trail Jewels') && mine.includes('This is what your manager sees'));
    const head = await login(SALES_HEAD); assert.equal((await head.get(`/track/${b.id}?day=${today}`)).status, 200); const team = await (await head.get('/track')).text(); assert.ok(team.includes(b.full_name));
    assert.equal((await (await login(SUPPORT_LEAD)).get(`/track/${b.id}`)).status, 403, 'another team’s lead cannot see it'); assert.equal((await (await login(DEV_LEAD)).get('/track')).status, 403);
    assert.equal((await (await login(COO)).get('/track')).status, 200);
  });
});

describe('near me', () => {
  test('lists customers, own deals and own leads nearest first; the support team sees customers with tickets but no leads', async () => {
    const b = emp(s.app, BDM); const now = new Date().toISOString();
    s.app.db.run("INSERT INTO customers (id, name, city, phone, owner_id, created_at, lat, lng, geo_source) VALUES ('CN1', 'Near Customer', 'Pune', '9000000001', ?, ?, 18.5805, 73.9305, 'visit'), ('CN2', 'Far Customer', 'Pune', '', ?, ?, 18.75, 74.2, 'pin'), ('CN3', 'No Position Customer', 'Pune', '', ?, ?, NULL, NULL, '')", [b.id, now, b.id, now, b.id, now]);
    s.app.db.run("INSERT INTO deals (id, customer_id, title, stage, value, currency, owner_id, stage_since, created_at, updated_at) VALUES ('DN1', 'CN1', 'Tags', 'proposal', 1000, 'INR', ?, ?, ?, ?)", [b.id, now, now, now]);
    const other = ps.addLead(s.app, emp(s.app, PRE1), { phone: '9100000099', name: 'Someone Else Lead', city: 'Pune' }); geo.learnPosition(s.app, 'leads', other.id, 18.5801, 73.9301);
    const r = geo.nearby(s.app, b, 18.58, 73.93, 5); assert.deepEqual(r.items.map((i) => i.name), ['Trail Jewels', 'Near Customer', 'Near Customer']); assert.deepEqual(r.items.map((i) => i.kind), ['lead', 'customer', 'deal']); assert.ok(r.items[1].km! < 0.2);
    assert.equal(r.town, 'Pune'); assert.ok(r.sameTown.some((i) => i.name === 'No Position Customer')); assert.ok(!r.items.some((i) => i.name === 'Someone Else Lead'), 'another person’s lead stays private');
    assert.ok(geo.nearby(s.app, b, 18.58, 73.93, 50).items.some((i) => i.name === 'Far Customer' && !i.exact));
    assert.ok(geo.nearby(s.app, emp(s.app, PRE1), 18.58, 73.93, 5, { allLeads: true }).items.some((i) => i.name === 'Someone Else Lead'));
    const sup = geo.nearby(s.app, emp(s.app, SUPPORT_IC), 18.58, 73.93, 5); assert.deepEqual(sup.items.map((i) => i.kind), ['customer']); assert.ok(sup.items[0].href.startsWith('/desk'));
    assert.throws(() => geo.nearby(s.app, emp(s.app, DEV_LEAD), 18.58, 73.93), /sales and support/); assert.throws(() => geo.nearby(s.app, b, 0, 0), /could not be read/);
    const c = await login(BDM); assert.equal((await c.get('/near')).status, 200); const list = await (await c.get('/near/list?lat=18.58&lng=73.93&r=5')).text(); assert.ok(list.includes('Near Customer') && list.includes('google.com/maps/dir') && list.includes('tel:+919000000001') && list.includes('Also in Pune'));
    assert.equal((await (await login(DEV_LEAD)).get('/near')).status, 403);
  });
  test('a customer’s place can be edited, and "I am here" saves the exact spot', async () => {
    const c = await login(BDM); assert.equal((await c.get('/customers/CN3/place')).status, 200);
    assert.equal((await c.postJson('/customers/CN3/place', { city: '' })).status, 400);
    assert.equal((await c.postJson('/customers/CN3/place', { city: 'Kolhapur', area: 'Gujari', pincode: '416002', here: true, lat: 16.7, lng: 74.24 })).status, 200);
    const row = s.app.db.get<{ city: string; state: string; lat: number; geo_source: string }>("SELECT city, state, lat, geo_source FROM customers WHERE id = 'CN3'")!; assert.deepEqual([row.city, row.state, row.lat, row.geo_source], ['Kolhapur', 'Maharashtra', 16.7, 'visit']);
    assert.equal(geo.hotspots(s.app).states.find((x) => x.name === 'Maharashtra')!.customers >= 1, true);
  });
});
