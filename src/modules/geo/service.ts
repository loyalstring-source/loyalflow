// Places and positions: working out a state, PIN-code positions, Google address lookup, where field staff were
// during the working day, and what is near a given spot.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { parseCsv } from '../../lib/tabular.ts';
import { localDateString } from '../../lib/time.ts';
import { isExecutive } from '../../lib/scope.ts';
import { atLeast } from '../../lib/roles.ts';
import { getEmployee, type Employee } from '../people/model.ts';
import { STATES, stateName, stateOfPin, stateOfCity } from './india.ts';

export function km(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371, d = Math.PI / 180; const a = Math.sin(((lat2 - lat1) * d) / 2) ** 2 + Math.cos(lat1 * d) * Math.cos(lat2 * d) * Math.sin(((lng2 - lng1) * d) / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(a));
}
export const validPos = (lat: unknown, lng: unknown): boolean => { const a = Number(lat), b = Number(lng); return lat !== null && lng !== null && lat !== '' && lng !== '' && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a !== 0 || b !== 0); };
const setting = (app: App, key: string): string => app.db.get<{ value: string }>('SELECT value FROM geo_settings WHERE key = ?', [key])?.value || '';
const saveSetting = (app: App, key: string, value: string): void => { app.db.run('INSERT INTO geo_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]); };

// ---------- the state of a place ----------
/** Work the state out: what was typed, then the PIN code, then the PIN list, then a place already on record, then well-known cities. */
export function stateFor(app: App, o: { state?: unknown; pincode?: unknown; city?: unknown }): string {
  const typed = stateName(o.state); if (typed) return typed;
  const pin = String(o.pincode ?? '').replace(/\D/g, ''); const byPin = stateOfPin(pin); if (byPin) return byPin;
  const city = String(o.city ?? '').trim(); if (!city) return '';
  const seen = app.db.get<{ state: string }>("SELECT state FROM leads WHERE city = ? COLLATE NOCASE AND state <> '' GROUP BY state ORDER BY count(*) DESC LIMIT 1", [city])?.state
    || app.db.get<{ state: string }>("SELECT state FROM customers WHERE city = ? COLLATE NOCASE AND state <> '' GROUP BY state ORDER BY count(*) DESC LIMIT 1", [city])?.state;
  return stateName(seen) || stateOfCity(city);
}
/** Fill the state on leads and customers that have none, wherever it can be worked out. Returns how many were filled. */
export function fillStates(app: App): number {
  let n = 0;
  for (const t of ['leads', 'customers']) for (const r of app.db.all<{ id: string; city: string; pincode: string; state: string }>(`SELECT id, city, pincode, state FROM ${t} WHERE state = '' OR state IS NULL OR state NOT IN (${STATES.map(() => '?').join(',')})`, STATES.map((s) => s.name))) {
    const s = stateFor(app, r); if (s && s !== r.state) { app.db.run(`UPDATE ${t} SET state = ? WHERE id = ?`, [s, r.id]); n++; }
  }
  return n;
}

// ---------- hotspots: leads by state and by place ----------
export interface StateCount { code: string; name: string; col: number; row: number; leads: number; open: number; never: number; interested: number; handed: number; won: number; customers: number }
export interface PlaceCount { city: string; leads: number; open: number; never: number; interested: number; demo: number; handed: number; won: number; customers: number }
export interface Hotspots { states: StateCount[]; max: number; total: number; unknown: number; unknownCities: { city: string; n: number }[] }
interface LRow { state: string; city: string; stage: string; won: number }
function leadRows(app: App, f: { ownerId?: string; source?: string; from?: string; to?: string }): LRow[] {
  const w: string[] = []; const p: string[] = [];
  if (f.ownerId) { w.push('l.owner_id = ?'); p.push(f.ownerId); } if (f.source) { w.push('l.source = ?'); p.push(f.source); }
  if (f.from) { w.push("date(l.created_at, '+330 minutes') >= ?"); p.push(f.from); } if (f.to) { w.push("date(l.created_at, '+330 minutes') <= ?"); p.push(f.to); }
  return app.db.all<LRow>(`SELECT l.state, l.city, l.stage, CASE WHEN d.stage = 'won' THEN 1 ELSE 0 END AS won FROM leads l LEFT JOIN deals d ON d.id = l.deal_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''}`, p);
}
const OPENS = new Set(['new', 'trying', 'interested', 'collateral', 'demo', 'demo_done']); const KEEN = new Set(['interested', 'collateral', 'demo', 'demo_done']);
export function hotspots(app: App, f: { ownerId?: string; source?: string; from?: string; to?: string } = {}): Hotspots {
  const rows = leadRows(app, f); const by = new Map(STATES.map((s) => [s.name, { code: s.code, name: s.name, col: s.col, row: s.row, leads: 0, open: 0, never: 0, interested: 0, handed: 0, won: 0, customers: 0 } as StateCount]));
  let unknown = 0; const unk = new Map<string, number>();
  for (const r of rows) { const s = by.get(r.state); if (!s) { unknown++; unk.set(r.city, (unk.get(r.city) || 0) + 1); continue; } s.leads++; if (OPENS.has(r.stage)) s.open++; if (r.stage === 'new') s.never++; if (KEEN.has(r.stage)) s.interested++; if (r.stage === 'handed') s.handed++; if (r.won) s.won++; }
  for (const c of app.db.all<{ state: string; n: number }>("SELECT state, count(*) AS n FROM customers WHERE state <> '' GROUP BY state")) { const s = by.get(c.state); if (s) s.customers = c.n; }
  const states = [...by.values()];
  return { states, max: Math.max(0, ...states.map((s) => s.leads)), total: rows.length, unknown, unknownCities: [...unk].map(([city, n]) => ({ city, n })).sort((a, b) => b.n - a.n).slice(0, 30) };
}
export function places(app: App, state: string, f: { ownerId?: string; source?: string; from?: string; to?: string } = {}): PlaceCount[] {
  const by = new Map<string, PlaceCount>(); const get = (city: string): PlaceCount => { let p = by.get(city); if (!p) { p = { city, leads: 0, open: 0, never: 0, interested: 0, demo: 0, handed: 0, won: 0, customers: 0 }; by.set(city, p); } return p; };
  for (const r of leadRows(app, f)) { if (r.state !== state) continue; const p = get(r.city || 'Not filled in'); p.leads++; if (OPENS.has(r.stage)) p.open++; if (r.stage === 'new') p.never++; if (KEEN.has(r.stage)) p.interested++; if (r.stage === 'demo' || r.stage === 'demo_done') p.demo++; if (r.stage === 'handed') p.handed++; if (r.won) p.won++; }
  for (const c of app.db.all<{ city: string; n: number }>('SELECT city, count(*) AS n FROM customers WHERE state = ? GROUP BY city', [state])) get(c.city || 'Not filled in').customers = c.n;
  return [...by.values()].sort((a, b) => b.leads - a.leads || b.customers - a.customers || a.city.localeCompare(b.city));
}
/** Set the state for every lead and customer in a city that has none (used to clear the "state not known" list). */
export function setCityState(app: App, actor: Employee, city: string, state: string): number {
  const s = stateName(state); if (!s) throw new HttpError(400, 'Choose a state.');
  const n = app.db.run("UPDATE leads SET state = ?, updated_at = ? WHERE city = ? COLLATE NOCASE AND (state = '' OR state IS NULL)", [s, new Date().toISOString(), city]).changes + app.db.run("UPDATE customers SET state = ? WHERE city = ? COLLATE NOCASE AND (state = '' OR state IS NULL)", [s, city]).changes;
  audit(app.db, { actorId: actor.id, entity: 'place', entityId: city.slice(0, 80), action: 'state_set', after: { state: s, n } }); return n;
}

// ---------- positions from PIN codes ----------
export function pinCount(app: App): number { return app.db.get<{ n: number }>('SELECT count(*) AS n FROM pin_codes')?.n || 0; }
/** Load a PIN list (India Post's directory, or any sheet with PIN, latitude and longitude). Several post offices in one PIN are averaged. */
export function loadPins(app: App, text: string): { pins: number; rows: number } {
  const t = parseCsv(text); const h = t.headers.map((x) => x.toLowerCase().replace(/[^a-z]/g, ''));
  const cPin = h.findIndex((x) => x === 'pincode' || x === 'pin' || x === 'postalcode'), cLat = h.findIndex((x) => x.startsWith('lat')), cLng = h.findIndex((x) => x.startsWith('lon') || x.startsWith('lng')), cDist = h.findIndex((x) => x.startsWith('district')), cState = h.findIndex((x) => x.startsWith('state') || x === 'circlename');
  if (cPin < 0 || cLat < 0 || cLng < 0) throw new HttpError(400, 'The PIN list needs columns for Pincode, Latitude and Longitude.');
  const acc = new Map<string, { lat: number; lng: number; n: number; district: string; state: string }>();
  for (const r of t.rows) { const pin = (r[cPin] || '').replace(/\D/g, ''); const lat = Number(r[cLat]), lng = Number(r[cLng]);
    // India lies between about 6–37° north and 68–98° east; anything else in the file is a typing error.
    if (pin.length !== 6 || !(lat > 6 && lat < 37.5 && lng > 68 && lng < 98)) continue;
    const a = acc.get(pin) || { lat: 0, lng: 0, n: 0, district: cDist >= 0 ? (r[cDist] || '').trim() : '', state: stateName(cState >= 0 ? r[cState] : '') || stateOfPin(pin) }; a.lat += lat; a.lng += lng; a.n++; acc.set(pin, a); }
  if (!acc.size) throw new HttpError(400, 'No usable lines were found: each needs a six-digit PIN and a latitude and longitude inside India.');
  app.db.transaction(() => { for (const [pin, a] of acc) app.db.run('INSERT INTO pin_codes (pin, lat, lng, district, state) VALUES (?, ?, ?, ?, ?) ON CONFLICT(pin) DO UPDATE SET lat = excluded.lat, lng = excluded.lng, district = excluded.district, state = excluded.state', [pin, Math.round((a.lat / a.n) * 1e5) / 1e5, Math.round((a.lng / a.n) * 1e5) / 1e5, a.district.slice(0, 60), a.state]); });
  return { pins: acc.size, rows: t.rows.length };
}
/** If the developer has put `pincodes.csv` in the data folder, load it once (and again when the file changes). */
export function loadPinFile(app: App): { pins: number } | null {
  const file = join(app.cfg.dataDir, 'pincodes.csv'); if (!existsSync(file)) return null;
  const stamp = String(statSync(file).mtimeMs); if (setting(app, 'pin_file') === stamp && pinCount(app) > 0) return null;
  const buf = readFileSync(file); const r = loadPins(app, buf.toString('utf8').includes('�') ? buf.toString('latin1') : buf.toString('utf8')); saveSetting(app, 'pin_file', stamp); return { pins: r.pins };
}
/** Give leads and customers that have a PIN code but no position the middle of their PIN area. A position from a visit or from Google is never replaced. */
export function fillFromPins(app: App): number {
  if (!pinCount(app)) return 0; let n = 0;
  for (const t of ['leads', 'customers']) n += app.db.run(`UPDATE ${t} SET lat = (SELECT lat FROM pin_codes WHERE pin = ${t}.pincode), lng = (SELECT lng FROM pin_codes WHERE pin = ${t}.pincode), geo_source = 'pin' WHERE lat IS NULL AND pincode <> '' AND EXISTS (SELECT 1 FROM pin_codes WHERE pin = ${t}.pincode)`).changes;
  return n;
}

// ---------- positions from Google's address lookup ----------
export const googleKey = (): string => (process.env.GOOGLE_MAPS_KEY || '').trim();
export const googleHook: { fetch: (url: string) => Promise<{ status: string; results?: { geometry?: { location?: { lat: number; lng: number } }; partial_match?: boolean }[] }> } = {
  fetch: async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(8000) }); return await r.json() as never; }
};
export interface GeoRun { looked: number; found: number; left: number; stopped: string }
/** Look up the next batch of addresses that have no position, or only a PIN-area one. Runs only when a key is set on the server. */
export async function googleLookup(app: App, limit = 100): Promise<GeoRun> {
  const key = googleKey(); if (!key) throw new HttpError(400, 'Google lookup is not switched on. The developer adds GOOGLE_MAPS_KEY to the server settings.');
  const todo: { t: string; id: string; name: string; area: string; city: string; state: string; pincode: string }[] = [];
  for (const t of ['customers', 'leads']) todo.push(...app.db.all<{ id: string; name: string; area: string; city: string; state: string; pincode: string }>(`SELECT id, name, area, city, state, pincode FROM ${t} WHERE geo_source IN ('', 'pin') AND city <> '' ORDER BY ${t === 'leads' ? "CASE WHEN stage IN ('interested','collateral','demo','demo_done') THEN 0 ELSE 1 END, " : ''}id LIMIT ?`, [limit]).map((r) => ({ ...r, t })));
  let looked = 0, found = 0, stopped = '';
  for (const r of todo.slice(0, limit)) {
    const address = [r.name, r.area, r.city, r.state, r.pincode, 'India'].filter(Boolean).join(', '); looked++;
    let res; try { res = await googleHook.fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&region=in&components=country:IN&key=${encodeURIComponent(key)}`); } catch (e) { stopped = `Google could not be reached (${(e as Error).message}).`; break; }
    if (res.status === 'OVER_QUERY_LIMIT' || res.status === 'OVER_DAILY_LIMIT' || res.status === 'REQUEST_DENIED') { stopped = res.status === 'REQUEST_DENIED' ? 'Google refused the key. Check that the Geocoding API is enabled for it.' : 'Google’s limit for today is used up.'; break; }
    const loc = res.results?.[0]?.geometry?.location;
    // "google_none" marks an address Google could not place, so it is not asked for again and again.
    if (res.status === 'OK' && loc && validPos(loc.lat, loc.lng) && loc.lat > 6 && loc.lat < 37.5 && loc.lng > 68 && loc.lng < 98) { app.db.run(`UPDATE ${r.t} SET lat = ?, lng = ?, geo_source = 'google' WHERE id = ?`, [loc.lat, loc.lng, r.id]); found++; }
    else app.db.run(`UPDATE ${r.t} SET geo_source = ? WHERE id = ? AND geo_source = ''`, ['google_none', r.id]);
  }
  const left = (app.db.get<{ n: number }>("SELECT (SELECT count(*) FROM leads WHERE geo_source IN ('', 'pin') AND city <> '') + (SELECT count(*) FROM customers WHERE geo_source IN ('', 'pin') AND city <> '') AS n")?.n) || 0;
  return { looked, found, left, stopped };
}
export interface GeoStatus { leads: number; customers: number; byVisit: number; byGoogle: number; byPin: number; none: number; pins: number; google: boolean }
export function geoStatus(app: App): GeoStatus {
  const c = (sql: string): number => app.db.get<{ n: number }>(sql)?.n || 0; const both = (w: string): number => c(`SELECT count(*) AS n FROM leads WHERE ${w}`) + c(`SELECT count(*) AS n FROM customers WHERE ${w}`);
  return { leads: c('SELECT count(*) AS n FROM leads'), customers: c('SELECT count(*) AS n FROM customers'), byVisit: both("geo_source = 'visit'"), byGoogle: both("geo_source = 'google'"), byPin: both("geo_source = 'pin'"), none: both('lat IS NULL'), pins: pinCount(app), google: !!googleKey() };
}
/** A shop's exact position, learned because someone stood there. It replaces a PIN-area or Google position. */
export function learnPosition(app: App, table: 'leads' | 'customers', id: string, lat: number, lng: number): void {
  if (validPos(lat, lng)) app.db.run(`UPDATE ${table} SET lat = ?, lng = ?, geo_source = 'visit' WHERE id = ?`, [lat, lng, id]);
}

// ---------- where field staff were ----------
export const TRACK_DEFAULT = ['SAL', 'SUP'];
export function trackedCodes(app: App): string[] { const v = setting(app, 'tracked'); return v ? v.split(',').filter(Boolean) : TRACK_DEFAULT; }
export function saveTracked(app: App, actor: Employee, codes: string[]): string[] {
  if (!isExecutive(actor)) throw new HttpError(403, 'Which teams are tracked is decided by the leadership.');
  const ok = new Set(app.db.all<{ code: string }>('SELECT code FROM departments').map((d) => d.code)); const list = [...new Set(codes)].filter((c) => ok.has(c));
  saveSetting(app, 'tracked', list.join(',') || 'none'); audit(app.db, { actorId: actor.id, entity: 'tracking', entityId: 'teams', action: 'changed', after: { teams: list } }); return list;
}
const codeOf = (app: App, e: Employee): string => app.db.get<{ code: string }>('SELECT code FROM departments WHERE id = ?', [e.department_id])?.code || '';
/** Field staff whose position is recorded during the working day. Executives are never tracked. */
export function isTracked(app: App, e: Employee): boolean { return e.status === 'active' && e.functional_role !== 'executive' && trackedCodes(app).includes(codeOf(app, e)); }
export function hasAcked(app: App, id: string): boolean { return !!app.db.get('SELECT 1 AS x FROM tracking_ack WHERE employee_id = ?', [id]); }
export function ack(app: App, e: Employee): void { app.db.run('INSERT OR IGNORE INTO tracking_ack (employee_id, at) VALUES (?, ?)', [e.id, new Date().toISOString()]); audit(app.db, { actorId: e.id, entity: 'tracking', entityId: e.id, action: 'acknowledged' }); }
/** True between today's check-in and check-out: the only time the phone is asked for its position by itself. */
export function onDuty(app: App, id: string, now = new Date()): boolean { const a = app.db.get<{ check_in: string | null; check_out: string | null }>('SELECT check_in, check_out FROM attendance WHERE employee_id = ? AND date = ?', [id, localDateString(now)]); return !!a?.check_in && !a.check_out; }
export type PingSource = 'checkin' | 'checkout' | 'visit' | 'deal_visit' | 'auto';
/**
 * Record where someone is. A position that comes with something the person did (check-in, a visit) is always kept.
 * One the phone sends by itself is kept only for tracked staff who have read the notice, during working hours,
 * and not more often than every four minutes or when they have hardly moved.
 */
export function recordPing(app: App, e: Employee, o: { lat: unknown; lng: unknown; accuracy?: unknown; source: PingSource; ref?: string; label?: string; at?: Date }): boolean {
  if (!validPos(o.lat, o.lng)) return false; const lat = Number(o.lat), lng = Number(o.lng); const at = o.at || new Date(); const day = localDateString(at);
  if (o.source === 'auto') {
    if (!isTracked(app, e) || !hasAcked(app, e.id) || !onDuty(app, e.id, at)) return false;
    const acc = Number(o.accuracy); if (Number.isFinite(acc) && acc > 2000) return false;   // a guess from the mobile tower, not a position
    const last = app.db.get<{ at: string; lat: number; lng: number }>('SELECT at, lat, lng FROM location_pings WHERE employee_id = ? AND day = ? ORDER BY id DESC LIMIT 1', [e.id, day]);
    if (last) { const mins = (at.getTime() - new Date(last.at).getTime()) / 60000; const moved = km(last.lat, last.lng, lat, lng); if (mins < 4 || (moved < 0.15 && mins < 30)) return false; }
  } else if (!isTracked(app, e) && o.source !== 'visit' && o.source !== 'deal_visit') return false;
  const acc = Number(o.accuracy);
  app.db.run('INSERT INTO location_pings (employee_id, at, day, lat, lng, accuracy, source, ref, label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [e.id, at.toISOString(), day, lat, lng, Number.isFinite(acc) ? Math.round(acc) : null, o.source, o.ref || '', (o.label || '').slice(0, 120)]);
  return true;
}
/** Who may see a person's trail: the person, their managers up the line, the head of their department, and executives. */
export function canWatch(app: App, viewer: Employee, target: Employee): boolean {
  if (viewer.id === target.id || isExecutive(viewer)) return true;
  if (app.db.get('SELECT 1 AS x FROM departments WHERE id = ? AND hod_id = ?', [target.department_id, viewer.id])) return true;
  let m = target.reporting_manager_id; for (let i = 0; m && i < 8; i++) { if (m === viewer.id) return true; m = getEmployee(app.db, m)?.reporting_manager_id || null; } return false;
}
export function watchable(app: App, viewer: Employee): Employee[] {
  const codes = trackedCodes(app); if (!codes.length) return [];
  return app.db.all<Employee>(`SELECT e.* FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive' AND d.code IN (${codes.map(() => '?').join(',')}) ORDER BY e.full_name`, codes).filter((e) => canWatch(app, viewer, e));
}
export interface TrailPoint { id: number; at: string; lat: number; lng: number; accuracy: number | null; source: string; ref: string; place: string; near: string; nearHref: string; gapKm: number }
export interface Trail { day: string; points: TrailPoint[]; km: number; first: string | null; last: string | null; visits: number; places: string[] }
/** The nearest shop on record to a spot (within 300 m), and the town it is in. */
function nearest(app: App, lat: number, lng: number, shops: { id: string; name: string; city: string; lat: number; lng: number; kind: string }[]): { near: string; href: string; place: string } {
  let best: typeof shops[number] | null = null, bd = 1e9, town = '', td = 1e9;
  for (const s of shops) { const d = km(lat, lng, s.lat, s.lng); if (d < bd) { bd = d; best = s; } if (s.city && d < td) { td = d; town = s.city; } }
  let place = td <= 15 ? town : '';
  if (!place) { const p = app.db.get<{ district: string; d: number }>('SELECT district, ((lat - ?) * (lat - ?) + (lng - ?) * (lng - ?)) AS d FROM pin_codes WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? ORDER BY d LIMIT 1', [lat, lat, lng, lng, lat - 0.3, lat + 0.3, lng - 0.3, lng + 0.3]); if (p?.district) place = p.district; }
  return best && bd <= 0.3 ? { near: best.name, href: best.kind === 'lead' ? `/presales/lead/${best.id}` : `/customers/${best.id}`, place } : { near: '', href: '', place };
}
const shopsNear = (app: App, lat: number, lng: number, span = 0.5) => [
  ...app.db.all<{ id: string; name: string; city: string; lat: number; lng: number }>('SELECT id, name, city, lat, lng FROM customers WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?', [lat - span, lat + span, lng - span, lng + span]).map((x) => ({ ...x, kind: 'customer' })),
  ...app.db.all<{ id: string; name: string; city: string; lat: number; lng: number }>('SELECT id, name, city, lat, lng FROM leads WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?', [lat - span, lat + span, lng - span, lng + span]).map((x) => ({ ...x, kind: 'lead' }))];
export function dayTrail(app: App, employeeId: string, day: string): Trail {
  const rows = app.db.all<{ id: number; at: string; lat: number; lng: number; accuracy: number | null; source: string; ref: string }>('SELECT id, at, lat, lng, accuracy, source, ref FROM location_pings WHERE employee_id = ? AND day = ? ORDER BY at, id', [employeeId, day]);
  const shops = rows.length ? shopsNear(app, rows[0].lat, rows[0].lng, 1.5) : []; let total = 0; const places: string[] = [];
  const points = rows.map((r, i): TrailPoint => { const gap = i ? km(rows[i - 1].lat, rows[i - 1].lng, r.lat, r.lng) : 0; total += gap; const n = nearest(app, r.lat, r.lng, shops); if (n.place && places[places.length - 1] !== n.place) places.push(n.place);
    return { ...r, place: n.place, near: n.near, nearHref: n.href, gapKm: Math.round(gap * 10) / 10 }; });
  return { day, points, km: Math.round(total * 10) / 10, first: rows[0]?.at || null, last: rows[rows.length - 1]?.at || null, visits: rows.filter((r) => r.source === 'visit' || r.source === 'deal_visit').length, places: [...new Set(places)] };
}
export interface DaySummary { day: string; points: number; visits: number; km: number; first: string; last: string; places: string[] }
export function monthDays(app: App, employeeId: string, month: string): DaySummary[] {
  return app.db.all<{ day: string }>('SELECT DISTINCT day FROM location_pings WHERE employee_id = ? AND day LIKE ? ORDER BY day DESC', [employeeId, `${month}%`]).map((d) => { const t = dayTrail(app, employeeId, d.day); return { day: d.day, points: t.points.length, visits: t.visits, km: t.km, first: t.first!, last: t.last!, places: t.places }; });
}
/** Where each tracked person was last seen today, for the team view. */
export function lastSeen(app: App, viewer: Employee, day = localDateString(new Date())): { e: Employee; at: string | null; place: string; points: number; km: number; visits: number }[] {
  return watchable(app, viewer).filter((e) => e.id !== viewer.id || isTracked(app, viewer)).map((e) => { const t = dayTrail(app, e.id, day); const p = t.points[t.points.length - 1]; return { e, at: p?.at || null, place: p ? (p.near || p.place) : '', points: t.points.length, km: t.km, visits: t.visits }; });
}

// ---------- what is near a spot ----------
export interface NearItem { kind: 'customer' | 'lead' | 'deal'; id: string; name: string; sub: string; city: string; phone: string; km: number | null; href: string; lat: number | null; lng: number | null; exact: boolean; last: string }
export interface NearResult { items: NearItem[]; town: string; sameTown: NearItem[]; radius: number }
export function canUseNear(app: App, u: Employee): boolean { return isExecutive(u) || ['SAL', 'PRE', 'SUP'].includes(codeOf(app, u)) || atLeast(app.db, u, 'sales', 'manage'); }
/**
 * Customers, open deals and leads around a spot, nearest first. People see what they may already see elsewhere:
 * every customer; their own leads (all leads for Pre-sales and sales managers); their own open deals (all for managers).
 * `sameTown` lists records in the same town that have no position yet, so nothing is hidden just because it was never visited.
 */
export function nearby(app: App, viewer: Employee, lat: number, lng: number, radius = 5, opts: { allLeads?: boolean } = {}): NearResult {
  if (!canUseNear(app, viewer)) throw new HttpError(403, 'Near me is for the sales and support teams.');
  if (!validPos(lat, lng)) throw new HttpError(400, 'Your position could not be read. Allow location for LoyalFlow in the phone’s settings and try again.');
  const r = Math.min(100, Math.max(1, radius)); const dLat = r / 111, dLng = r / (111 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const box = [lat - dLat, lat + dLat, lng - dLng, lng + dLng]; const sales = atLeast(app.db, viewer, 'sales', 'work') || isExecutive(viewer); const manage = atLeast(app.db, viewer, 'sales', 'manage') || isExecutive(viewer);
  const items: NearItem[] = []; const dist = (a: number, b: number): number => Math.round(km(lat, lng, a, b) * 10) / 10;
  const custs = app.db.all<{ id: string; name: string; city: string; area: string; phone: string; contact_name: string; lat: number; lng: number; geo_source: string }>('SELECT id, name, city, area, phone, contact_name, lat, lng, geo_source FROM customers WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?', box);
  const tickets = new Map(app.db.all<{ customer_id: string; n: number }>("SELECT customer_id, count(*) AS n FROM tickets WHERE status IN ('new','assigned','in_progress','waiting_customer','waiting_dev') GROUP BY customer_id").map((t) => [t.customer_id, t.n]));
  for (const c of custs) { const d = dist(c.lat, c.lng); if (d > r) continue; const t = tickets.get(c.id) || 0; items.push({ kind: 'customer', id: c.id, name: c.name, sub: ['Customer', c.contact_name, t ? `${t} open ticket${t === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '), city: [c.area, c.city].filter(Boolean).join(', '), phone: c.phone, km: d, href: sales ? `/customers/${c.id}` : `/desk?q=${encodeURIComponent(c.name)}`, lat: c.lat, lng: c.lng, exact: c.geo_source !== 'pin', last: '' }); }
  if (sales) {
    for (const d of app.db.all<{ id: string; title: string; stage: string; owner_id: string; owner: string; name: string; city: string; phone: string; lat: number; lng: number; geo_source: string; next_step_due: string | null }>(`SELECT d.id, d.title, d.stage, d.owner_id, e.full_name AS owner, c.name, c.city, c.phone, c.lat, c.lng, c.geo_source, d.next_step_due FROM deals d JOIN customers c ON c.id = d.customer_id JOIN employees e ON e.id = d.owner_id WHERE d.stage NOT IN ('won','lost') AND c.lat BETWEEN ? AND ? AND c.lng BETWEEN ? AND ?`, box)) {
      if (!manage && d.owner_id !== viewer.id) continue; const k = dist(d.lat, d.lng); if (k > r) continue;
      items.push({ kind: 'deal', id: d.id, name: d.name, sub: `Open deal · ${d.title || d.stage}${d.owner_id !== viewer.id ? ` · ${d.owner.split(' ')[0]}` : ''}`, city: d.city, phone: d.phone, km: k, href: `/deals/${d.id}`, lat: d.lat, lng: d.lng, exact: d.geo_source !== 'pin', last: d.next_step_due ? `Next step due ${d.next_step_due.slice(8, 10)}/${d.next_step_due.slice(5, 7)}` : '' });
    }
    const seeAll = opts.allLeads ?? false;
    for (const l of app.db.all<{ id: string; name: string; contact_name: string; city: string; area: string; phone: string; stage: string; owner_id: string | null; owner: string | null; lat: number; lng: number; geo_source: string; last_remark: string; next_follow_up: string | null }>(`SELECT l.id, l.name, l.contact_name, l.city, l.area, l.phone, l.stage, l.owner_id, e.full_name AS owner, l.lat, l.lng, l.geo_source, l.last_remark, l.next_follow_up FROM leads l LEFT JOIN employees e ON e.id = l.owner_id WHERE l.stage IN ('new','trying','interested','collateral','demo','demo_done') AND l.lat BETWEEN ? AND ? AND l.lng BETWEEN ? AND ?`, box)) {
      if (!seeAll && l.owner_id !== viewer.id) continue; const k = dist(l.lat, l.lng); if (k > r) continue;
      items.push({ kind: 'lead', id: l.id, name: l.name, sub: ['Lead', l.contact_name, l.stage === 'new' ? 'never called' : l.stage.replace('_', ' '), l.owner_id && l.owner_id !== viewer.id ? (l.owner || '').split(' ')[0] : ''].filter(Boolean).join(' · '), city: [l.area, l.city].filter(Boolean).join(', '), phone: l.phone, km: k, href: `/presales/lead/${l.id}`, lat: l.lat, lng: l.lng, exact: l.geo_source !== 'pin', last: l.next_follow_up ? `Follow up ${l.next_follow_up.slice(8, 10)}/${l.next_follow_up.slice(5, 7)}` : l.last_remark.slice(0, 80) });
    }
  }
  items.sort((a, b) => (a.km ?? 1e9) - (b.km ?? 1e9));
  // The town: from the nearest record with a position, else from the PIN list.
  const town = nearest(app, lat, lng, shopsNear(app, lat, lng, 0.3)).place; const sameTown: NearItem[] = [];
  if (town) {
    for (const c of app.db.all<{ id: string; name: string; city: string; phone: string; contact_name: string }>('SELECT id, name, city, phone, contact_name FROM customers WHERE lat IS NULL AND city = ? COLLATE NOCASE ORDER BY name LIMIT 40', [town])) sameTown.push({ kind: 'customer', id: c.id, name: c.name, sub: ['Customer', c.contact_name].filter(Boolean).join(' · '), city: c.city, phone: c.phone, km: null, href: sales ? `/customers/${c.id}` : `/desk?q=${encodeURIComponent(c.name)}`, lat: null, lng: null, exact: false, last: '' });
    if (sales) for (const l of app.db.all<{ id: string; name: string; contact_name: string; city: string; area: string; phone: string; stage: string; owner_id: string | null }>("SELECT id, name, contact_name, city, area, phone, stage, owner_id FROM leads WHERE lat IS NULL AND city = ? COLLATE NOCASE AND stage IN ('new','trying','interested','collateral','demo','demo_done') ORDER BY name LIMIT 200", [town])) { if (!(opts.allLeads ?? false) && l.owner_id !== viewer.id) continue; if (sameTown.length >= 60) break; sameTown.push({ kind: 'lead', id: l.id, name: l.name, sub: ['Lead', l.contact_name, l.stage === 'new' ? 'never called' : l.stage.replace('_', ' ')].filter(Boolean).join(' · '), city: [l.area, l.city].filter(Boolean).join(', '), phone: l.phone, km: null, href: `/presales/lead/${l.id}`, lat: null, lng: null, exact: false, last: '' }); }
  }
  return { items: items.slice(0, 150), town, sameTown, radius: r };
}
