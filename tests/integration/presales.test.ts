// Pre-sales: import from Excel, share out, call one by one, collateral on WhatsApp, follow-ups, demo, pass to field sales.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, BDM, SUPPORT_IC, emp } from '../helpers.ts';
import * as ps from '../../src/modules/presales/service.ts';
import { getDeal } from '../../src/modules/sales/service.ts';
import { getReport, runReport } from '../../src/modules/reports/engine.ts';
import { localDateString, addDays } from '../../src/lib/time.ts';

let s: TestServer;
before(async () => { s = await startServer(); for (const t of ['lead_events', 'leads', 'lead_batches', 'collaterals']) s.app.db.run(`DELETE FROM ${t}`); s.app.db.run('DELETE FROM notifications'); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const PRE1 = 'madhuri.vichare@loyalstring.com'; const PRE2 = 'rudrat.dey@loyalstring.com';
const today = localDateString(new Date()); const day = (n: number) => localDateString(addDays(new Date(), n));
const csv = (lines: string[]) => Buffer.from(['Shop Name,Contact,Mobile Number,Location,Language,Lead Source', ...lines].join('\n'), 'utf8');
const LIST = ['Asha Jewels,Asha,98765 00001,surat,gujarati,Expo', 'Bharat Gold,Bharat,+91-9876500002,Surat,Gujarati,Expo', 'Chandra Gems,Chandra,9876500003,PUNE,marathi,Expo', 'Deep Ornaments,Deep,9876500004,Pune,Marathi,IndiaMART', 'Ekta Jewels,Ekta,9876500005,Jaipur,Hindi,IndiaMART', 'Firoz Gold,Firoz,9876500006,Jaipur,Hindi,IndiaMART', 'No Phone Shop,Gita,,Jaipur,Hindi,Expo', 'Twice Jewels,Twice,9876500001,Surat,Gujarati,Expo'];

describe('import and share out', () => {
  test('only Pre-sales and sales managers can import; support staff cannot even open the page', async () => {
    assert.equal((await (await login(SUPPORT_IC)).get('/presales')).status, 403);
    assert.throws(() => ps.importLeads(s.app, emp(s.app, BDM), 'x.csv', csv(LIST)), /Pre-sales team and sales managers/);
    assert.equal(ps.canRun(s.app, emp(s.app, PRE1)), true); assert.equal(ps.canWork(s.app, emp(s.app, BDM)), true);
  });
  test('the file is read by its usual column names; duplicates and rows without a phone are skipped and counted', () => {
    const r = ps.importLeads(s.app, emp(s.app, PRE1), 'expo.csv', csv(LIST));
    assert.deepEqual({ rows: r.rows, added: r.added, duplicates: r.duplicates, noPhone: r.noPhone }, { rows: 8, added: 6, duplicates: 1, noPhone: 1 });
    const l = ps.listLeads(s.app, { q: 'Asha' })[0]; assert.equal(l.phone, '9876500001'); assert.equal(l.city, 'Surat'); assert.equal(l.language, 'Gujarati'); assert.equal(l.source, 'Expo'); assert.equal(l.stage, 'new'); assert.equal(l.owner_id, null);
    const again = ps.importLeads(s.app, emp(s.app, PRE1), 'expo-again.csv', csv(LIST)); assert.equal(again.added, 0); assert.equal(again.duplicates, 7);
    assert.throws(() => ps.importLeads(s.app, emp(s.app, PRE1), 'bad.csv', Buffer.from('Name,City\nA,B')), /needs a Phone column/);
  });
  test('by location: each city goes to the person chosen, the rest stay unassigned', () => {
    const a = emp(s.app, PRE1), b = emp(s.app, PRE2);
    assert.deepEqual(ps.unassignedGroups(s.app, 'city').map((g) => [g.value, g.n]).sort(), [['Jaipur', 2], ['Pune', 2], ['Surat', 2]]);
    const r = ps.shareOut(s.app, a, { method: 'city', map: { Surat: a.id, Pune: b.id } }); assert.equal(r.given, 4); assert.equal(r.left, 2);
    assert.equal(ps.countLeads(s.app, { ownerId: a.id }), 2); assert.ok(ps.listLeads(s.app, { ownerId: b.id }).every((l) => l.city === 'Pune'));
    assert.equal(s.app.db.all('SELECT 1 FROM notifications WHERE employee_id = ? AND title LIKE ?', [b.id, '%new lead%']).length, 1);
  });
  test('by language, then evenly at random among the people ticked', () => {
    const a = emp(s.app, PRE1), b = emp(s.app, PRE2);
    assert.throws(() => ps.shareOut(s.app, a, { method: 'language', map: {} }), /Choose a person/);
    ps.importLeads(s.app, a, 'more.csv', csv(['G1,G,9876500011,Indore,Hindi,Dir', 'G2,G,9876500012,Indore,Hindi,Dir', 'G3,G,9876500013,Indore,Hindi,Dir', 'G4,G,9876500014,Indore,Tamil,Dir']));
    const r1 = ps.shareOut(s.app, a, { method: 'language', map: { Tamil: b.id } }); assert.equal(r1.given, 1);
    assert.throws(() => ps.shareOut(s.app, a, { method: 'random', people: [] }), /Tick at least one/);
    const r2 = ps.shareOut(s.app, a, { method: 'random', people: [a.id, b.id] }); assert.equal(r2.given, 5); assert.equal(r2.left, 0);
    assert.ok(Math.abs(r2.per[0].n - r2.per[1].n) <= 1, 'dealt out evenly'); assert.equal(ps.countLeads(s.app, { unassigned: true }), 0);
    assert.throws(() => ps.shareOut(s.app, a, { method: 'random', people: [a.id] }), /no unassigned leads/);
  });
});

describe('working a lead', () => {
  const firstOf = (email: string) => ps.listLeads(s.app, { ownerId: emp(s.app, email).id, stage: 'new' })[0];
  test('a caller sees their own leads only; the call screen shows the number and the next lead', async () => {
    const c = await login(PRE1); const mine = firstOf(PRE1); const other = firstOf(PRE2);
    const list = await (await c.get('/presales')).text(); assert.ok(list.includes(mine.name) && list.includes('Start calling'));
    const page = await (await c.get(`/presales/lead/${mine.id}`)).text(); assert.ok(page.includes(`tel:+91${mine.phone}`) && page.includes('After the call') && page.includes('Next lead'));
    const bdm = await login(BDM); assert.equal((await bdm.get(`/presales/lead/${other.id}`)).status, 403);
    assert.ok(!(await (await bdm.get('/presales')).text()).includes(other.name));
  });
  test('call results move the lead: no answer, call back with a date, interested, not interested', () => {
    const a = emp(s.app, PRE1); const leads = ps.listLeads(s.app, { ownerId: a.id, stage: 'new' }); assert.ok(leads.length >= 4);
    assert.throws(() => ps.logCall(s.app, a, leads[0].id, { outcome: 'call_back' }), /date to call back/);
    assert.throws(() => ps.logCall(s.app, a, leads[0].id, { outcome: 'interested', next: day(-1) }), /in the past/);
    assert.throws(() => ps.logCall(s.app, a, leads[0].id, {}), /what happened/);
    let l = ps.logCall(s.app, a, leads[0].id, { outcome: 'no_answer' }); assert.equal(l.stage, 'trying'); assert.equal(l.calls, 1);
    l = ps.logCall(s.app, a, leads[0].id, { outcome: 'call_back', next: day(2), remark: 'After Diwali stock' }); assert.equal(l.next_follow_up, day(2)); assert.equal(l.calls, 2); assert.equal(l.last_remark, 'After Diwali stock');
    l = ps.logCall(s.app, a, leads[1].id, { outcome: 'interested', remark: 'Wants prices', next: today }); assert.equal(l.stage, 'interested');
    l = ps.logCall(s.app, a, leads[2].id, { outcome: 'not_interested' }); assert.equal(l.stage, 'closed'); assert.equal(l.closed_reason, 'Not interested'); assert.equal(l.next_follow_up, null);
    assert.equal(ps.reopenLead(s.app, a, l.id).stage, 'trying');
    // The queue: the follow-up due today comes before leads never called; one due in two days is not in today's list.
    const due = ps.listLeads(s.app, { ownerId: a.id, stage: 'due' }); assert.equal(due[0].id, leads[1].id); assert.ok(!due.some((x) => x.id === leads[0].id));
    assert.equal(ps.nextLead(s.app, a.id, leads[1].id)?.id !== leads[1].id, true);
  });
  test('collateral: a link and a file; the WhatsApp link carries the message; the file opens without sign-in by its token only', async () => {
    const a = emp(s.app, PRE1); const lead = ps.listLeads(s.app, { ownerId: a.id, stage: 'interested' })[0];
    assert.throws(() => ps.saveCollateral(s.app, emp(s.app, BDM), { title: 'X', url: 'https://a.example/x' }), /Pre-sales team/);
    assert.throws(() => ps.saveCollateral(s.app, a, { title: 'Bad', url: 'javascript:alert(1)' }), /https/);
    assert.throws(() => ps.saveCollateral(s.app, a, { title: 'Exe', fileName: 'run.exe', file: Buffer.from('MZ') }), /cannot be added/);
    const link = ps.saveCollateral(s.app, a, { title: 'Demo video', url: 'https://example.com/video' });
    const pdf = ps.saveCollateral(s.app, a, { title: 'Brochure', fileName: 'brochure.pdf', file: Buffer.from('%PDF-1.4 sample') });
    assert.throws(() => ps.sendCollateral(s.app, a, lead.id, []), /Tick at least one/);
    const out = ps.sendCollateral(s.app, a, lead.id, [link.id, pdf.id]);
    assert.ok(out.wa.startsWith(`https://wa.me/91${lead.phone}?text=`)); assert.ok(out.text.includes('https://example.com/video') && out.text.includes(`/c/${pdf.token}`) && out.text.includes(lead.contact_name));
    assert.equal(out.lead.stage, 'collateral'); assert.ok(out.lead.collateral_sent_at);
    const anon = new Client(s.base); const res = await anon.get(`/c/${pdf.token}`); assert.equal(res.status, 200); assert.equal(res.headers.get('content-type'), 'application/pdf'); assert.equal(await res.text(), '%PDF-1.4 sample');
    assert.equal((await anon.get('/c/aaaaaaaaaaaaaaaaaaaaaaaa')).status, 404);
    ps.removeCollateral(s.app, a, pdf.id); assert.equal((await anon.get(`/c/${pdf.token}`)).status, 404);
    const c = await login(PRE1); const r = await c.postJson(`/presales/lead/${lead.id}/collateral`, { items: [String(link.id)] }); assert.equal(r.status, 200); assert.ok(r.json.open.startsWith('https://wa.me/91'));
  });
  test('demo online or offline, then passed to field sales: a deal opens for the BDM with the history, and the lead shows where it has reached', async () => {
    const a = emp(s.app, PRE1); const bdm = emp(s.app, BDM); const lead = ps.listLeads(s.app, { ownerId: a.id, stage: 'collateral' })[0];
    assert.throws(() => ps.planDemo(s.app, a, lead.id, { mode: '', at: `${day(1)}T11:00` }), /online or offline/);
    assert.throws(() => ps.demoDone(s.app, a, lead.id, {}), /Plan the demo first/);
    let l = ps.planDemo(s.app, a, lead.id, { mode: 'offline', at: `${day(1)}T16:30`, remark: 'At the shop' }); assert.equal(l.stage, 'demo'); assert.equal(l.demo_mode, 'offline'); assert.equal(l.next_follow_up, day(1));
    assert.equal(new Date(l.demo_at!).toISOString(), new Date(`${day(1)}T16:30:00+05:30`).toISOString(), 'the time is Indian time');
    l = ps.demoDone(s.app, a, lead.id, { remark: 'Liked it', next: day(2) }); assert.equal(l.stage, 'demo_done');
    assert.throws(() => ps.handToSales(s.app, a, lead.id, { toId: a.id }), /field sales person/);
    l = ps.handToSales(s.app, a, lead.id, { toId: bdm.id, note: 'Call after 6 pm', value: 150000, title: 'Tags and reader' });
    assert.equal(l.stage, 'handed'); assert.ok(l.deal_id); const deal = getDeal(s.app, l.deal_id!)!;
    assert.equal(deal.owner_id, bdm.id); assert.equal(deal.stage, 'contacted'); assert.equal(deal.value, 150000); assert.equal(deal.customer_name, lead.name);
    const note = s.app.db.get<{ notes: string }>("SELECT notes FROM activities WHERE deal_id = ? AND kind = 'note' ORDER BY id DESC LIMIT 1", [deal.id])!.notes;
    assert.ok(note.includes('Passed on by Pre-sales') && note.includes('Call after 6 pm') && note.includes('Demo') && note.includes('Wants prices'));
    assert.ok(s.app.db.get('SELECT 1 FROM notifications WHERE employee_id = ? AND title LIKE ?', [bdm.id, 'New lead assigned%']));
    assert.throws(() => ps.logCall(s.app, a, lead.id, { outcome: 'interested' }), /with field sales now/);
    const c = await login(PRE1); const page = await (await c.get(`/presales/lead/${lead.id}`)).text(); assert.ok(page.includes(`/deals/${deal.id}`) && page.includes('Contacted'));
    assert.equal((await (await login(BDM)).get(`/deals/${deal.id}`)).status, 200, 'all other flows continue on the deal');
  });
  test('pages open; ticked leads can be moved; one lead can be added by hand but not twice', async () => {
    const c = await login(PRE1); const a = emp(s.app, PRE1), b = emp(s.app, PRE2);
    for (const p of ['/presales?who=all&stage=open', '/presales/import', '/presales/share', '/presales/share?by=city', '/presales/share?by=language', '/presales/collateral', '/presales/new', '/presales/template.xlsx']) assert.equal((await c.get(p)).status, 200, p);
    const mine = ps.listLeads(s.app, { ownerId: a.id, stage: 'open' }); const r = await c.postJson('/presales/move', { ids: [mine[0].id], toId: b.id }); assert.equal(r.status, 200); assert.equal(ps.getLead(s.app, mine[0].id)!.owner_id, b.id);
    const add = await c.postJson('/presales/new', { phone: '90000 11111', name: 'Walk-in Jewels', city: 'nagpur', language: 'marathi' }); assert.equal(add.status, 200);
    assert.equal(ps.listLeads(s.app, { q: 'Walk-in' })[0].owner_id, a.id); assert.equal((await c.postJson('/presales/new', { phone: '9000011111', name: 'Again' })).status, 400);
    const up = await c.postJson('/presales/import', { file: csv(['Zed Gold,Zed,9811100000,Delhi,Hindi,Dir']).toString('base64'), fileName: 'zed.csv' }); assert.equal(up.status, 200); assert.match(up.json.redirect, /^\/presales\/share\?batch=\d+$/);
  });
});

describe('figures', () => {
  test('the team board, the two reports and the overview measures use what was recorded', async () => {
    const a = emp(s.app, PRE1); const row = ps.teamBoard(s.app).find((r) => r.id === a.id)!; assert.ok(row.callsToday >= 4); assert.equal(row.handed, 1); assert.equal(row.demos, 1); assert.ok(row.collateral >= 1);
    const callers = runReport(s.app, emp(s.app, COO), getReport('presales-callers')!, { from: today, to: today }).result; const mine = callers.rows.find((r) => r[0] === a.full_name)!;
    assert.equal(mine[1], row.callsToday); assert.equal(mine[7], 1);
    const src = runReport(s.app, emp(s.app, COO), getReport('presales-sources')!, { from: today, to: today }).result; assert.ok(src.rows.some((r) => r[0] === 'Expo' && Number(r[1]) === 3)); assert.equal(Number(src.totals![6]), 1);
    const { measures } = await import('../../src/modules/brief/service.ts'); const m = measures(s.app).filter((x) => x.key === 'leads_to_sales' || x.key === 'presales_calls'); assert.equal(m.length, 2);
    assert.equal(m.find((x) => x.key === 'leads_to_sales')!.actual(s.app, today, today), 1);
    const page = await (await (await login(COO)).get('/reports/dept/PRE')).text(); assert.ok(page.includes('Leads passed to field sales'));
  });
});

describe('location is needed, and the quick visit', () => {
  test('a file without a location column is refused; rows without a location are skipped and counted', () => {
    const a = emp(s.app, PRE1);
    assert.throws(() => ps.importLeads(s.app, a, 'noloc.csv', Buffer.from('Name,Mobile\nA,9000000001')), /needs a location column/);
    const r = ps.importLeads(s.app, a, 'some.csv', Buffer.from('Shop,Mobile,City,Area,PIN\nHas City,9000000002,rajkot,Soni Bazaar,360001\nNo City,9000000003,,,'));
    assert.equal(r.added, 1); assert.equal(r.noLocation, 1); const l = ps.listLeads(s.app, { q: 'Has City' })[0]; assert.equal(l.city, 'Rajkot'); assert.equal(l.area, 'Soni Bazaar'); assert.equal(l.pincode, '360001');
    assert.throws(() => ps.addLead(s.app, a, { phone: '9000000004', name: 'No place' }), /location/);
    assert.throws(() => ps.editLead(s.app, a, l.id, { city: '' }), /cannot be empty/);
  });
  test('a visit needs the name, the location and what happened; the phone is optional', async () => {
    const bdm = emp(s.app, BDM);
    assert.throws(() => ps.logVisit(s.app, bdm, { name: 'X', city: 'Pune' }), /what happened/);
    assert.throws(() => ps.logVisit(s.app, bdm, { name: 'X', outcome: 'interested' }), /location/);
    assert.throws(() => ps.logVisit(s.app, bdm, { city: 'Pune', outcome: 'interested' }), /shop or business name/);
    assert.throws(() => ps.logVisit(s.app, bdm, { name: 'X', city: 'Pune', outcome: 'interested', phone: '123' }), /10 digits/);
    assert.throws(() => ps.logVisit(s.app, emp(s.app, SUPPORT_IC), { name: 'X', city: 'Pune', outcome: 'interested' }), /Pre-sales and sales/);
    const v = ps.logVisit(s.app, bdm, { name: 'Door Knock Jewels', city: 'kolhapur', area: 'Gujari', outcome: 'wants_demo', remark: 'Two counters', next: day(2), lat: 16.7, lng: 74.24 });
    assert.equal(v.existing, false); const l = v.lead; assert.equal(l.owner_id, bdm.id); assert.equal(l.city, 'Kolhapur'); assert.equal(l.phone, ''); assert.equal(l.stage, 'interested'); assert.equal(l.visits, 1); assert.equal(l.source, 'Field visit'); assert.equal(l.lat, 16.7); assert.equal(l.next_follow_up, day(2));
    const again = ps.logVisit(s.app, bdm, { name: 'Another No Phone', city: 'Kolhapur', outcome: 'not_available' }); assert.equal(again.lead.stage, 'trying', 'two leads without a number can both exist');
    assert.throws(() => ps.sendCollateral(s.app, bdm, l.id, [1]), /no phone number yet|Tick at least one/);
    assert.equal(ps.editLead(s.app, bdm, l.id, { phone: '90111 22233' }).phone, '9011122233');
  });
  test('a visit to a number already on the list is added to that lead; the form works from the phone with a photo', async () => {
    const bdm = emp(s.app, BDM); const c = await login(BDM);
    const page = await (await c.get('/presales/visit')).text(); assert.ok(page.includes('Save visit') && page.includes('data-gps') && page.includes('Kolhapur'), 'the last location is offered');
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]).toString('base64');
    const r = await c.postJson('/presales/visit', { name: 'Door Knock Jewels', city: 'Kolhapur', phone: '9011122233', outcome: 'come_later', remark: 'Owner back on Monday', photo: jpg, lat: 16.71, lng: 74.25 });
    assert.equal(r.status, 200); assert.match(r.json.redirect, /^\/presales\/visit\?saved=LD-/); assert.match(r.json.toast.body, /already on the list/);
    const l = ps.listLeads(s.app, { q: 'Door Knock' })[0]; assert.equal(l.visits, 2); assert.ok(l.photo);
    const ph = await c.get(`/presales/lead/${l.id}/photo`); assert.equal(ph.status, 200); assert.equal(ph.headers.get('content-type'), 'image/jpeg');
    assert.equal((await (await login(PRE1)).get(`/presales/lead/${l.id}/photo`)).status, 200, 'Pre-sales can see it'); assert.equal((await (await login(SUPPORT_IC)).get(`/presales/lead/${l.id}/photo`)).status, 403);
    assert.equal(ps.myVisitsToday(s.app, bdm.id).length, 3); assert.equal(ps.teamBoard(s.app).find((x) => x.id === bdm.id)!.visitsToday, 3);
    const lead = await (await c.get(`/presales/lead/${l.id}`)).text(); assert.ok(lead.includes('Visit in person: Come back later') && lead.includes('google.com/maps?q=16.71,74.25'));
    assert.equal((await c.postJson('/presales/visit', { name: 'Bad', city: 'Pune', outcome: 'interested', photo: Buffer.from('not a picture').toString('base64') })).status, 400);
  });
});

describe('the daily activity log', () => {
  const LOG = ['Daily Pre-sales Activity Log,,,,,,,,,', '"Source: Daily Report files. ""NA"" means not tracked.",,,,,,,,,', ',,,,,,,,,', 'Date,Day,Pre-sales Member,Calls Made,Potential Clients,Details Shared,Appointments Booked,Deals Closed,Status,Notes',
    '22-Aug-2026,Sat,Arindam,35,NA,NA,1,NA,Worked,NA', '22-Aug-2026,Sat,Madhuri,25,NA,NA,1,NA,Worked,NA', '23-Sep-2026,Wed,Madhuri,29,13,6,2,0,Worked,NA', '28-Oct-2026,Wed,Arindam,A,A,A,A,A,Absent,NA', '30-Nov-2026,MON,Madhuri,absent,absent,absent,absent,absent,absent,NA', '21-Nov-2026,Sat,Madhuri,Drive,Drive,Drive,Drive,Drive,Drive,Drive', '12-Oct-2026,Mon,Krishna,0,0,NA,0,0,Worked,Due to phone is broken'].join('\r\n');
  test('the old Excel log loads with its title rows; NA, A and absent stay empty, never zero; names not in People are kept as written', async () => {
    const { importHistory, dailyLog, historySpan } = await import('../../src/modules/presales/daily.ts'); const a = emp(s.app, PRE1);
    assert.throws(() => importHistory(s.app, emp(s.app, BDM), 'log.csv', Buffer.from(LOG)), /Pre-sales team/);
    assert.throws(() => importHistory(s.app, a, 'x.csv', Buffer.from('Name,City\nA,B')), /does not look like the daily activity log/);
    const r = importHistory(s.app, a, 'log.csv', Buffer.concat([Buffer.from(LOG), Buffer.from([0x0d, 0x0a, 0x96])])); assert.equal(r.saved, 7); assert.equal(r.from, '2026-08-22'); assert.equal(r.to, '2026-11-30');
    assert.equal(r.members.find((m) => m.name === 'Madhuri')!.matched, a.full_name); assert.equal(r.members.find((m) => m.name === 'Arindam')!.matched, null);
    assert.equal(importHistory(s.app, a, 'log.csv', Buffer.from(LOG)).saved, 7); assert.equal(historySpan(s.app).n, 7, 'loading again replaces, it does not double');
    const rows = dailyLog(s.app, '2026-08-01', '2026-11-30'); const find = (day: string, m: string) => rows.find((x) => x.day === day && x.member.startsWith(m))!;
    assert.deepEqual([find('2026-09-23', 'Madhuri').calls, find('2026-09-23', 'Madhuri').potential, find('2026-09-23', 'Madhuri').shared, find('2026-09-23', 'Madhuri').appointments, find('2026-09-23', 'Madhuri').closed], [29, 13, 6, 2, 0]);
    assert.equal(find('2026-08-22', 'Arindam').potential, null); assert.equal(find('2026-10-28', 'Arindam').calls, null); assert.equal(find('2026-10-28', 'Arindam').status, 'Absent'); assert.equal(find('2026-11-30', 'Madhuri').status, 'Absent');
    assert.equal(find('2026-11-21', 'Madhuri').status, 'Drive'); assert.equal(find('2026-11-21', 'Madhuri').notes, ''); assert.equal(find('2026-10-12', 'Krishna').calls, 0); assert.equal(find('2026-10-12', 'Krishna').notes, 'Due to phone is broken');
  });
  test('today’s line is worked out from the leads: calls, interested, collateral, demos planned', async () => {
    const { dailyLog } = await import('../../src/modules/presales/daily.ts'); const a = emp(s.app, PRE1);
    const mine = dailyLog(s.app, today, today, a.id); assert.equal(mine.length, 1); const r = mine[0]; assert.equal(r.source, 'live'); assert.equal(r.status, 'Worked');
    const n = (sql: string) => s.app.db.get<{ n: number }>(sql, [a.id])!.n;
    assert.equal(r.calls, n("SELECT count(*) AS n FROM lead_events WHERE actor_id = ? AND kind = 'call'")); assert.equal(r.potential, n("SELECT count(*) AS n FROM lead_events WHERE actor_id = ? AND kind = 'call' AND outcome = 'interested'"));
    assert.equal(r.shared, n("SELECT count(*) AS n FROM lead_events WHERE actor_id = ? AND kind = 'whatsapp'")); assert.equal(r.appointments, 1);
    const rep = runReport(s.app, emp(s.app, COO), getReport('presales-daily')!, { from: '2026-08-01', to: today }).result; assert.equal(rep.columns[3].header, 'Calls made'); assert.ok(rep.rows.some((x) => x[10] === 'Old Excel log') && rep.rows.some((x) => x[10] === 'LoyalFlow'));
    const c = await login(PRE1); const up = await c.postJson('/presales/history', { file: Buffer.from(LOG).toString('base64'), fileName: 'log.csv' }); assert.equal(up.status, 200); assert.match(up.json.redirect, /^\/reports\/presales-daily\?from=2026-08-22&to=2026-11-30$/); assert.match(up.json.toast.body, /Arindam, Krishna are not in People/);
    assert.equal((await c.get(up.json.redirect)).status, 200);
  });
});
