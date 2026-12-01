// Pre-sales: leads come in from Excel, are shared out among the callers, called one by one, sent the company's material
// on WhatsApp, followed up with a date and a remark, given a demo, and passed to field sales. From that point the lead is
// a normal deal in the pipeline. Leads are kept apart from deals on purpose: a bought or collected list is mostly people
// who will never buy, and they should not fill the pipeline, the forecast or the customer list.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { atLeast } from '../../lib/roles.ts';
import { parseTable, mapRows } from '../../lib/tabular.ts';
import { buildXlsx } from '../../lib/xlsx.ts';
import { localDateString } from '../../lib/time.ts';
import { getEmployee, type Employee } from '../people/model.ts';
import { stateFor, recordPing } from '../geo/service.ts';
import { createCustomer, createDeal, moveDeal, addActivity, getDeal, STAGE_LABEL as DEAL_LABEL } from '../sales/service.ts';

export type LeadStage = 'new' | 'trying' | 'interested' | 'collateral' | 'demo' | 'demo_done' | 'handed' | 'closed';
export const STAGES: LeadStage[] = ['new', 'trying', 'interested', 'collateral', 'demo', 'demo_done', 'handed', 'closed'];
export const STAGE_LABEL: Record<LeadStage, string> = { new: 'To call', trying: 'Not reached yet', interested: 'Interested', collateral: 'Collateral sent', demo: 'Demo planned', demo_done: 'Demo given', handed: 'With field sales', closed: 'Closed' };
export const OPEN: LeadStage[] = ['new', 'trying', 'interested', 'collateral', 'demo', 'demo_done'];
export type Outcome = 'interested' | 'call_back' | 'no_answer' | 'busy' | 'not_interested' | 'wrong_number';
export const OUTCOMES: { value: Outcome; label: string; closes?: string }[] = [
  { value: 'interested', label: 'Interested' }, { value: 'call_back', label: 'Asked to call back' }, { value: 'no_answer', label: 'No answer' },
  { value: 'busy', label: 'Busy or switched off' }, { value: 'not_interested', label: 'Not interested', closes: 'Not interested' }, { value: 'wrong_number', label: 'Wrong number', closes: 'Wrong number' }];
export const OUTCOME_LABEL: Record<string, string> = Object.fromEntries(OUTCOMES.map((o) => [o.value, o.label]));

export interface Lead {
  id: string; batch_id: number | null; name: string; contact_name: string; phone: string; alt_phone: string; email: string; city: string; state: string; language: string; segment: string; source: string; interest: string; notes: string;
  owner_id: string | null; stage: LeadStage; stage_since: string; next_follow_up: string | null; last_call_at: string | null; calls: number; last_outcome: string; last_remark: string;
  collateral_sent_at: string | null; demo_mode: string; demo_at: string | null; demo_done_at: string | null; closed_reason: string; deal_id: string | null; handed_to: string | null; handed_at: string | null;
  created_by: string | null; created_at: string; updated_at: string; owner_name?: string | null; handed_name?: string | null;
  area: string; pincode: string; lat: number | null; lng: number | null; geo_source?: string; photo: string; visits: number; last_visit_at: string | null;
}
export interface LeadEvent { id: number; lead_id: string; kind: string; outcome: string; remark: string; next_follow_up: string | null; actor_id: string; at: string; actor_name?: string; lat?: number | null; lng?: number | null }
export interface Collateral { id: number; title: string; kind: 'link' | 'file'; url: string; file_name: string; token: string; active: number; created_at: string }

const SELECT = 'SELECT l.*, e.full_name AS owner_name, h.full_name AS handed_name FROM leads l LEFT JOIN employees e ON e.id = l.owner_id LEFT JOIN employees h ON h.id = l.handed_to';
const now = (): string => new Date().toISOString();
const clean = (v: unknown, max = 200): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export const phoneKey = (v: unknown): string => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : ''; };
const title = (s: string): string => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

// ---------- who may do what ----------
const deptCodeOf = (app: App, u: Employee): string => app.db.get<{ code: string }>('SELECT code FROM departments WHERE id = ?', [u.department_id])?.code || '';
/** Pre-sales people, sales managers and the leadership run the lead list: import, share out, see everyone's leads. */
export function canRun(app: App, u: Employee): boolean { return deptCodeOf(app, u) === 'PRE' || atLeast(app.db, u, 'sales', 'manage'); }
/** Anyone who works in sales can be given leads to call, and sees their own. */
export function canWork(app: App, u: Employee): boolean { return canRun(app, u) || atLeast(app.db, u, 'sales', 'work'); }
export function canSee(app: App, u: Employee, l: Lead): boolean { return canRun(app, u) || l.owner_id === u.id; }
const needRun = (app: App, u: Employee): void => { if (!canRun(app, u)) throw new HttpError(403, 'Importing and sharing out leads is for the Pre-sales team and sales managers.'); };
/** The people leads can be given to: Pre-sales first, then the rest of sales. */
export function callers(app: App): { id: string; full_name: string; team: string }[] {
  return app.db.all<{ id: string; full_name: string; team: string; code: string }>("SELECT e.id, e.full_name, d.name AS team, d.code FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND d.code IN ('PRE','SAL') ORDER BY CASE d.code WHEN 'PRE' THEN 0 ELSE 1 END, e.full_name");
}
export function fieldSales(app: App): { id: string; full_name: string; designation: string }[] {
  return app.db.all("SELECT e.id, e.full_name, e.designation FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND d.code = 'SAL' ORDER BY e.full_name");
}

// ---------- reading ----------
export function getLead(app: App, id: string): Lead | undefined { return app.db.get<Lead>(`${SELECT} WHERE l.id = ?`, [id]); }
export function requireLead(app: App, actor: Employee, id: string): Lead {
  const l = getLead(app, id); if (!l) throw new HttpError(404, 'That lead is not on record.');
  if (!canSee(app, actor, l)) throw new HttpError(403, 'This lead is with someone else.');
  return l;
}
export interface LeadFilter { ownerId?: string; unassigned?: boolean; stage?: LeadStage | 'open' | 'due'; batchId?: number; city?: string; language?: string; q?: string; limit?: number; offset?: number }
function whereFor(f: LeadFilter, today: string): { sql: string; params: (string | number)[] } {
  const w: string[] = []; const p: (string | number)[] = [];
  if (f.ownerId) { w.push('l.owner_id = ?'); p.push(f.ownerId); }
  if (f.unassigned) w.push('l.owner_id IS NULL');
  if (f.stage === 'open') w.push(`l.stage IN (${OPEN.map((s) => `'${s}'`).join(',')})`);
  else if (f.stage === 'due') { w.push(`l.stage IN (${OPEN.map((s) => `'${s}'`).join(',')}) AND (l.stage = 'new' OR (l.next_follow_up IS NOT NULL AND l.next_follow_up <= ?))`); p.push(today); }
  else if (f.stage) { w.push('l.stage = ?'); p.push(f.stage); }
  if (f.batchId) { w.push('l.batch_id = ?'); p.push(f.batchId); }
  if (f.city) { w.push('l.city = ?'); p.push(f.city); }
  if (f.language) { w.push('l.language = ?'); p.push(f.language); }
  if (f.q) { w.push('(l.name LIKE ? OR l.contact_name LIKE ? OR l.phone LIKE ? OR l.city LIKE ?)'); const q = `%${f.q}%`; p.push(q, q, q, q); }
  return { sql: w.length ? `WHERE ${w.join(' AND ')}` : '', params: p };
}
/** The order a caller works in: follow-ups that are due (oldest first), then leads never called, then the rest. */
const QUEUE = "ORDER BY CASE WHEN l.next_follow_up IS NOT NULL AND l.next_follow_up <= ? THEN 0 WHEN l.stage = 'new' THEN 1 ELSE 2 END, COALESCE(l.next_follow_up, '9999'), l.created_at, l.id";
export function listLeads(app: App, f: LeadFilter = {}, today = localDateString(new Date())): Lead[] {
  const w = whereFor(f, today); return app.db.all<Lead>(`${SELECT} ${w.sql} ${QUEUE} LIMIT ? OFFSET ?`, [...w.params, today, Math.min(f.limit || 100, 500), f.offset || 0]);
}
export function countLeads(app: App, f: LeadFilter = {}, today = localDateString(new Date())): number { const w = whereFor(f, today); return app.db.get<{ n: number }>(`SELECT count(*) AS n FROM leads l ${w.sql}`, w.params)?.n || 0; }
export function stageCounts(app: App, ownerId?: string): Record<string, number> {
  const out: Record<string, number> = {}; for (const s of STAGES) out[s] = 0;
  for (const r of app.db.all<{ stage: string; n: number }>(`SELECT stage, count(*) AS n FROM leads ${ownerId ? 'WHERE owner_id = ?' : ''} GROUP BY stage`, ownerId ? [ownerId] : [])) out[r.stage] = r.n;
  return out;
}
export function listEvents(app: App, leadId: string): LeadEvent[] { return app.db.all<LeadEvent>('SELECT v.*, e.full_name AS actor_name FROM lead_events v LEFT JOIN employees e ON e.id = v.actor_id WHERE v.lead_id = ? ORDER BY v.id DESC LIMIT 100', [leadId]); }
/** The next lead in this caller's queue after the one they just finished. */
export function nextLead(app: App, ownerId: string, afterId = ''): Lead | undefined {
  return listLeads(app, { ownerId, stage: 'due', limit: 5 }).find((l) => l.id !== afterId);
}
function event(app: App, actor: Employee, leadId: string, kind: string, o: { outcome?: string; remark?: string; next?: string | null } = {}): void {
  app.db.run('INSERT INTO lead_events (lead_id, kind, outcome, remark, next_follow_up, actor_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [leadId, kind, o.outcome || '', clean(o.remark, 1000), o.next || null, actor.id, now()]);
}
function setStage(app: App, l: Lead, stage: LeadStage): void { if (l.stage !== stage) app.db.run('UPDATE leads SET stage = ?, stage_since = ?, updated_at = ? WHERE id = ?', [stage, now(), now(), l.id]); }

// ---------- import from Excel ----------
export const COLUMNS: { key: string; label: string; aliases: string[]; example: string; help?: string }[] = [
  { key: 'name', label: 'Business name', aliases: ['company', 'company name', 'shop', 'shop name', 'business', 'party', 'party name', 'firm', 'firm name', 'customer', 'customer name', 'organisation', 'organization', 'jeweller', 'store'], example: 'Shree Ganesh Jewellers' },
  { key: 'contact_name', label: 'Contact person', aliases: ['contact', 'name', 'owner name', 'person', 'full name'], example: 'Ramesh Shah' },
  { key: 'phone', label: 'Phone', aliases: ['mobile', 'mobile number', 'contact number', 'phone number', 'whatsapp', 'whatsapp number', 'mobile no', 'phone no'], example: '9876543210', help: 'Needed. Rows without a 10-digit number are skipped.' },
  { key: 'alt_phone', label: 'Other phone', aliases: ['alternate number', 'alternate phone', 'landline', 'phone 2', 'mobile 2'], example: '' },
  { key: 'email', label: 'Email', aliases: ['email id', 'mail'], example: 'ramesh@example.com' },
  { key: 'city', label: 'City', aliases: ['location', 'town', 'district', 'place', 'city name'], example: 'Surat', help: 'Needed. Rows without a location are skipped. Used to share leads out by location.' },
  { key: 'area', label: 'Area', aliases: ['locality', 'market', 'address', 'landmark', 'street'], example: 'Zaveri Bazaar' },
  { key: 'pincode', label: 'PIN code', aliases: ['pin', 'pincode', 'postal code', 'zip'], example: '395003' },
  { key: 'state', label: 'State', aliases: ['region'], example: 'Gujarat' },
  { key: 'language', label: 'Language', aliases: ['preferred language', 'speaks'], example: 'Gujarati', help: 'Used to share leads out by language.' },
  { key: 'segment', label: 'Kind of business', aliases: ['segment', 'industry', 'category', 'type'], example: 'Retail jeweller' },
  { key: 'source', label: 'Source', aliases: ['lead source', 'channel', 'campaign', 'list'], example: 'Exhibition list' },
  { key: 'interest', label: 'Interested in', aliases: ['product', 'requirement', 'interest'], example: 'RFID jewellery tags' },
  { key: 'notes', label: 'Notes', aliases: ['remark', 'remarks', 'comment', 'comments'], example: '' }
];
export function template(): Buffer {
  return buildXlsx([{ name: 'Leads', columns: COLUMNS.map((c) => ({ header: c.label, width: Math.max(16, c.label.length + 4) })), rows: [COLUMNS.map((c) => c.example)] },
    { name: 'How to fill', columns: [{ header: 'Column', width: 22 }, { header: 'Notes', width: 80 }], rows: COLUMNS.map((c) => [c.label, c.help || '']) }]);
}
export interface ImportResult { batchId: number; rows: number; added: number; duplicates: number; noPhone: number; noLocation: number; matched: string[] }
export function importLeads(app: App, actor: Employee, filename: string, buf: Buffer): ImportResult {
  needRun(app, actor);
  if (!buf.length) throw new HttpError(400, 'Choose a file first.');
  let table; try { table = parseTable(filename, buf); } catch (e) { throw new HttpError(400, `That file could not be read. Save it as .xlsx or .csv and try again. (${(e as Error).message})`); }
  if (!table.headers.length) throw new HttpError(400, 'The file has no header row.');
  const aliases: Record<string, string[]> = {}; for (const c of COLUMNS) aliases[c.key] = [c.label, ...c.aliases];
  const { objects, matched } = mapRows(table, aliases);
  if (!matched.phone) throw new HttpError(400, `The file needs a Phone column. The columns found were: ${table.headers.join(', ')}.`);
  if (!matched.city) throw new HttpError(400, `The file needs a location column (City, Location, Town or District), because every lead must have a location. The columns found were: ${table.headers.join(', ')}.`);
  if (objects.length > 20000) throw new HttpError(400, 'That is more than 20,000 rows. Split the file and import it in parts.');
  const have = new Set(app.db.all<{ phone: string }>('SELECT phone FROM leads').map((r) => r.phone));
  let added = 0, duplicates = 0, noPhone = 0, noLocation = 0; const at = now();
  const batchId = app.db.transaction(() => {
    const id = Number(app.db.run('INSERT INTO lead_batches (file_name, rows, added, duplicates, no_phone, created_by, created_at) VALUES (?, ?, 0, 0, 0, ?, ?)', [clean(filename, 120) || 'upload', objects.length, actor.id, at]).lastInsertRowid);
    for (const o of objects) {
      const phone = phoneKey(o.phone); if (!phone) { if (Object.values(o).some((v) => String(v).trim())) noPhone++; continue; }
      if (!clean(o.city, 80)) { noLocation++; continue; }
      if (have.has(phone)) { duplicates++; continue; } have.add(phone);
      const contact = clean(o.contact_name, 120); const name = clean(o.name, 160) || contact || `Lead ${phone}`;
      app.db.run(`INSERT INTO leads (id, batch_id, name, contact_name, phone, alt_phone, email, city, state, language, segment, source, interest, notes, area, pincode, stage, stage_since, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`, [app.db.nextId('LD'), id, name, contact, phone, phoneKey(o.alt_phone), clean(o.email, 160).toLowerCase(), title(clean(o.city, 80)), stateFor(app, { state: o.state, pincode: o.pincode, city: o.city }) || title(clean(o.state, 80)), title(clean(o.language, 40)), clean(o.segment, 80), clean(o.source, 80), clean(o.interest, 160), clean(o.notes, 1000), clean(o.area, 160), clean(o.pincode, 10).replace(/\D/g, '').slice(0, 6), at, actor.id, at, at]);
      added++;
    }
    app.db.run('UPDATE lead_batches SET added = ?, duplicates = ?, no_phone = ?, no_location = ? WHERE id = ?', [added, duplicates, noPhone, noLocation, id]);
    return id;
  });
  audit(app.db, { actorId: actor.id, entity: 'lead_batch', entityId: String(batchId), action: 'imported', after: { rows: objects.length, added, duplicates, noPhone, noLocation } });
  return { batchId, rows: objects.length, added, duplicates, noPhone, noLocation, matched: Object.values(matched) };
}
export interface Batch { id: number; file_name: string; rows: number; added: number; duplicates: number; no_phone: number; no_location: number; created_at: string; by: string | null; unassigned: number }
export function listBatches(app: App, limit = 20): Batch[] {
  return app.db.all<Batch>('SELECT b.*, e.full_name AS by, (SELECT count(*) FROM leads l WHERE l.batch_id = b.id AND l.owner_id IS NULL) AS unassigned FROM lead_batches b LEFT JOIN employees e ON e.id = b.created_by ORDER BY b.id DESC LIMIT ?', [limit]);
}
/** One lead typed in by hand (a walk-in, a call that came in). */
export function addLead(app: App, actor: Employee, input: Record<string, unknown>): Lead {
  if (!canWork(app, actor)) throw new HttpError(403, 'Leads are for the Pre-sales and sales teams.');
  const phone = phoneKey(input.phone); if (!phone) throw new HttpError(400, 'Enter a 10-digit phone number.');
  const dup = app.db.get<{ id: string; name: string }>('SELECT id, name FROM leads WHERE phone = ?', [phone]);
  if (dup) throw new HttpError(400, `That number is already on the list as ${dup.name} (${dup.id}).`);
  const contact = clean(input.contact_name, 120); const name = clean(input.name, 160) || contact; if (!name) throw new HttpError(400, 'Enter the business name or the person’s name.');
  if (!clean(input.city, 80)) throw new HttpError(400, 'Enter the location (city or town). Every lead needs one.');
  const id = app.db.nextId('LD'); const at = now();
  app.db.run(`INSERT INTO leads (id, name, contact_name, phone, email, city, state, language, segment, source, interest, notes, owner_id, stage, stage_since, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`,
    [id, name, contact, phone, clean(input.email, 160).toLowerCase(), title(clean(input.city, 80)), stateFor(app, input) || title(clean(input.state, 80)), title(clean(input.language, 40)), clean(input.segment, 80), clean(input.source, 80), clean(input.interest, 160), clean(input.notes, 1000), actor.id, at, actor.id, at, at]);
  if ('area' in input || 'pincode' in input) app.db.run('UPDATE leads SET area = ?, pincode = ? WHERE id = ?', [clean(input.area, 160), clean(input.pincode, 10).replace(/\D/g, '').slice(0, 6), id]);
  return getLead(app, id)!;
}

// ---------- sharing leads out ----------
export interface Group { value: string; n: number }
/** Unassigned open leads grouped by city or by language, for the sharing-out screen. */
export function unassignedGroups(app: App, by: 'city' | 'language', batchId?: number): Group[] {
  return app.db.all<Group>(`SELECT ${by} AS value, count(*) AS n FROM leads WHERE owner_id IS NULL AND stage IN ('new','trying')${batchId ? ' AND batch_id = ?' : ''} GROUP BY ${by} ORDER BY n DESC, value`, batchId ? [batchId] : []);
}
function give(app: App, actor: Employee, ids: string[], ownerId: string): number {
  if (!ids.length) return 0; const at = now(); let n = 0;
  for (let i = 0; i < ids.length; i += 400) { const part = ids.slice(i, i + 400); n += app.db.run(`UPDATE leads SET owner_id = ?, updated_at = ? WHERE id IN (${part.map(() => '?').join(',')})`, [ownerId, at, ...part]).changes; }
  const remark = `Given to ${getEmployee(app.db, ownerId)?.full_name || ownerId}`;
  for (const id of ids) app.db.run("INSERT INTO lead_events (lead_id, kind, outcome, remark, actor_id, at) VALUES (?, 'assign', '', ?, ?, ?)", [id, remark, actor.id, at]);
  return n;
}
const okPerson = (app: App, id: string): boolean => callers(app).some((c) => c.id === id);
export interface ShareInput { method: 'random' | 'city' | 'language'; batchId?: number; people?: string[]; map?: Record<string, string> }
/**
 * Share out the unassigned leads.
 * random: dealt out evenly, in a shuffled order, among the people chosen.
 * city / language: each value goes to the person chosen for it; values with nobody chosen stay unassigned.
 */
export function shareOut(app: App, actor: Employee, input: ShareInput): { given: number; left: number; per: { id: string; name: string; n: number }[] } {
  needRun(app, actor);
  const pool = app.db.all<{ id: string; city: string; language: string }>(`SELECT id, city, language FROM leads WHERE owner_id IS NULL AND stage IN ('new','trying')${input.batchId ? ' AND batch_id = ?' : ''} ORDER BY created_at, id`, input.batchId ? [input.batchId] : []);
  if (!pool.length) throw new HttpError(400, 'There are no unassigned leads to share out.');
  const buckets = new Map<string, string[]>();
  if (input.method === 'random') {
    const people = [...new Set(input.people || [])].filter((id) => okPerson(app, id));
    if (!people.length) throw new HttpError(400, 'Tick at least one person to share the leads among.');
    const ids = pool.map((l) => l.id); for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    ids.forEach((id, i) => { const p = people[i % people.length]; buckets.set(p, [...(buckets.get(p) || []), id]); });
  } else {
    const map = input.map || {}; let any = false;
    for (const l of pool) { const p = map[input.method === 'city' ? l.city : l.language]; if (!p) continue; if (!okPerson(app, p)) throw new HttpError(400, 'One of the people chosen cannot be given leads.'); any = true; buckets.set(p, [...(buckets.get(p) || []), l.id]); }
    if (!any) throw new HttpError(400, `Choose a person for at least one ${input.method === 'city' ? 'location' : 'language'}.`);
  }
  const per: { id: string; name: string; n: number }[] = []; let given = 0;
  app.db.transaction(() => { for (const [p, ids] of buckets) { const n = give(app, actor, ids, p); given += n; per.push({ id: p, name: getEmployee(app.db, p)?.full_name || p, n }); } });
  for (const p of per) if (p.id !== actor.id && p.n) app.notify.send({ employeeId: p.id, title: `${p.n} new lead${p.n === 1 ? '' : 's'} to call`, body: `Given to you by ${actor.full_name}.`, link: '/presales', kind: 'info', email: false });
  audit(app.db, { actorId: actor.id, entity: 'leads', entityId: String(input.batchId || 'all'), action: 'shared_out', after: { method: input.method, per } });
  return { given, left: pool.length - given, per };
}
/** Move chosen leads to one person (also used to take leads back from someone who is away). */
export function reassign(app: App, actor: Employee, ids: string[], ownerId: string): number {
  needRun(app, actor); if (!okPerson(app, ownerId)) throw new HttpError(400, 'Choose who should get these leads.');
  const clean_ = [...new Set(ids)].filter((x) => /^LD-?\w+$/.test(x)).slice(0, 2000); if (!clean_.length) throw new HttpError(400, 'Tick the leads to move.');
  const n = app.db.transaction(() => give(app, actor, clean_, ownerId));
  if (ownerId !== actor.id && n) app.notify.send({ employeeId: ownerId, title: `${n} lead${n === 1 ? '' : 's'} given to you`, body: `By ${actor.full_name}.`, link: '/presales', kind: 'info', email: false });
  return n;
}

// ---------- working a lead ----------
const mine = (app: App, actor: Employee, id: string): Lead => { const l = requireLead(app, actor, id); if (l.stage === 'handed') throw new HttpError(400, 'This lead is with field sales now. Open the deal to carry on.'); return l; };
export function logCall(app: App, actor: Employee, id: string, input: { outcome?: unknown; remark?: unknown; next?: unknown }): Lead {
  const l = mine(app, actor, id); const o = OUTCOMES.find((x) => x.value === input.outcome); if (!o) throw new HttpError(400, 'Choose what happened on the call.');
  const remark = clean(input.remark, 1000); const next = isDay(input.next) ? input.next : null;
  if (o.value === 'call_back' && !next) throw new HttpError(400, 'Choose the date to call back.');
  if (next && next < localDateString(new Date())) throw new HttpError(400, 'The follow-up date is in the past.');
  const at = now();
  app.db.transaction(() => {
    app.db.run('UPDATE leads SET calls = calls + 1, last_call_at = ?, last_outcome = ?, last_remark = ?, next_follow_up = ?, owner_id = COALESCE(owner_id, ?), closed_reason = ?, updated_at = ? WHERE id = ?', [at, o.value, remark, o.closes ? null : next, actor.id, o.closes || '', at, id]);
    event(app, actor, id, 'call', { outcome: o.value, remark, next: o.closes ? null : next });
    if (o.closes) setStage(app, l, 'closed');
    else if (o.value === 'interested') { if (['new', 'trying', 'closed'].includes(l.stage)) setStage(app, l, 'interested'); }
    else if (l.stage === 'new' || l.stage === 'closed') setStage(app, l, 'trying');
  });
  return getLead(app, id)!;
}
/** A follow-up date and remark without a call (for example after a WhatsApp reply). */
export function setFollowUp(app: App, actor: Employee, id: string, input: { next?: unknown; remark?: unknown }): Lead {
  const l = mine(app, actor, id); const next = isDay(input.next) ? input.next : null; const remark = clean(input.remark, 1000);
  if (!next && !remark) throw new HttpError(400, 'Enter a follow-up date or a remark.');
  if (next && next < localDateString(new Date())) throw new HttpError(400, 'The follow-up date is in the past.');
  app.db.run('UPDATE leads SET next_follow_up = COALESCE(?, next_follow_up), last_remark = CASE WHEN ? <> \'\' THEN ? ELSE last_remark END, updated_at = ? WHERE id = ?', [next, remark, remark, now(), l.id]);
  event(app, actor, id, 'follow_up', { remark, next }); return getLead(app, id)!;
}
export function planDemo(app: App, actor: Employee, id: string, input: { mode?: unknown; at?: unknown; remark?: unknown }): Lead {
  const l = mine(app, actor, id); const mode = input.mode === 'offline' ? 'offline' : input.mode === 'online' ? 'online' : ''; if (!mode) throw new HttpError(400, 'Choose online or offline.');
  const raw = String(input.at || ''); const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/.exec(raw); if (!m) throw new HttpError(400, 'Choose the date of the demo.');
  const when = new Date(`${m[1]}T${m[2] || '11:00'}:00+05:30`).toISOString();
  app.db.run('UPDATE leads SET demo_mode = ?, demo_at = ?, demo_done_at = NULL, next_follow_up = ?, updated_at = ? WHERE id = ?', [mode, when, m[1], now(), id]);
  event(app, actor, id, 'demo', { outcome: `planned_${mode}`, remark: clean(input.remark, 1000), next: m[1] }); setStage(app, l, 'demo'); return getLead(app, id)!;
}
export function demoDone(app: App, actor: Employee, id: string, input: { remark?: unknown; next?: unknown }): Lead {
  const l = mine(app, actor, id); if (l.stage !== 'demo') throw new HttpError(400, 'Plan the demo first.');
  const next = isDay(input.next) ? input.next : null;
  app.db.run('UPDATE leads SET demo_done_at = ?, next_follow_up = ?, updated_at = ? WHERE id = ?', [now(), next, now(), id]);
  event(app, actor, id, 'demo', { outcome: 'given', remark: clean(input.remark, 1000), next }); setStage(app, l, 'demo_done'); return getLead(app, id)!;
}
export function closeLead(app: App, actor: Employee, id: string, reason: unknown): Lead {
  const l = mine(app, actor, id); const r = clean(reason, 120); if (!r) throw new HttpError(400, 'Write why this lead is being closed.');
  app.db.run('UPDATE leads SET closed_reason = ?, next_follow_up = NULL, updated_at = ? WHERE id = ?', [r, now(), id]); event(app, actor, id, 'stage', { outcome: 'closed', remark: r }); setStage(app, l, 'closed'); return getLead(app, id)!;
}
export function reopenLead(app: App, actor: Employee, id: string): Lead {
  const l = requireLead(app, actor, id); if (l.stage !== 'closed') return l;
  app.db.run("UPDATE leads SET closed_reason = '', updated_at = ? WHERE id = ?", [now(), id]); event(app, actor, id, 'stage', { outcome: 'reopened' }); setStage(app, l, l.calls ? 'trying' : 'new'); return getLead(app, id)!;
}
export function editLead(app: App, actor: Employee, id: string, input: Record<string, unknown>): Lead {
  const l = requireLead(app, actor, id); const f: string[] = []; const p: (string | null)[] = [];
  const set = (col: string, v: string): void => { f.push(`${col} = ?`); p.push(v); };
  for (const k of ['name', 'contact_name', 'segment', 'source', 'interest'] as const) if (k in input) set(k, clean(input[k], 160));
  for (const k of ['city', 'language'] as const) if (k in input) set(k, title(clean(input[k], 80)));
  if ('state' in input || 'city' in input || 'pincode' in input) { const st = stateFor(app, { state: input.state, pincode: 'pincode' in input ? input.pincode : l.pincode, city: 'city' in input ? input.city : l.city }); if (st || 'state' in input) set('state', st || title(clean(input.state, 80))); }
  if ('city' in input && !clean(input.city, 80)) throw new HttpError(400, 'The location cannot be empty.');
  if ('area' in input) set('area', clean(input.area, 160)); if ('pincode' in input) set('pincode', clean(input.pincode, 10).replace(/\D/g, '').slice(0, 6));
  if ('email' in input) set('email', clean(input.email, 160).toLowerCase()); if ('notes' in input) set('notes', clean(input.notes, 1000));
  if ('alt_phone' in input) set('alt_phone', phoneKey(input.alt_phone));
  if ('phone' in input && String(input.phone ?? '').trim() && phoneKey(input.phone) !== l.phone) {
    const ph = phoneKey(input.phone); if (!ph) throw new HttpError(400, 'The phone number needs 10 digits.');
    const dup = app.db.get<{ id: string; name: string }>('SELECT id, name FROM leads WHERE phone = ? AND id <> ?', [ph, id]); if (dup) throw new HttpError(400, `That number is already on the list as ${dup.name} (${dup.id}).`);
    set('phone', ph);
  }
  if ('name' in input && !clean(input.name, 160)) throw new HttpError(400, 'The business name cannot be empty.');
  if (!f.length) return l; app.db.run(`UPDATE leads SET ${f.join(', ')}, updated_at = ? WHERE id = ?`, [...p, now(), id]); return getLead(app, id)!;
}

// ---------- a visit in person, entered on the phone in under a minute ----------
export type VisitOutcome = 'interested' | 'wants_demo' | 'come_later' | 'not_interested' | 'not_available';
export const VISIT_OUTCOMES: { value: VisitOutcome; label: string }[] = [{ value: 'interested', label: 'Interested' }, { value: 'wants_demo', label: 'Wants a demo' }, { value: 'come_later', label: 'Come back later' }, { value: 'not_available', label: 'Owner not there' }, { value: 'not_interested', label: 'Not interested' }];
export const VISIT_LABEL: Record<string, string> = Object.fromEntries(VISIT_OUTCOMES.map((o) => [o.value, o.label]));
const photoDir = (app: App): string => join(app.cfg.dataDir, 'vault', 'leads');
const isJpegOrPng = (b: Buffer): string => (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.length > 8 && b[0] === 0x89 && b[1] === 0x50 ? 'png' : '');
export interface VisitInput { state?: unknown; name?: unknown; contact_name?: unknown; phone?: unknown; city?: unknown; area?: unknown; outcome?: unknown; remark?: unknown; next?: unknown; lat?: unknown; lng?: unknown; photo?: Buffer | null; interest?: unknown }
/**
 * Record a visit. If the phone number is already on the list the visit is added to that lead; otherwise a new lead is
 * made, owned by the visitor. Location (city or town) is always needed; the phone's position is kept when it is given.
 */
export function logVisit(app: App, actor: Employee, input: VisitInput): { lead: Lead; existing: boolean } {
  if (!canWork(app, actor)) throw new HttpError(403, 'Visits are entered by the Pre-sales and sales teams.');
  const o = VISIT_OUTCOMES.find((x) => x.value === input.outcome); if (!o) throw new HttpError(400, 'Choose what happened at the visit.');
  const name = clean(input.name, 160); const contact = clean(input.contact_name, 120); const city = title(clean(input.city, 80)); const phoneRaw = String(input.phone ?? '').trim(); const phone = phoneKey(phoneRaw);
  if (!name && !contact) throw new HttpError(400, 'Enter the shop or business name.');
  if (!city) throw new HttpError(400, 'Enter the location (city or town).');
  if (phoneRaw && !phone) throw new HttpError(400, 'The phone number needs 10 digits. Leave it empty if you did not get one.');
  const next = isDay(input.next) ? input.next : null; if (next && next < localDateString(new Date())) throw new HttpError(400, 'The follow-up date is in the past.');
  const lat = Number(input.lat), lng = Number(input.lng); const here = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0);
  let photo = ''; const buf = input.photo && input.photo.length ? input.photo : null;
  if (buf) { const ext = isJpegOrPng(buf); if (!ext) throw new HttpError(400, 'The photo could not be read. Take it again.'); if (buf.length > 3 * 1024 * 1024) throw new HttpError(400, 'The photo is too large.'); mkdirSync(photoDir(app), { recursive: true }); photo = `${randomBytes(12).toString('hex')}.${ext}`; writeFileSync(join(photoDir(app), photo), buf); }
  const at = now(); const remark = clean(input.remark, 1000); const closes = o.value === 'not_interested';
  let id = phone ? app.db.get<{ id: string }>('SELECT id FROM leads WHERE phone = ?', [phone])?.id || '' : ''; const existing = !!id;
  app.db.transaction(() => {
    if (!id) {
      id = app.db.nextId('LD');
      app.db.run(`INSERT INTO leads (id, name, contact_name, phone, city, state, area, interest, source, owner_id, stage, stage_since, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Field visit', ?, 'new', ?, ?, ?, ?)`, [id, name || contact, contact, phone, city, stateFor(app, { state: input.state, city }), clean(input.area, 160), clean(input.interest, 160), actor.id, at, actor.id, at, at]);
    }
    const l = getLead(app, id)!;
    if (l.stage === 'handed') throw new HttpError(400, `${l.name} is already a deal with ${l.handed_name || 'field sales'} (${l.deal_id}). Log the visit on the deal.`);
    app.db.run(`UPDATE leads SET visits = visits + 1, last_visit_at = ?, last_outcome = ?, last_remark = CASE WHEN ? <> '' THEN ? ELSE last_remark END, next_follow_up = ?, owner_id = COALESCE(owner_id, ?), closed_reason = ?,
      lat = COALESCE(?, lat), lng = COALESCE(?, lng), geo_source = CASE WHEN ? IS NOT NULL THEN 'visit' ELSE geo_source END, photo = CASE WHEN ? <> '' THEN ? ELSE photo END, area = CASE WHEN area = '' THEN ? ELSE area END, updated_at = ? WHERE id = ?`,
      [at, o.value, remark, remark, closes ? null : next, actor.id, closes ? 'Not interested' : '', here ? lat : null, here ? lng : null, here ? lat : null, photo, photo, clean(input.area, 160), at, id]);
    app.db.run('INSERT INTO lead_events (lead_id, kind, outcome, remark, next_follow_up, actor_id, at, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, 'visit', o.value, remark, closes ? null : next, actor.id, at, here ? lat : null, here ? lng : null]);
    if (here) recordPing(app, actor, { lat, lng, source: 'visit', ref: id, label: l.name, at: new Date(at) });
    if (closes) setStage(app, l, 'closed'); else if (o.value === 'interested' || o.value === 'wants_demo') { if (['new', 'trying', 'closed'].includes(l.stage)) setStage(app, l, 'interested'); } else if (l.stage === 'new' || l.stage === 'closed') setStage(app, l, 'trying');
  });
  return { lead: getLead(app, id)!, existing };
}
export function leadPhoto(app: App, actor: Employee, id: string): { body: Buffer; mime: string } | null {
  const l = requireLead(app, actor, id); if (!/^[0-9a-f]{24}\.(jpg|png)$/.test(l.photo)) return null; const p = join(photoDir(app), l.photo);
  return existsSync(p) ? { body: readFileSync(p), mime: l.photo.endsWith('png') ? 'image/png' : 'image/jpeg' } : null;
}
/** Visits this person entered today, newest first, and the places they have used lately (for one-tap location). */
export function myVisitsToday(app: App, actorId: string, today = localDateString(new Date())): { id: string; name: string; city: string; outcome: string; at: string }[] {
  return app.db.all("SELECT l.id, l.name, l.city, v.outcome, v.at FROM lead_events v JOIN leads l ON l.id = v.lead_id WHERE v.kind = 'visit' AND v.actor_id = ? AND v.at >= ? ORDER BY v.id DESC LIMIT 50", [actorId, new Date(`${today}T00:00:00+05:30`).toISOString()]);
}
export function recentCities(app: App, actorId: string): string[] {
  const mine = app.db.all<{ city: string }>("SELECT l.city FROM lead_events v JOIN leads l ON l.id = v.lead_id WHERE v.actor_id = ? AND l.city <> '' GROUP BY l.city ORDER BY max(v.id) DESC LIMIT 6", [actorId]).map((r) => r.city);
  const all = app.db.all<{ city: string }>("SELECT city FROM leads WHERE city <> '' GROUP BY city ORDER BY count(*) DESC LIMIT 40").map((r) => r.city);
  return [...new Set([...mine, ...all])];
}

// ---------- collateral, sent on WhatsApp ----------
const MAX_FILE = 5 * 1024 * 1024; const FILE_OK = /\.(pdf|png|jpe?g|webp|pptx?|docx?|mp4)$/i;
const dir = (app: App): string => join(app.cfg.dataDir, 'vault', 'collateral');
export function listCollateral(app: App, all = false): Collateral[] { return app.db.all<Collateral>(`SELECT * FROM collaterals ${all ? '' : 'WHERE active = 1'} ORDER BY active DESC, title`); }
export function saveCollateral(app: App, actor: Employee, input: { title?: unknown; url?: unknown; fileName?: unknown; file?: Buffer | null }): Collateral {
  needRun(app, actor); const t = clean(input.title, 100); if (t.length < 2) throw new HttpError(400, 'Give it a name, such as "Product brochure".');
  const url = clean(input.url, 500); const file = input.file && input.file.length ? input.file : null;
  if (!file && !/^https:\/\/[^\s]+$/i.test(url)) throw new HttpError(400, 'Add a file, or paste a link that starts with https://');
  let fileName = ''; const token = randomBytes(18).toString('base64url');
  if (file) {
    fileName = clean(input.fileName, 120).replace(/[^\w.\- ]/g, '_'); if (!FILE_OK.test(fileName)) throw new HttpError(400, 'That kind of file cannot be added. Use a PDF, picture, PowerPoint, Word file or MP4.');
    if (file.length > MAX_FILE) throw new HttpError(400, 'That file is over 5 MB. Make it smaller, or put it on your website or Drive and paste the link instead.');
    mkdirSync(dir(app), { recursive: true }); writeFileSync(join(dir(app), token), file);
  }
  const id = Number(app.db.run('INSERT INTO collaterals (title, kind, url, file_name, token, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)', [t, file ? 'file' : 'link', file ? '' : url, fileName, token, actor.id, now()]).lastInsertRowid);
  audit(app.db, { actorId: actor.id, entity: 'collateral', entityId: String(id), action: 'added', after: { title: t } });
  return app.db.get<Collateral>('SELECT * FROM collaterals WHERE id = ?', [id])!;
}
export function removeCollateral(app: App, actor: Employee, id: number): void {
  needRun(app, actor); const c = app.db.get<Collateral>('SELECT * FROM collaterals WHERE id = ?', [id]); if (!c) return;
  // Links already sent to customers stop working, which is what removing it means.
  app.db.run('UPDATE collaterals SET active = 0 WHERE id = ?', [id]); if (c.kind === 'file') { try { unlinkSync(join(dir(app), c.token)); } catch { /* already gone */ } }
  audit(app.db, { actorId: actor.id, entity: 'collateral', entityId: String(id), action: 'removed' });
}
/** The file behind a public collateral link. Only active files are served, by their unguessable token. */
export function collateralFile(app: App, token: string): { body: Buffer; name: string } | null {
  if (!/^[\w-]{16,40}$/.test(token)) return null; const c = app.db.get<Collateral>("SELECT * FROM collaterals WHERE token = ? AND active = 1 AND kind = 'file'", [token]);
  const p = join(dir(app), token); return c && existsSync(p) ? { body: readFileSync(p), name: c.file_name } : null;
}
export const collateralLink = (app: App, c: Collateral): string => (c.kind === 'file' ? `${app.cfg.baseUrl}/c/${c.token}` : c.url);
export const DEFAULT_MESSAGE = 'Hello {name}, this is {me} from Sparkle RFID (Loyal String). Thank you for your time on the call. As discussed, here are the details:\n\n{links}\n\nPlease have a look and I will call you again. You can also reply here with any question.';
export function waMessage(app: App, actor: Employee, l: Lead, items: Collateral[], custom = ''): string {
  const links = items.map((c) => `${c.title}: ${collateralLink(app, c)}`).join('\n');
  const text = (custom.trim() || getMessage(app)).replace(/\{name\}/g, l.contact_name || l.name).replace(/\{me\}/g, actor.full_name.split(' ')[0]).replace(/\{company\}/g, l.name);
  return text.includes('{links}') ? text.replace(/\{links\}/g, links) : `${text}\n\n${links}`;
}
export function getMessage(app: App): string { return app.db.get<{ value: string }>("SELECT value FROM presales_settings WHERE key = 'message'")?.value || DEFAULT_MESSAGE; }
export function saveMessage(app: App, actor: Employee, text: unknown): void {
  needRun(app, actor); const t = String(text ?? '').trim().slice(0, 1200); if (t.length < 10) throw new HttpError(400, 'The message is too short.');
  app.db.run("INSERT INTO presales_settings (key, value) VALUES ('message', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [t]);
}
/** Record that collateral went out, and return the WhatsApp link that opens the chat with the message ready to send. */
export function sendCollateral(app: App, actor: Employee, id: string, collateralIds: number[], custom = ''): { lead: Lead; wa: string; text: string } {
  const l = mine(app, actor, id); const items = listCollateral(app).filter((c) => collateralIds.includes(c.id));
  if (!l.phone) throw new HttpError(400, 'This lead has no phone number yet. Add it under Edit details, then send.');
  if (!items.length) throw new HttpError(400, 'Tick at least one item to send.');
  const text = waMessage(app, actor, l, items, custom); const at = now();
  app.db.run('UPDATE leads SET collateral_sent_at = ?, owner_id = COALESCE(owner_id, ?), updated_at = ? WHERE id = ?', [at, actor.id, at, id]);
  event(app, actor, id, 'whatsapp', { outcome: 'collateral', remark: items.map((c) => c.title).join(', ') });
  if (['new', 'trying', 'interested', 'closed'].includes(l.stage)) setStage(app, l, 'collateral');
  return { lead: getLead(app, id)!, wa: `https://wa.me/91${l.phone}?text=${encodeURIComponent(text)}`, text };
}

// ---------- passing a lead to field sales ----------
export function handToSales(app: App, actor: Employee, id: string, input: { toId?: unknown; note?: unknown; value?: unknown; title?: unknown }): Lead {
  const l = mine(app, actor, id); const to = getEmployee(app.db, String(input.toId || ''));
  if (!to || to.status !== 'active' || !fieldSales(app).some((f) => f.id === to.id)) throw new HttpError(400, 'Choose the field sales person to pass this lead to.');
  const value = Math.max(0, Number(input.value) || 0); const note = clean(input.note, 1000);
  const history = listEvents(app, id).slice(0, 12).reverse().map((e) => `${e.at.slice(0, 10)} ${e.kind === 'call' ? `Call: ${OUTCOME_LABEL[e.outcome] || e.outcome}` : e.kind === 'whatsapp' ? 'Collateral sent on WhatsApp' : e.kind === 'demo' ? `Demo ${e.outcome.replace('planned_', 'planned, ')}` : e.kind === 'visit' ? `Visit: ${VISIT_LABEL[e.outcome] || e.outcome}` : e.kind}${e.remark ? ` — ${e.remark}` : ''}`).join('\n');
  app.db.transaction(() => {
    const cust = createCustomer(app, actor, { name: l.name, city: l.city, segment: l.segment, contact_name: l.contact_name, phone: l.phone, email: l.email, source: l.source || 'Pre-sales', owner_id: to.id });
    const deal = createDeal(app, actor, { customerId: cust.id, title: clean(input.title, 160) || l.interest || 'Enquiry from Pre-sales', value, source: l.source || 'Pre-sales', ownerId: to.id, nextStep: note || 'Call the customer: passed on by Pre-sales' });
    app.db.run("UPDATE customers SET area = CASE WHEN area = '' THEN ? ELSE area END, state = CASE WHEN state = '' THEN ? ELSE state END, pincode = CASE WHEN pincode = '' THEN ? ELSE pincode END, lat = COALESCE(lat, ?), lng = COALESCE(lng, ?), geo_source = CASE WHEN lat IS NULL THEN ? ELSE geo_source END WHERE id = ?", [l.area, l.state, l.pincode, l.lat, l.lng, l.geo_source || '', cust.id]);
    moveDeal(app, actor, deal.id, 'contacted');
    addActivity(app, actor, { dealId: deal.id, kind: 'note', notes: `Passed on by Pre-sales (${actor.full_name}), lead ${l.id}. ${l.contact_name ? `Contact: ${l.contact_name}, ` : ''}${l.phone}${l.language ? `, speaks ${l.language}` : ''}.${note ? `\n${note}` : ''}${history ? `\n\nWhat happened so far:\n${history}` : ''}` });
    app.db.run('UPDATE leads SET deal_id = ?, handed_to = ?, handed_at = ?, next_follow_up = NULL, updated_at = ? WHERE id = ?', [deal.id, to.id, now(), now(), id]);
    event(app, actor, id, 'handover', { outcome: deal.id, remark: `Passed to ${to.full_name}${note ? `: ${note}` : ''}` });
    setStage(app, l, 'handed');
  });
  return getLead(app, id)!;
}
/** Where the deal has reached, for a lead that was passed on. */
export function dealProgress(app: App, l: Lead): { id: string; stage: string; owner: string } | null {
  if (!l.deal_id) return null; const d = getDeal(app, l.deal_id); return d ? { id: d.id, stage: DEAL_LABEL[d.stage] || d.stage, owner: d.owner_name || '' } : null;
}

// ---------- the team at a glance ----------
export interface CallerRow { id: string; name: string; open: number; toCall: number; due: number; callsToday: number; callsMonth: number; collateral: number; demos: number; handed: number; visitsToday: number; visitsMonth: number }
export function teamBoard(app: App, today = localDateString(new Date())): CallerRow[] {
  const dayStart = new Date(`${today}T00:00:00+05:30`).toISOString(); const monthStart = new Date(`${today.slice(0, 7)}-01T00:00:00+05:30`).toISOString();
  const rows = new Map<string, CallerRow>(); const row = (id: string): CallerRow => { let r = rows.get(id); if (!r) { r = { id, name: getEmployee(app.db, id)?.full_name || id, open: 0, toCall: 0, due: 0, callsToday: 0, callsMonth: 0, collateral: 0, demos: 0, handed: 0, visitsToday: 0, visitsMonth: 0 }; rows.set(id, r); } return r; };
  for (const c of callers(app).filter((x) => x.team === 'Pre-sales')) row(c.id);
  for (const l of app.db.all<{ owner_id: string; stage: string; next_follow_up: string | null }>(`SELECT owner_id, stage, next_follow_up FROM leads WHERE owner_id IS NOT NULL AND stage IN (${OPEN.map((s) => `'${s}'`).join(',')})`)) { const r = row(l.owner_id); r.open++; if (l.stage === 'new') r.toCall++; if (l.next_follow_up && l.next_follow_up <= today) r.due++; }
  for (const e of app.db.all<{ actor_id: string; kind: string; outcome: string; at: string }>("SELECT actor_id, kind, outcome, at FROM lead_events WHERE at >= ? AND kind IN ('call','whatsapp','demo','handover','visit')", [monthStart])) {
    const r = row(e.actor_id); if (e.kind === 'call') { r.callsMonth++; if (e.at >= dayStart) r.callsToday++; } else if (e.kind === 'visit') { r.visitsMonth++; if (e.at >= dayStart) r.visitsToday++; } else if (e.kind === 'whatsapp') r.collateral++; else if (e.kind === 'demo' && e.outcome === 'given') r.demos++; else if (e.kind === 'handover') r.handed++;
  }
  return [...rows.values()].sort((a, b) => (b.callsToday + b.visitsToday) - (a.callsToday + a.visitsToday) || a.name.localeCompare(b.name));
}
