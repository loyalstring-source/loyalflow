// Phone calls through Tata Tele Smartflo. LoyalFlow asks Smartflo to place a call (the agent's Smartflo phone rings first, then the customer),
// and Smartflo tells LoyalFlow about every call through a webhook. The voice itself stays in the Smartflo softphone; recordings stay with Tata.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import type { Employee } from '../people/model.ts';
import { deptCode, isExecutive } from '../../lib/scope.ts';
import { audit } from '../../lib/audit.ts';

const API = 'https://api-smartflo.tatateleservices.com/v1/click_to_call';
/** The teams that call from LoyalFlow. */
export const CALL_DEPTS = ['SUP', 'PRE'];
const nowIso = (): string => new Date().toISOString();

// ---------- Settings (the token is encrypted at rest and never shown again) ----------
const keyOf = (app: App): Buffer => createHash('sha256').update(`telephony:${app.cfg.sessionSecret}`).digest();
function seal(app: App, plain: string): string { const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', keyOf(app), iv); const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return `${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${ct.toString('base64url')}`; }
function unseal(app: App, sealed: string): string { try { const [iv, tag, ct] = sealed.split('.').map((x) => Buffer.from(x, 'base64url')); const d = createDecipheriv('aes-256-gcm', keyOf(app), iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]).toString('utf8'); } catch { return ''; } }
const raw = (app: App, key: string): string => { const r = app.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]); if (!r) return ''; try { return String(JSON.parse(r.value)); } catch { return ''; } };
const put = (app: App, key: string, value: string, by: string | null): void => { app.db.run('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by', [key, JSON.stringify(value), nowIso(), by]); };

export interface CallSettings { on: boolean; hasToken: boolean; tokenHint: string; callerId: string; secret: string }
export function settings(app: App): CallSettings {
  const token = unseal(app, raw(app, 'calls.token'));
  return { on: raw(app, 'calls.enabled') === 'on', hasToken: !!token || !!telephony.dial, tokenHint: token ? `…${token.slice(-4)}` : '', callerId: raw(app, 'calls.callerId'), secret: raw(app, 'calls.secret') };
}
/** Who may change the phone settings: the COO, the CEO and administrators. */
export const canSetUp = (me: Employee): boolean => isExecutive(me);
export function saveSettings(app: App, me: Employee, input: { on?: boolean; token?: string; callerId?: string; newAddress?: boolean }): void {
  if (!canSetUp(me)) throw new HttpError(403, 'Only management can change the phone settings.');
  if (input.on !== undefined) put(app, 'calls.enabled', input.on ? 'on' : 'off', me.id);
  if (input.token && input.token.trim()) put(app, 'calls.token', seal(app, input.token.trim()), me.id);
  if (input.callerId !== undefined) put(app, 'calls.callerId', digits(input.callerId), me.id);
  if (input.newAddress || !raw(app, 'calls.secret')) put(app, 'calls.secret', randomBytes(18).toString('base64url'), me.id);
  audit(app.db, { entity: 'settings', entityId: 'calls', action: 'update', actorId: me.id, after: { on: input.on, token: input.token ? 'changed' : undefined, callerId: input.callerId, newAddress: !!input.newAddress } });
}
export function secretMatches(app: App, given: string): boolean { const s = raw(app, 'calls.secret'); if (!s || !given) return false; const a = Buffer.from(s); const b = Buffer.from(given); return a.length === b.length && timingSafeEqual(a, b); }

// ---------- People ----------
export const digits = (s: unknown): string => String(s ?? '').replace(/\D/g, '');
/** The last ten digits: how one Indian number is compared with another whatever the prefix. */
export const last10 = (s: unknown): string => digits(s).slice(-10);
const sameNumber = (a: string, b: string): boolean => { const x = digits(a); const y = digits(b); if (!x || !y) return false; return x.length >= 10 && y.length >= 10 ? x.slice(-10) === y.slice(-10) : x === y; };

export function onCallTeam(app: App, me: Employee): boolean { return CALL_DEPTS.includes(deptCode(app.db, me) || '') || isExecutive(me); }
/** Leads and heads of Support and Pre-sales, and management, see the calls of others. */
export function seesTeam(app: App, me: Employee): boolean { return isExecutive(me) || (CALL_DEPTS.includes(deptCode(app.db, me) || '') && ['team_lead', 'hod'].includes(me.functional_role)); }
export function numberOf(app: App, id: string): string { return app.db.get<{ n: string }>('SELECT smartflo_number AS n FROM employees WHERE id = ?', [id])?.n || ''; }
/** A person can call from LoyalFlow when calling is on, they are in a calling team and their Smartflo number is saved. */
export function canCall(app: App, me: Employee): boolean { return settings(app).on && onCallTeam(app, me) && !!numberOf(app, me.id); }
/** Whether this person's screen should watch for incoming calls. */
export const watches = (app: App, me: Employee): boolean => raw(app, 'calls.enabled') === 'on' && !!numberOf(app, me.id);

export interface AgentRow { id: string; name: string; dept: string; team: string; number: string }
export function agents(app: App): AgentRow[] {
  return app.db.all<AgentRow>(`SELECT e.id, e.full_name AS name, d.code AS dept, d.name AS team, e.smartflo_number AS number FROM employees e JOIN departments d ON d.id = e.department_id
    WHERE e.status = 'active' AND (d.code IN (${CALL_DEPTS.map(() => '?').join(',')}) OR e.smartflo_number <> '') ORDER BY d.name, e.full_name`, CALL_DEPTS);
}
export function saveNumbers(app: App, me: Employee, numbers: Record<string, string>): number {
  if (!canSetUp(me) && !seesTeam(app, me)) throw new HttpError(403, 'Smartflo numbers are set by the team lead or management.');
  const seen = new Map<string, string>(); let n = 0;
  for (const [id, v] of Object.entries(numbers)) { const d = digits(v); if (d) { if (seen.has(d)) throw new HttpError(400, `The number ${d} is given to two people. Each person needs their own Smartflo number.`); seen.set(d, id); } }
  for (const [id, v] of Object.entries(numbers)) {
    const d = digits(v); const before = numberOf(app, id); if (d === before) continue;
    const other = d ? app.db.get<{ n: string }>('SELECT full_name AS n FROM employees WHERE smartflo_number = ? AND id <> ?', [d, id]) : undefined;
    if (other && !(other && Object.keys(numbers).some((k) => k !== id && digits(numbers[k]) !== d && numberOf(app, k) === d))) throw new HttpError(400, `The number ${d} already belongs to ${other.n}.`);
    app.db.run('UPDATE employees SET smartflo_number = ? WHERE id = ?', [d, id]); audit(app.db, { entity: 'employee', entityId: id, action: 'smartflo_number', actorId: me.id, before: { number: before }, after: { number: d } }); n++;
  }
  return n;
}
function agentByNumber(app: App, n: string): string | null {
  const d = digits(n); if (!d) return null;
  for (const r of app.db.all<{ id: string; n: string }>("SELECT id, smartflo_number AS n FROM employees WHERE smartflo_number <> '' AND status = 'active'")) if (sameNumber(r.n, d)) return r.id;
  return null;
}

// ---------- Who is on the line ----------
export interface Party { customerId: string | null; customerName: string; leadId: string | null; leadName: string; openTickets: { id: string; subject: string }[] }
const NORM = "replace(replace(replace(replace(replace(%, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')";
export function partyOf(app: App, number: string): Party {
  const n = last10(number); const none: Party = { customerId: null, customerName: '', leadId: null, leadName: '', openTickets: [] }; if (n.length < 10) return none;
  const c = app.db.get<{ id: string; name: string }>(`SELECT id, name FROM customers WHERE ${NORM.replace('%', 'phone')} LIKE ? ORDER BY id LIMIT 1`, [`%${n}`]);
  const l = app.db.get<{ id: string; name: string }>(`SELECT id, name FROM leads WHERE ${NORM.replace('%', 'phone')} LIKE ? OR (alt_phone <> '' AND ${NORM.replace('%', 'alt_phone')} LIKE ?) LIMIT 1`, [`%${n}`, `%${n}`]);
  const openTickets = c ? app.db.all<{ id: string; subject: string }>("SELECT id, subject FROM tickets WHERE customer_id = ? AND status NOT IN ('resolved', 'closed') ORDER BY created_at DESC LIMIT 5", [c.id]) : [];
  return { customerId: c?.id || null, customerName: c?.name || '', leadId: l?.id || null, leadName: l?.name || '', openTickets };
}

// ---------- Calls ----------
export type CallStatus = 'dialling' | 'ringing' | 'answered' | 'missed' | 'not_reached' | 'ended' | 'failed';
export interface Call {
  id: number; ext_id: string; ref_id: string; direction: 'in' | 'out'; status: CallStatus; number: string; employee_id: string | null; rung: string; customer_id: string | null; lead_id: string | null; ticket_id: string | null;
  started_at: string; answered_at: string | null; ended_at: string | null; seconds: number; recording_url: string; returned_at: string | null; returned_by: string | null; note: string;
  employee_name?: string; customer_name?: string; lead_name?: string; returned_name?: string;
}
const SELECT = `SELECT c.*, e.full_name AS employee_name, cu.name AS customer_name, l.name AS lead_name, r.full_name AS returned_name FROM calls c
  LEFT JOIN employees e ON e.id = c.employee_id LEFT JOIN customers cu ON cu.id = c.customer_id LEFT JOIN leads l ON l.id = c.lead_id LEFT JOIN employees r ON r.id = c.returned_by`;
export const getCall = (app: App, id: number): Call | undefined => app.db.get<Call>(`${SELECT} WHERE c.id = ?`, [id]);

/** A test can replace the real request to Smartflo. */
export const telephony: { dial: null | ((req: { agent_number: string; destination_number: string; caller_id?: string; custom_identifier: string }) => Promise<{ success: boolean; message?: string }>) } = { dial: null };

export interface DialInput { number: string; ticketId?: string; leadId?: string; customerId?: string; returns?: number }
/** Ask Smartflo to ring this person's phone and then the other number. */
export async function clickToCall(app: App, me: Employee, input: DialInput): Promise<Call> {
  const s = settings(app);
  if (!s.on) throw new HttpError(409, 'Calling from LoyalFlow is switched off. Ask management to switch it on in the phone settings.');
  if (!onCallTeam(app, me)) throw new HttpError(403, 'Calling from LoyalFlow is for the Support and Pre-sales teams.');
  const agent = numberOf(app, me.id); if (!agent) throw new HttpError(409, 'Your Smartflo number is not saved yet. Ask your team lead to add it in the phone settings.');
  const to = digits(input.number); if (to.length < 10) throw new HttpError(400, 'That phone number is not complete.');
  const token = unseal(app, raw(app, 'calls.token')); if (!token && !telephony.dial) throw new HttpError(409, 'The Smartflo key has not been entered in the phone settings yet.');
  const ref = `LF${Date.now().toString(36)}${randomBytes(3).toString('hex')}`; const at = nowIso(); const p = partyOf(app, to);
  const ticket = input.ticketId ? app.db.get<{ id: string; customer_id: string | null }>('SELECT id, customer_id FROM tickets WHERE id = ?', [input.ticketId]) : undefined;
  const id = Number(app.db.run(`INSERT INTO calls (ref_id, direction, status, number, employee_id, customer_id, lead_id, ticket_id, started_at, created_at, updated_at) VALUES (?, 'out', 'dialling', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [ref, to.slice(-10), me.id, input.customerId || ticket?.customer_id || p.customerId, input.leadId || p.leadId, ticket?.id || null, at, at, at]).lastInsertRowid);
  const body = { agent_number: agent, destination_number: to.slice(-10), ...(s.callerId ? { caller_id: s.callerId } : {}), async: 1, custom_identifier: ref };
  let ok = false; let message = '';
  try {
    if (telephony.dial) { const r = await telephony.dial(body); ok = !!r.success; message = r.message || ''; }
    else {
      const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
      const j = await res.json().catch(() => ({})) as { success?: boolean; message?: string }; ok = res.ok && j.success !== false; message = String(j.message || (res.ok ? '' : `Smartflo answered ${res.status}`));
    }
  } catch { message = 'Smartflo could not be reached from the LoyalFlow server. Try again in a minute'; }
  if (!ok) { app.db.run("UPDATE calls SET status = 'failed', note = ?, ended_at = ?, updated_at = ? WHERE id = ?", [message.slice(0, 300), nowIso(), nowIso(), id]); throw new HttpError(502, `Smartflo did not place the call${message ? `: ${message}` : '.'}`); }
  if (input.returns) markReturned(app, me, input.returns, false);
  return getCall(app, id)!;
}

/** One value out of whatever shape Smartflo sent: text, a number, a list or an object with a number in it. */
function pick(b: Record<string, unknown>, ...keys: string[]): string {
  for (const k of keys) { let v = b[k]; if (Array.isArray(v)) v = v[0]; if (v && typeof v === 'object') v = (v as Record<string, unknown>).number ?? (v as Record<string, unknown>).agent_number ?? ''; if (v !== undefined && v !== null && String(v).trim() && String(v) !== 'null') return String(v).trim(); }
  return '';
}
function list(v: unknown): string[] { if (typeof v === 'string' && v.trim().startsWith('[')) { try { v = JSON.parse(v); } catch { /* plain text */ } } return (Array.isArray(v) ? v : v ? [v] : []).map((x) => (x && typeof x === 'object' ? String((x as Record<string, unknown>).number ?? (x as Record<string, unknown>).agent_number ?? '') : String(x))).filter(Boolean); }
function stamp(s: string): string | null { if (!s) return null; const t = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? new Date(`${s.replace(' ', 'T')}+05:30`) : new Date(s); return Number.isNaN(t.getTime()) ? null : t.toISOString(); }

export type HookEvent = 'ringing' | 'answered' | 'missed' | 'hangup' | '';
/** What Smartflo tells us about a call. The same call arrives several times: ringing, answered, ended. */
export function webhook(app: App, body: Record<string, unknown>, event: HookEvent = ''): { ok: true; id: number; status: CallStatus } | { ok: false; why: string } {
  const ext = pick(body, 'call_id', 'uuid'); const ref = pick(body, 'custom_identifier', 'ref_id');
  let call = (ref && ref.startsWith('LF') ? app.db.get<Call>('SELECT * FROM calls WHERE ref_id = ?', [ref]) : undefined) || (ext ? app.db.get<Call>('SELECT * FROM calls WHERE ext_id = ?', [ext]) : undefined);
  if (!ext && !call) return { ok: false, why: 'no call id' };
  const dirText = pick(body, 'direction').toLowerCase(); const direction: 'in' | 'out' = call ? call.direction : dirText.includes('out') || dirText.includes('click') ? 'out' : 'in';
  const customer = pick(body, 'customer_number', 'customer_no_with_prefix') || (direction === 'in' ? pick(body, 'caller_id_number') : pick(body, 'call_to_number'));
  const answeredBy = agentByNumber(app, pick(body, 'answered_agent_number', 'answered_agent'));
  const rungNumbers = [...list(body.missed_agent), ...list(body.agent_number), ...(direction === 'in' ? list(body.call_to_number) : [])];
  const rung = [...new Set(rungNumbers.map((n) => agentByNumber(app, n)).filter((x): x is string => !!x))];
  const answered = stamp(pick(body, 'answer_stamp')); const ended = stamp(pick(body, 'end_stamp')); const started = stamp(pick(body, 'start_stamp')) || nowIso();
  const secs = Number(pick(body, 'billsec')) || 0; const st = pick(body, 'call_status', 'status').toLowerCase(); const rec = pick(body, 'recording_url');
  const kind: HookEvent = event || (ended || st.includes('hangup') ? 'hangup' : answered || st.includes('answer') && !st.includes('no') ? 'answered' : st.includes('miss') ? 'missed' : 'ringing');
  const wasAnswered = !!answered || secs > 0 || kind === 'answered' || (kind === 'hangup' && st.includes('answer') && !st.includes('no') && !st.includes('un')) || call?.status === 'answered' || !!call?.answered_at;
  const status: CallStatus = kind === 'ringing' ? (call && call.status !== 'dialling' ? call.status : 'ringing') : kind === 'answered' ? 'answered' : kind === 'missed' ? (wasAnswered ? 'ended' : direction === 'in' ? 'missed' : 'not_reached') : wasAnswered ? 'ended' : direction === 'in' ? 'missed' : 'not_reached';
  const at = nowIso(); const fresh = !call;
  if (!call) {
    const p = partyOf(app, customer);
    const id = Number(app.db.run('INSERT INTO calls (ext_id, ref_id, direction, status, number, employee_id, rung, customer_id, lead_id, started_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [ext, ref, direction, status, last10(customer) || digits(customer), answeredBy || (direction === 'out' ? rung[0] || null : null), rung.join(','), p.customerId, p.leadId, started, at, at]).lastInsertRowid);
    call = app.db.get<Call>('SELECT * FROM calls WHERE id = ?', [id])!;
  }
  const before = fresh ? '' : call.status; const allRung = [...new Set([...call.rung.split(',').filter(Boolean), ...rung])];
  app.db.run(`UPDATE calls SET ext_id = CASE WHEN ext_id = '' THEN ? ELSE ext_id END, status = ?, employee_id = COALESCE(?, employee_id), rung = ?, number = CASE WHEN number = '' THEN ? ELSE number END,
    answered_at = COALESCE(answered_at, ?), ended_at = COALESCE(?, ended_at), seconds = CASE WHEN ? > 0 THEN ? ELSE seconds END, recording_url = CASE WHEN ? <> '' THEN ? ELSE recording_url END, updated_at = ? WHERE id = ?`,
    [ext, status, answeredBy, allRung.join(','), last10(customer), answered || (status === 'answered' ? at : null), ended || (['ended', 'missed', 'not_reached'].includes(status) ? at : null), secs, secs, rec, rec, at, call.id]);
  const now = getCall(app, call.id)!; const who = now.customer_name || now.lead_name || now.number || 'Unknown number';
  // A missed incoming call: tell the people who were rung, or the Support leads when nobody is known, so someone rings back.
  if (status === 'missed' && before !== 'missed') {
    const tell = allRung.length ? allRung : supportLeads(app);
    app.notify.sendMany(tell, { title: `Missed call from ${who}`, body: 'Ring back and the call is marked as returned.', link: '/calls?show=missed', kind: 'warn', email: false });
  }
  // An answered call to a number that had a missed call waiting: that missed call has been returned.
  if ((status === 'answered' || status === 'ended') && wasAnswered && now.number) {
    app.db.run("UPDATE calls SET returned_at = ?, returned_by = ? WHERE status = 'missed' AND returned_at IS NULL AND number = ? AND id <> ? AND started_at <= ?", [at, now.employee_id, now.number, now.id, now.started_at]);
  }
  return { ok: true, id: call.id, status };
}
export function supportLeads(app: App): string[] { return app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'SUP' AND e.functional_role IN ('team_lead', 'hod') AND e.status = 'active'").map((r) => r.id); }

export function markReturned(app: App, me: Employee, id: number, strict = true): void {
  const c = getCall(app, id); if (!c || c.status !== 'missed') { if (strict) throw new HttpError(404, 'That missed call was not found.'); return; }
  if (!canSee(app, me, c)) throw new HttpError(403, 'This call belongs to another team.');
  app.db.run('UPDATE calls SET returned_at = COALESCE(returned_at, ?), returned_by = COALESCE(returned_by, ?), updated_at = ? WHERE id = ?', [nowIso(), me.id, nowIso(), id]);
}
/** Put a call against a ticket, so the ticket shows it. */
export function linkTicket(app: App, me: Employee, id: number, ticketId: string): void {
  const c = getCall(app, id); if (!c) throw new HttpError(404, 'That call was not found.'); if (!canSee(app, me, c)) throw new HttpError(403, 'This call belongs to another person.');
  if (!app.db.get('SELECT 1 FROM tickets WHERE id = ?', [ticketId])) throw new HttpError(404, 'That ticket was not found.');
  app.db.run('UPDATE calls SET ticket_id = ?, updated_at = ? WHERE id = ?', [ticketId, nowIso(), id]);
}

// ---------- Reading ----------
/** A person sees the calls they took or were rung for; leads and management see everyone's. */
export function canSee(app: App, me: Employee, c: Call): boolean { return seesTeam(app, me) || c.employee_id === me.id || c.rung.split(',').includes(me.id) || (c.status === 'missed' && !c.rung && onCallTeam(app, me)); }
export interface CallFilter { show?: 'all' | 'missed' | 'in' | 'out'; who?: string; q?: string; limit?: number }
export function listCalls(app: App, me: Employee, f: CallFilter = {}): Call[] {
  const where: string[] = []; const args: (string | number)[] = [];
  if (!seesTeam(app, me)) { where.push("(c.employee_id = ? OR (',' || c.rung || ',') LIKE ? OR (c.status = 'missed' AND c.rung = ''))"); args.push(me.id, `%,${me.id},%`); }
  else if (f.who) { where.push("(c.employee_id = ? OR (',' || c.rung || ',') LIKE ?)"); args.push(f.who, `%,${f.who},%`); }
  if (f.show === 'missed') where.push("c.status = 'missed' AND c.returned_at IS NULL"); else if (f.show === 'in' || f.show === 'out') { where.push('c.direction = ?'); args.push(f.show); }
  if (f.q) { where.push('(c.number LIKE ? OR cu.name LIKE ? OR l.name LIKE ?)'); const d = digits(f.q); args.push(`%${d || f.q}%`, `%${f.q}%`, `%${f.q}%`); }
  return app.db.all<Call>(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY c.started_at DESC LIMIT ?`, [...args, f.limit || 200]);
}
export const callsOfTicket = (app: App, ticketId: string): Call[] => app.db.all<Call>(`${SELECT} WHERE c.ticket_id = ? ORDER BY c.started_at DESC LIMIT 30`, [ticketId]);
export const callsOfLead = (app: App, leadId: string): Call[] => app.db.all<Call>(`${SELECT} WHERE c.lead_id = ? ORDER BY c.started_at DESC LIMIT 30`, [leadId]);
export const callsOfCustomer = (app: App, customerId: string): Call[] => app.db.all<Call>(`${SELECT} WHERE c.customer_id = ? ORDER BY c.started_at DESC LIMIT 30`, [customerId]);
/** Missed incoming calls nobody has rung back. */
export const missedOpen = (app: App): number => app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM calls WHERE status = 'missed' AND returned_at IS NULL")?.n || 0;
export function today(app: App, me: Employee): { total: number; answered: number; missed: number; minutes: number } {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString(); const rows = listCalls(app, me, { limit: 1000 }).filter((c) => c.started_at >= since);
  return { total: rows.length, answered: rows.filter((c) => c.answered_at).length, missed: rows.filter((c) => c.status === 'missed' && !c.returned_at).length, minutes: Math.round(rows.reduce((a, c) => a + c.seconds, 0) / 60) };
}

export interface Live { id: number; state: 'ringing' | 'answered'; direction: 'in' | 'out'; number: string; name: string; customerId: string | null; leadId: string | null; tickets: { id: string; subject: string }[] }
/** The call that is ringing or in progress for this person right now, for the pop-up. */
export function live(app: App, me: Employee): Live | null {
  if (!watches(app, me)) return null;
  const since = new Date(Date.now() - 90 * 1000).toISOString(); const long = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const c = app.db.get<Call>(`${SELECT} WHERE ((c.status = 'ringing' AND c.updated_at >= ? AND (c.employee_id = ? OR (',' || c.rung || ',') LIKE ?)) OR (c.status = 'answered' AND c.employee_id = ? AND c.started_at >= ?)) ORDER BY c.id DESC LIMIT 1`, [since, me.id, `%,${me.id},%`, me.id, long]);
  if (!c) return null; const p = partyOf(app, c.number);
  return { id: c.id, state: c.status === 'answered' ? 'answered' : 'ringing', direction: c.direction, number: c.number, name: c.customer_name || c.lead_name || '', customerId: c.customer_id, leadId: c.lead_id, tickets: p.openTickets };
}
