// Punching from LoyalFlow, on a phone or a computer: a photo taken at that moment, the position, and whether that position
// is inside an office. Inside an office fence the day is "Work onsite"; outside every fence it is "Remote". A day built from
// the punching machine is always on site, because the machine stands in an office.
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { isExecutive } from '../../lib/scope.ts';
import { localDateString } from '../../lib/time.ts';
import { getEmployee, type Employee } from '../people/model.ts';
import { rules, canEditRules, recomputeMonth } from './attendance-rules.ts';
import { dayValue } from './attendance.ts';

export type Mode = 'onsite' | 'remote' | '';
export const MODE_LABEL: Record<string, string> = { onsite: 'Work onsite', remote: 'Remote', '': 'Not recorded' };
export interface Office { id: string; name: string; city: string; address: string; lat: number | null; lng: number | null; radius_m: number }
export const offices = (app: App): Office[] => app.db.all<Office>('SELECT id, name, city, address, lat, lng, radius_m FROM sites ORDER BY name');
export const fenced = (app: App): Office[] => offices(app).filter((o) => o.lat != null && o.lng != null);

/** Metres between two points on the ground. */
export function metres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000; const rad = (d: number): number => (d * Math.PI) / 180; const dLat = rad(bLat - aLat); const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
export interface Place { mode: Mode; siteId: string; siteName: string; distance: number | null }
/**
 * Which office a position is in, if any. A phone's position is a circle, not a point, so a person counts as inside when the
 * circle touches the fence; the allowance for a poor fix is capped at 100 metres so a vague position cannot pass as the office.
 * With no office fence set at all the answer is "not recorded", never a guess.
 */
export function placeOf(app: App, lat: number | null, lng: number | null, accuracy: number | null): Place {
  const list = fenced(app); if (lat == null || lng == null || !list.length) return { mode: '', siteId: '', siteName: '', distance: null };
  const near = list.map((o) => ({ o, d: metres(lat, lng, o.lat!, o.lng!) })).sort((a, b) => a.d - b.d)[0]; const slack = Math.min(100, Math.max(0, accuracy || 0));
  return near.d <= near.o.radius_m + slack ? { mode: 'onsite', siteId: near.o.id, siteName: near.o.name, distance: near.d } : { mode: 'remote', siteId: '', siteName: near.o.name, distance: near.d };
}
export function saveOffice(app: App, actor: Employee, input: { id?: string; name: string; city?: string; address?: string; lat: unknown; lng: unknown; radius: unknown }): Office {
  if (!canEditRules(app, actor)) throw new HttpError(403, 'Only HR and the executives set office locations.');
  const name = input.name.trim().slice(0, 60); if (name.length < 2) throw new HttpError(400, 'Give the office a name.');
  // "18.5204, 73.8567" pasted into the first box is split into the two numbers
  let lat = input.lat, lng = input.lng; const both = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(lat ?? '')); if (both) { lat = both[1]; lng = both[2]; }
  const la = lat === '' || lat == null ? null : Number(lat); const lo = lng === '' || lng == null ? null : Number(lng);
  if ((la == null) !== (lo == null)) throw new HttpError(400, 'Give both numbers of the position, or leave both empty.');
  if (la != null && lo != null && (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180 || (la === 0 && lo === 0))) throw new HttpError(400, 'That position does not look right. Copy it from Google Maps, for example 18.5204, 73.8567.');
  const radius = input.radius === '' || input.radius == null ? 150 : Number(input.radius); if (!Number.isInteger(radius) || radius < 30 || radius > 2000) throw new HttpError(400, 'The fence must be from 30 to 2,000 metres. 100 to 200 suits most offices.');
  let id = input.id || '';
  if (id) { if (!app.db.get('SELECT id FROM sites WHERE id = ?', [id])) throw new HttpError(404, 'That office is not on record.'); app.db.run('UPDATE sites SET name = ?, city = ?, address = ?, lat = ?, lng = ?, radius_m = ? WHERE id = ?', [name, (input.city || '').trim().slice(0, 60), (input.address || '').trim().slice(0, 200), la, lo, radius, id]); }
  else { id = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'SITE'; let n = 1; const base = id; while (app.db.get('SELECT id FROM sites WHERE id = ?', [id])) id = `${base}${++n}`; app.db.run('INSERT INTO sites (id, name, city, address, lat, lng, radius_m) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, name, (input.city || '').trim().slice(0, 60), (input.address || '').trim().slice(0, 200), la, lo, radius]); }
  audit(app.db, { entity: 'site', entityId: id, action: input.id ? 'updated' : 'created', actorId: actor.id, after: { name, lat: la, lng: lo, radius } });
  return app.db.get<Office>('SELECT id, name, city, address, lat, lng, radius_m FROM sites WHERE id = ?', [id])!;
}

// ---------- the punch ----------
const folder = (app: App): string => join(app.cfg.dataDir, 'vault', 'punch');
function keepPhoto(app: App, employeeId: string, date: string, kind: 'in' | 'out', photo: string): string {
  const m = /^data:image\/(jpeg|png|webp);base64,/.exec(photo); const buf = Buffer.from(photo.replace(/^data:[^;]+;base64,/, ''), 'base64');
  const jpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8; const png = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50; const webp = buf.length > 12 && buf.subarray(8, 12).toString() === 'WEBP';
  if (buf.length < 500 || !(jpeg || png || webp)) throw new HttpError(400, 'The photo did not come through. Take it again.'); if (buf.length > 3 * 1024 * 1024) throw new HttpError(413, 'The photo is too large. Take it again.');
  const dir = join(folder(app), date.slice(0, 7)); mkdirSync(dir, { recursive: true }); const name = `${employeeId}-${date}-${kind}.${jpeg ? 'jpg' : png ? 'png' : m?.[1] || 'webp'}`; writeFileSync(join(dir, name), buf);
  return `${date.slice(0, 7)}/${name}`;
}
export interface PunchInput { lat?: unknown; lng?: unknown; accuracy?: unknown; photo?: unknown }
export interface PunchResult { kind: 'in' | 'out'; already: boolean; late: number; place: Place; at: Date }
/** Punch in or out from LoyalFlow. A photo and the position are needed unless HR has switched them off in the attendance rules. */
export function punch(app: App, me: Employee, kind: 'in' | 'out', input: PunchInput, now = new Date()): PunchResult {
  const r = rules(app); const today = localDateString(now);
  const num = (v: unknown): number | null => { const n = v === '' || v == null ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
  const lat = num(input.lat), lng = num(input.lng), acc = num(input.accuracy); const hasPos = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const photo = typeof input.photo === 'string' ? input.photo : '';
  const existing = app.db.get<{ id: number; check_in: string | null; check_out: string | null; source: string; work_mode: string }>('SELECT id, check_in, check_out, source, work_mode FROM attendance WHERE employee_id = ? AND date = ?', [me.id, today]);
  if (kind === 'in' && existing?.check_in) return { kind, already: true, late: 0, place: { mode: (existing.work_mode as Mode) || '', siteId: '', siteName: '', distance: null }, at: new Date(existing.check_in) };
  if (kind === 'out' && !existing?.check_in) throw new HttpError(409, 'Punch in first.');
  if (kind === 'out' && existing?.check_out) return { kind, already: true, late: 0, place: { mode: (existing.work_mode as Mode) || '', siteId: '', siteName: '', distance: null }, at: new Date(existing.check_out) };
  if (r.punchLocation && !hasPos) throw new HttpError(400, 'Your location is needed to punch. Allow location for LoyalFlow in the browser or phone settings and try again, or punch on the office machine.');
  if (r.punchPhoto && !photo) throw new HttpError(400, 'A photo is needed to punch. Allow the camera for LoyalFlow and try again, or punch on the office machine.');
  const place = placeOf(app, hasPos ? lat : null, hasPos ? lng : null, acc); const stored = photo ? keepPhoto(app, me.id, today, kind, photo) : '';
  if (kind === 'in') {
    const dv = dayValue(app, me, now); const src = hasPos ? 'gps' : 'self';
    if (existing) app.db.run('UPDATE attendance SET check_in = ?, source = ?, minutes_late = ?, day_value = ?, work_mode = ?, in_lat = ?, in_lng = ?, in_acc = ?, in_photo = ?, in_mode = ?, in_site = ?, in_dist = ? WHERE id = ?', [now.toISOString(), src, dv.late, dv.value, place.mode, lat, lng, acc, stored, place.mode, place.siteId, place.distance, existing.id]);
    else app.db.run("INSERT INTO attendance (employee_id, date, check_in, source, status, minutes_late, day_value, work_mode, in_lat, in_lng, in_acc, in_photo, in_mode, in_site, in_dist) VALUES (?, ?, ?, ?, 'present', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [me.id, today, now.toISOString(), src, dv.late, dv.value, place.mode, lat, lng, acc, stored, place.mode, place.siteId, place.distance]);
    recomputeMonth(app, me.id, today.slice(0, 7)); audit(app.db, { entity: 'attendance', entityId: `${me.id}:${today}`, action: 'check_in', actorId: me.id, after: { lat, lng, mode: place.mode, site: place.siteId, photo: !!stored } });
    return { kind, already: false, late: dv.late, place, at: now };
  }
  const dvOut = dayValue(app, me, new Date(existing!.check_in!), now);
  app.db.run('UPDATE attendance SET check_out = ?, day_value = ?, out_lat = ?, out_lng = ?, out_acc = ?, out_photo = ?, out_mode = ?, out_site = ?, out_dist = ? WHERE id = ?', [now.toISOString(), dvOut.value, lat, lng, acc, stored, place.mode, place.siteId, place.distance, existing!.id]);
  recomputeMonth(app, me.id, today.slice(0, 7)); audit(app.db, { entity: 'attendance', entityId: `${me.id}:${today}`, action: 'check_out', actorId: me.id, after: { lat, lng, mode: place.mode, site: place.siteId, photo: !!stored } });
  return { kind, already: false, late: 0, place, at: now };
}

// ---------- looking at a punch ----------
export interface PunchDetail { date: string; work_mode: string; source: string; check_in: string | null; check_out: string | null; in_lat: number | null; in_lng: number | null; in_acc: number | null; in_photo: string; in_mode: string; in_site: string; in_dist: number | null; out_lat: number | null; out_lng: number | null; out_acc: number | null; out_photo: string; out_mode: string; out_site: string; out_dist: number | null }
/** A person's own punches, and those of the people they manage. HR and the executives see everyone's. */
export function canSeePunch(app: App, me: Employee, employeeId: string): boolean { if (me.id === employeeId || canEditRules(app, me) || isExecutive(me)) return true; const e = getEmployee(app.db, employeeId); return !!e && e.reporting_manager_id === me.id; }
export function punchDetail(app: App, me: Employee, employeeId: string, date: string): PunchDetail {
  if (!canSeePunch(app, me, employeeId)) throw new HttpError(404, 'That punch is not open to you.');
  const row = app.db.get<PunchDetail>('SELECT date, work_mode, source, check_in, check_out, in_lat, in_lng, in_acc, in_photo, in_mode, in_site, in_dist, out_lat, out_lng, out_acc, out_photo, out_mode, out_site, out_dist FROM attendance WHERE employee_id = ? AND date = ?', [employeeId, date]);
  if (!row) throw new HttpError(404, 'There is no punch on that day.'); return row;
}
export function punchPhoto(app: App, me: Employee, employeeId: string, date: string, kind: string): { buf: Buffer; mime: string } {
  const d = punchDetail(app, me, employeeId, date); const rel = kind === 'out' ? d.out_photo : d.in_photo; const path = rel ? join(folder(app), rel) : '';
  if (!path || !existsSync(path)) throw new HttpError(404, 'The photo is not kept any more.');
  return { buf: readFileSync(path), mime: path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg' };
}
/** Delete punch photos older than the number of days HR has set. The punch itself, with its time and place, stays. */
export function clearOldPhotos(app: App, now = new Date()): number {
  const keep = rules(app).photoKeepDays; const cutoff = now.getTime() - keep * 86_400_000; let n = 0; if (!existsSync(folder(app))) return 0;
  for (const month of readdirSync(folder(app))) { const dir = join(folder(app), month); let left = 0;
    try { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).mtimeMs < cutoff) { rmSync(p, { force: true }); n++; } else left++; } if (!left) rmSync(dir, { recursive: true, force: true }); } catch { /* a folder that vanished mid-way is fine */ } }
  if (n) { const day = localDateString(new Date(cutoff)); app.db.run("UPDATE attendance SET in_photo = '', out_photo = '' WHERE date < ? AND (in_photo <> '' OR out_photo <> '')", [day]); }
  return n;
}
