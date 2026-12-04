// Punching from LoyalFlow with a photo and the position, office fences, and "Work onsite" or "Remote".
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, emp, HR, COO, SUPPORT_LEAD, SUPPORT_IC, BDM } from '../helpers.ts';
import * as pn from '../../src/modules/hr/punch.ts';
import { saveRules, rebuildDay } from '../../src/modules/hr/attendance-rules.ts';
import { monthSheet } from '../../src/modules/hr/attendance.ts';
import { localDateString } from '../../src/lib/time.ts';

let s: TestServer;
const PHOTO = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(900, 9)]).toString('base64')}`;
const HO = { lat: 18.5204, lng: 73.8567 };
before(async () => { s = await startServer(); s.app.db.run('DELETE FROM attendance'); });
after(async () => { await s.close(); });

describe('office fences', () => {
  test('HR sets an office position; a pasted pair of numbers is split; a bad one is refused', () => {
    const hr = emp(s.app, HR); const ho = pn.offices(s.app)[0];
    assert.equal(pn.placeOf(s.app, HO.lat, HO.lng, 10).mode, '', 'with no fence set, a punch is neither onsite nor remote');
    assert.throws(() => pn.saveOffice(s.app, emp(s.app, SUPPORT_IC), { id: ho.id, name: ho.name, lat: '18.5', lng: '73.8', radius: 150 }), /Only HR/);
    assert.throws(() => pn.saveOffice(s.app, hr, { id: ho.id, name: ho.name, lat: '18.5', lng: '', radius: 150 }), /both numbers/); assert.throws(() => pn.saveOffice(s.app, hr, { id: ho.id, name: ho.name, lat: '0', lng: '0', radius: 150 }), /does not look right/);
    assert.throws(() => pn.saveOffice(s.app, hr, { id: ho.id, name: ho.name, lat: '18.5', lng: '73.8', radius: 5 }), /30 to 2,000/);
    const saved = pn.saveOffice(s.app, hr, { id: ho.id, name: ho.name, lat: '18.5204, 73.8567', lng: '', radius: 150 }); assert.equal(saved.lat, 18.5204); assert.equal(saved.lng, 73.8567);
    const branch = pn.saveOffice(s.app, hr, { name: 'Mumbai office', city: 'Mumbai', lat: '19.0760', lng: '72.8777', radius: 200 }); assert.ok(branch.id); assert.equal(pn.fenced(s.app).length, 2);
  });
  test('inside the fence is onsite, outside is remote, and a vague position cannot pass as the office', () => {
    assert.equal(pn.metres(18.5204, 73.8567, 18.5204, 73.8567), 0); const d = pn.metres(18.5204, 73.8567, 18.5213, 73.8567); assert.ok(d > 95 && d < 105, `about 100 m, got ${d}`);
    assert.equal(pn.placeOf(s.app, 18.5213, 73.8567, 10).mode, 'onsite'); assert.equal(pn.placeOf(s.app, 18.5222, 73.8567, 10).mode, 'remote', '200 m away with a good fix');
    assert.equal(pn.placeOf(s.app, 18.5222, 73.8567, 80).mode, 'onsite', '200 m away but the fix is only good to 80 m, so the circle touches the fence');
    assert.equal(pn.placeOf(s.app, 18.5240, 73.8567, 5000).mode, 'remote', '400 m away: a very poor fix is given at most 100 m of benefit');
    const far = pn.placeOf(s.app, 19.0761, 72.8778, 15); assert.equal(far.mode, 'onsite'); assert.equal(far.siteName, 'Mumbai office');
  });
});

describe('punching from LoyalFlow', () => {
  test('a photo and the position are both needed; inside the office the day is Work onsite', () => {
    const e = emp(s.app, SUPPORT_IC); const today = localDateString(new Date());
    assert.throws(() => pn.punch(s.app, e, 'in', { photo: PHOTO }), /location is needed/); assert.throws(() => pn.punch(s.app, e, 'in', { ...HO }), /photo is needed/);
    assert.throws(() => pn.punch(s.app, e, 'in', { ...HO, photo: 'data:image/jpeg;base64,aGVsbG8=' }), /did not come through/); assert.throws(() => pn.punch(s.app, e, 'out', { ...HO, photo: PHOTO }), /Punch in first/);
    const r = pn.punch(s.app, e, 'in', { ...HO, accuracy: 12, photo: PHOTO }); assert.equal(r.place.mode, 'onsite'); assert.equal(r.already, false);
    assert.equal(pn.punch(s.app, e, 'in', { ...HO, photo: PHOTO }).already, true);
    const d = pn.punchDetail(s.app, e, e.id, today); assert.equal(d.work_mode, 'onsite'); assert.equal(d.in_mode, 'onsite'); assert.ok(d.in_photo.endsWith('-in.jpg')); assert.equal(d.in_lat, HO.lat);
    assert.ok(pn.punchPhoto(s.app, e, e.id, today, 'in').buf.length > 500);
    const out = pn.punch(s.app, e, 'out', { lat: 18.60, lng: 73.90, accuracy: 20, photo: PHOTO }); assert.equal(out.place.mode, 'remote');
    const after = pn.punchDetail(s.app, e, e.id, today); assert.equal(after.out_mode, 'remote'); assert.equal(after.work_mode, 'onsite', 'the day is counted by where it started'); assert.ok(after.out_dist! > 5000);
    const row = monthSheet(s.app, e, today.slice(0, 7)).rows.find((x) => x.date === today)!; assert.equal(row.mode, 'onsite'); assert.equal(row.photo, true);
  });
  test('outside every office the day is Remote; who can see a punch; the machine always counts as onsite', () => {
    const e = emp(s.app, BDM); const today = localDateString(new Date()); const r = pn.punch(s.app, e, 'in', { lat: 18.75, lng: 73.40, accuracy: 30, photo: PHOTO }); assert.equal(r.place.mode, 'remote');
    assert.equal(pn.punchDetail(s.app, emp(s.app, HR), e.id, today).work_mode, 'remote'); assert.equal(pn.punchDetail(s.app, emp(s.app, COO), e.id, today).work_mode, 'remote');
    assert.throws(() => pn.punchDetail(s.app, emp(s.app, SUPPORT_IC), e.id, today), /not open to you/); assert.throws(() => pn.punchPhoto(s.app, emp(s.app, SUPPORT_LEAD), e.id, today, 'in'), /not open to you/);
    assert.ok(pn.canSeePunch(s.app, emp(s.app, SUPPORT_LEAD), emp(s.app, SUPPORT_IC).id), 'a manager sees their own people');
    const lead = emp(s.app, SUPPORT_LEAD); s.app.db.run("INSERT INTO punches (employee_id, pin, device_sn, at, local_date, local_time, created_at) VALUES (?, '1', 'T', ?, ?, '09:05', ?)", [lead.id, new Date().toISOString(), today, new Date().toISOString()]);
    rebuildDay(s.app, lead.id, today); assert.equal(s.app.db.get<{ work_mode: string; source: string }>('SELECT work_mode, source FROM attendance WHERE employee_id = ? AND date = ?', [lead.id, today])!.work_mode, 'onsite');
  });
  test('HR can switch the photo off; old photos are deleted but the punch stays', () => {
    const hr = emp(s.app, HR); const e = emp(s.app, COO); const today = localDateString(new Date());
    assert.throws(() => saveRules(s.app, emp(s.app, BDM), { punchPhoto: false }), /Only HR/); saveRules(s.app, hr, { punchPhoto: false });
    assert.equal(pn.punch(s.app, e, 'in', { ...HO, accuracy: 10 }).place.mode, 'onsite'); saveRules(s.app, hr, { punchPhoto: true, photoKeepDays: 30 });
    assert.equal(pn.clearOldPhotos(s.app, new Date()), 0, 'today\'s photos are kept'); const n = pn.clearOldPhotos(s.app, new Date(Date.now() + 40 * 86_400_000)); assert.ok(n >= 3, `photos older than 30 days go, ${n} deleted`);
    assert.throws(() => pn.punchPhoto(s.app, emp(s.app, SUPPORT_IC), emp(s.app, SUPPORT_IC).id, today, 'in'), /not kept any more/); assert.equal(pn.punchDetail(s.app, emp(s.app, SUPPORT_IC), emp(s.app, SUPPORT_IC).id, today).work_mode, 'onsite');
  });
  test('the pages: the punch window, the detail with the photo, office locations for HR only', async () => {
    const c = new Client(s.base); await c.login(BDM); const today = localDateString(new Date()); const me = emp(s.app, BDM);
    let t = await (await c.get('/attendance/punch?kind=out')).text(); assert.ok(t.includes('Take photo and punch out') && t.includes('data-camera') && t.includes('data-gps="required"'));
    let r = await c.postJson('/attendance/check-out', { lat: 18.75, lng: 73.40 }); assert.equal(r.status, 400); assert.match(JSON.stringify(r.json), /photo is needed/);
    r = await c.postJson('/attendance/check-out', { lat: 18.75, lng: 73.40, accuracy: 25, photo: PHOTO }); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.match(JSON.stringify(r.json), /Remote: outside the office/);
    t = await (await c.get(`/attendance/punch-detail/${me.id}/${today}`)).text(); assert.ok(t.includes('Remote') && t.includes('from the nearest office') && t.includes(`/attendance/punch-photo/${me.id}/${today}/out`));
    assert.equal((await c.get(`/attendance/punch-photo/${me.id}/${today}/out`)).status, 200); assert.equal((await c.get('/attendance/offices')).status, 403);
    assert.ok((await (await c.get('/attendance')).text()).includes('Remote')); assert.ok((await (await c.get('/')).text()).includes('Remote'));
    const h = new Client(s.base); await h.login(HR); t = await (await h.get('/attendance/offices')).text(); assert.ok(t.includes('Office locations') && t.includes('Mumbai office') && t.includes('Use where I am now'));
    r = await h.postJson('/attendance/offices', { name: 'Kolhapur office', lat: '16.7050, 74.2433', radius: '120' }); assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(pn.fenced(s.app).length, 3);
  });
});

describe('reports for management', () => {
  test('onsite and remote, the register, miss-punch, violations, headcount, policies, performance, and pay reports', async () => {
    const { runReport, getReport, reportsFor } = await import('../../src/modules/reports/engine.ts'); const { buildRun } = await import('../../src/modules/hr/payroll.ts'); const { requestRegularisation } = await import('../../src/modules/hr/attendance.ts');
    const coo = emp(s.app, COO); const today = localDateString(new Date()); const month = today.slice(0, 7);
    const run = (key: string, who = coo, q: Record<string, string> = {}) => runReport(s.app, who, getReport(key)!, { from: `${month}-01`, to: today, ...q }).result;
    const cell = (c: unknown): string => (c && typeof c === 'object' ? (c as { text: string }).text : String(c ?? ''));
    let r = run('att-onsite-remote'); const ic = r.rows.find((x) => cell(x[0]) === emp(s.app, SUPPORT_IC).full_name)!; const bd = r.rows.find((x) => cell(x[0]) === emp(s.app, BDM).full_name)!;
    assert.equal(ic[3], 1); assert.equal(ic[4], 0); assert.equal(bd[4], 1); assert.equal(bd[6], 1, 'remote with no work from home approved'); assert.equal(r.totals![3], 3); assert.equal(r.totals![4], 1);
    r = run('att-remote-days'); assert.equal(r.rows.length, 1); assert.equal(cell(r.rows[0][1]), emp(s.app, BDM).full_name); assert.equal(r.rows[0][5], 'No'); assert.ok(Number(r.rows[0][4]) > 5);
    r = run('att-register', coo, { from: today, to: today }); assert.ok(r.rows.some((x) => cell(x[1]) === emp(s.app, BDM).full_name && x[7] === 'Remote' && (x[6] === 'Present' || x[6] === 'Half day')));
    requestRegularisation(s.app, emp(s.app, SUPPORT_IC), { date: today, checkOut: '18:30', reason: 'Forgot to punch out', kind: 'out' });
    r = run('att-miss-punch'); assert.equal(r.columns[6].header, 'Accepted of those decided'); assert.ok(Number(r.totals![2]) >= 1); r = run('att-miss-punch-log'); assert.ok(r.rows.some((x) => cell(x[1]) === emp(s.app, SUPPORT_IC).full_name && x[5] === 'With team lead' && x[3] === 'Out' && x[4] === 'Forgot to punch out'));
    for (const k of ['att-absent', 'att-violations', 'hr-headcount', 'hr-policy-acks', 'perf-summary', 'att-leave']) assert.ok(Array.isArray(run(k).rows), k);
    const perf = run('perf-summary'); const devs = new Set(s.app.db.all<{ n: string }>("SELECT e.full_name AS n FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code IN ('DEV', 'QA')").map((x) => x.n)); assert.ok(perf.rows.length > 0 && !perf.rows.some((x) => devs.has(cell(x[0]))), 'developers are not listed person by person');
    assert.deepEqual(perf.rows.map((x) => cell(x[0])), [...perf.rows.map((x) => cell(x[0]))].sort((a, b) => a.localeCompare(b)), 'by name, not ranked');
    assert.ok(run('hr-headcount').totals![1]); const leave27 = run('att-leave', coo, { from: '2027-01-01', to: '2027-03-31' }); assert.equal(leave27.columns[8].header, 'Earned leave left');
    // pay reports come from the payroll run and are closed to people who do not run payroll
    const hr = emp(s.app, HR); const keys = (u: typeof hr): string[] => reportsFor(s.app, u).map((d) => d.key); assert.ok(!keys(emp(s.app, SUPPORT_LEAD)).includes('pay-attendance')); assert.ok(keys(coo).includes('pay-pf') && keys(coo).includes('pay-slips'));
    assert.match(String(run('pay-attendance', coo, { from: '2031-01-01', to: '2031-01-31' }).note), /No payroll run exists for Jan 2031/);
    let last = s.app.db.get<{ month: string; headcount: number; net: number }>('SELECT month, headcount, net FROM payroll_runs ORDER BY month DESC LIMIT 1');
    if (!last) { const prev = localDateString(new Date(Date.now() - 32 * 86_400_000)).slice(0, 7); const built = buildRun(s.app, coo, prev); last = { month: prev, headcount: built.run.headcount, net: built.run.net }; }
    assert.ok(last.headcount > 0, 'a payroll run with people in it'); const q = { from: `${last.month}-01`, to: `${last.month}-28` }; const pay = run('pay-attendance', coo, q); assert.equal(pay.rows.length, last.headcount); assert.equal(Math.round(Number(pay.totals![9])), Math.round(last.net));
    const pf = run('pay-pf', coo, q); assert.equal(pf.rows.length, last.headcount); assert.ok(Number(pf.totals![4]) > 0); const slips = run('pay-slips', coo, q); assert.ok((slips.rows[0][1] as { href: string }).href.startsWith('/payroll/slip/'));
    const c = new Client(s.base); await c.login(COO); for (const k of ['att-onsite-remote', 'att-register', 'pay-pf', 'perf-summary']) assert.equal((await c.get(`/reports/${k}`)).status, 200, k);
  });
});
