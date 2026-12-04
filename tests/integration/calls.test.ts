// Phone calls through Tata Tele Smartflo: click to call, the webhook, the pop-up, missed calls and who sees what.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, emp, COO, SUPPORT_LEAD, SUPPORT_IC, BDM, HR } from '../helpers.ts';
import * as tel from '../../src/modules/telephony/service.ts';
import { allWaiting } from '../../src/modules/nudges/chase.ts';

let s: TestServer; let custId = ''; const CUST = '9812345670'; const sent: Record<string, unknown>[] = [];
before(async () => {
  s = await startServer();
  tel.telephony.dial = async (req) => { sent.push(req); return { success: req.destination_number !== '9000000000', message: req.destination_number === '9000000000' ? 'Agent not available' : 'Originate successfully queued' }; };
  custId = s.app.db.get<{ id: string }>('SELECT id FROM customers ORDER BY id LIMIT 1')!.id; s.app.db.run('UPDATE customers SET phone = ? WHERE id = ?', ['+91 98123-45670', custId]);
});
after(async () => { tel.telephony.dial = null; await s.close(); });
const hook = (): string => `/hooks/smartflo/${tel.settings(s.app).secret}`;

describe('setting up', () => {
  test('only management changes the connection; the key is never shown back; each person has their own number', () => {
    const coo = emp(s.app, COO); const lead = emp(s.app, SUPPORT_LEAD); const ic = emp(s.app, SUPPORT_IC);
    assert.throws(() => tel.saveSettings(s.app, lead, { on: true }), /Only management/);
    assert.equal(tel.canCall(s.app, ic), false, 'off until switched on');
    tel.saveSettings(s.app, coo, { on: true, token: 'secret-token-abcd', callerId: '+91 20 1234 5678' });
    const st = tel.settings(s.app); assert.equal(st.on, true); assert.equal(st.tokenHint, '…abcd'); assert.equal(st.callerId, '912012345678'); assert.ok(st.secret.length >= 20);
    const stored = s.app.db.get<{ value: string }>("SELECT value FROM settings WHERE key = 'calls.token'")!.value; assert.ok(!stored.includes('secret-token'), 'the key is stored encrypted');
    assert.equal(tel.canCall(s.app, ic), false, 'no Smartflo number yet');
    assert.throws(() => tel.saveNumbers(s.app, ic, { [ic.id]: '0501' }), /team lead or management/);
    assert.throws(() => tel.saveNumbers(s.app, lead, { [ic.id]: '0501', [lead.id]: '0501' }), /two people/);
    assert.equal(tel.saveNumbers(s.app, lead, { [ic.id]: '0605010001', [lead.id]: '0605010002' }), 2);
    assert.equal(tel.canCall(s.app, ic), true); assert.equal(tel.canCall(s.app, emp(s.app, HR)), false, 'not a calling team');
  });
  test('the settings page shows the addresses to management and never the key', async () => {
    const c = new Client(s.base); await c.login(COO); const r = await c.get('/calls/settings'); assert.equal(r.status, 200); const rt = await r.text();
    assert.ok(rt.includes('/hooks/smartflo/')); assert.ok(!rt.includes('secret-token-abcd'));
    const i = new Client(s.base); await i.login(SUPPORT_IC); assert.equal((await i.get('/calls/settings')).status, 403);
    const h = new Client(s.base); await h.login(HR); assert.equal((await h.get('/calls')).status, 403);
  });
});

describe('click to call', () => {
  test('the person\'s Smartflo phone is rung with the customer\'s number, and the call is kept against the ticket', async () => {
    const ic = emp(s.app, SUPPORT_IC); const t = s.app.db.get<{ id: string }>('SELECT id FROM tickets WHERE customer_id = ? LIMIT 1', [custId]) || s.app.db.get<{ id: string }>('SELECT id FROM tickets LIMIT 1')!;
    const c = new Client(s.base); await c.login(SUPPORT_IC);
    const page = await (await c.get(`/customers/${custId}`)).text(); assert.ok(page.includes('/calls/dial'), 'the Call button is on the customer page');
    const r = await c.postJson('/calls/dial', { number: '+91 98123 45670', ticketId: t.id }); assert.equal(r.status, 200);
    const req = sent.at(-1)!; assert.equal(req.agent_number, '0605010001'); assert.equal(req.destination_number, CUST); assert.equal(req.caller_id, '912012345678'); assert.equal(req.async, 1);
    const call = tel.listCalls(s.app, ic)[0]; assert.equal(call.direction, 'out'); assert.equal(call.status, 'dialling'); assert.equal(call.ticket_id, t.id); assert.equal(call.customer_id, custId);
    // Smartflo reports the call as it goes on, quoting our reference.
    assert.equal((await c.postJson(`${hook()}?event=answered`, { call_id: 'X1', custom_identifier: call.ref_id, answered_agent_number: '0605010001', call_to_number: CUST })).status, 200);
    assert.equal(tel.getCall(s.app, call.id)!.status, 'answered'); assert.equal(tel.live(s.app, ic)?.state, 'answered');
    await c.postJson(`${hook()}?event=hangup`, { call_id: 'X1', custom_identifier: call.ref_id, billsec: '95', end_stamp: '2026-12-04 11:02:00', recording_url: 'https://rec.example/x1.mp3' });
    const end = tel.getCall(s.app, call.id)!; assert.equal(end.status, 'ended'); assert.equal(end.seconds, 95); assert.equal(tel.live(s.app, ic), null);
    assert.equal(tel.callsOfTicket(s.app, t.id).length, 1); assert.ok((await (await c.get(`/tickets/${t.id}`)).text()).includes('Phone calls'));
  });
  test('a refusal from Smartflo is told to the person; people outside the calling teams cannot dial', async () => {
    const c = new Client(s.base); await c.login(SUPPORT_IC); const r = await c.postJson('/calls/dial', { number: '9000000000' }); assert.equal(r.status, 502); assert.match(JSON.stringify(r.json), /Agent not available/);
    assert.equal((await c.postJson('/calls/dial', { number: '12345' })).status, 400);
    const b = new Client(s.base); await b.login(HR); assert.equal((await b.postJson('/calls/dial', { number: CUST })).status, 403);
    await assert.rejects(() => tel.clickToCall(s.app, emp(s.app, COO), { number: CUST }), /Smartflo number is not saved/);
  });
});

describe('what Smartflo reports', () => {
  test('a wrong address is refused; a right one needs no sign-in', async () => {
    const anon = new Client(s.base);
    assert.equal((await anon.postJson('/hooks/smartflo/not-the-secret', { call_id: 'Z' })).status, 404);
    assert.equal((await anon.postJson(hook(), {})).status, 400);
  });
  test('an incoming call shows a card with the customer; answered and ended are recorded', async () => {
    const anon = new Client(s.base); const ic = emp(s.app, SUPPORT_IC);
    await anon.postJson(`${hook()}?event=ringing`, { call_id: 'IN1', direction: 'inbound', caller_id_number: `0${CUST}`, call_to_number: '912012345678', agent_number: ['0605010001', '0605010002'], start_stamp: '2026-12-04 10:00:00' });
    const l = tel.live(s.app, ic)!; assert.equal(l.state, 'ringing'); assert.equal(l.customerId, custId); assert.equal(l.number, CUST);
    const c = new Client(s.base); await c.login(SUPPORT_IC); const pop = await (await c.get('/calls/live')).text(); assert.ok(pop.includes('Incoming call')); assert.ok(pop.includes(`/customers/${custId}`));
    const o = new Client(s.base); await o.login(BDM); assert.equal((await (await o.get('/calls/live')).text()).trim(), '', 'nothing for a person who was not rung');
    await anon.postJson(`${hook()}?event=answered`, { call_id: 'IN1', answered_agent_number: '0605010001', answer_stamp: '2026-12-04 10:00:08' });
    assert.equal(tel.live(s.app, emp(s.app, SUPPORT_LEAD)), null, 'the card goes from the others once one person answers');
    await anon.postJson(`${hook()}?event=hangup`, { call_id: 'IN1', billsec: 40, end_stamp: '2026-12-04 10:00:48', call_status: 'answered' });
    const call = s.app.db.get<tel.Call>("SELECT * FROM calls WHERE ext_id = 'IN1'")!; assert.equal(call.status, 'ended'); assert.equal(call.employee_id, ic.id); assert.equal(call.seconds, 40);
  });
  test('a missed call warns the people rung, waits on the list, and is cleared by ringing back', async () => {
    const anon = new Client(s.base); const ic = emp(s.app, SUPPORT_IC); const lead = emp(s.app, SUPPORT_LEAD);
    // Sent as a form, with no event in the address: the fields alone say it was missed.
    const res = await fetch(`${s.base}${hook()}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ uuid: 'IN2', direction: 'inbound', caller_id_number: '9777700001', missed_agent: JSON.stringify([{ name: 'N', number: '0605010001' }]), call_status: 'missed', end_stamp: '2026-12-04 12:00:20' }).toString() });
    assert.equal(res.status, 200);
    const m = s.app.db.get<tel.Call>("SELECT * FROM calls WHERE ext_id = 'IN2'")!; assert.equal(m.status, 'missed'); assert.equal(m.rung, ic.id);
    assert.ok(s.app.db.get('SELECT 1 FROM notifications WHERE employee_id = ? AND title LIKE ?', [ic.id, 'Missed call%']));
    assert.equal(tel.missedOpen(s.app), 1); assert.ok(allWaiting(s.app).some((w) => w.key === 'calls-missed' && w.owners.includes(lead.id)));
    assert.equal(tel.listCalls(s.app, ic, { show: 'missed' }).length, 1); assert.equal(tel.listCalls(s.app, emp(s.app, BDM), { show: 'missed' }).length, 0);
    await tel.clickToCall(s.app, ic, { number: '9777700001', returns: m.id });
    const back = tel.getCall(s.app, m.id)!; assert.ok(back.returned_at); assert.equal(back.returned_by, ic.id); assert.equal(tel.missedOpen(s.app), 0);
  });
  test('a person sees their own calls, the lead sees the team\'s, and a recording opens only for them', async () => {
    const ic = new Client(s.base); await ic.login(SUPPORT_IC); const lead = new Client(s.base); await lead.login(SUPPORT_LEAD);
    const id = s.app.db.get<{ id: number }>("SELECT id FROM calls WHERE recording_url <> '' LIMIT 1")!.id;
    assert.equal((await ic.get(`/calls/${id}/recording`)).status, 302); assert.equal((await lead.get(`/calls/${id}/recording`)).status, 302);
    s.app.db.run('UPDATE calls SET employee_id = ? WHERE id = ?', [emp(s.app, SUPPORT_LEAD).id, id]); assert.equal((await ic.get(`/calls/${id}/recording`)).status, 403);
    const mine = await ic.get('/calls'); assert.equal(mine.status, 200); const all = await (await lead.get('/calls')).text(); assert.ok(all.includes('Every call of the Support and Pre-sales teams'));
    assert.ok(tel.listCalls(s.app, emp(s.app, SUPPORT_LEAD)).length > tel.listCalls(s.app, emp(s.app, SUPPORT_IC)).length);
  });
});
