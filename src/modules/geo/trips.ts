// Travel plans: where a person intends to be on which days, so the company knows before the journey, not after.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { localDateString } from '../../lib/time.ts';
import { getEmployee, type Employee } from '../people/model.ts';
import { canUseNear, canWatch, watchable, isTracked, dayTrail, stateFor } from './service.ts';

export interface Stop { id: number; trip_id: string; position: number; city: string; state: string; from_date: string; to_date: string; lat: number | null; lng: number | null }
export interface Trip { id: string; employee_id: string; name: string; from_date: string; to_date: string; purpose: string; meeting: string; mode: string; est_cost: number | null; status: 'planned' | 'cancelled'; cancel_reason: string; created_at: string; stops: Stop[]; money: { id: string; kind: string; amount: number; status: string; verify_status: string }[] }
export const MODES = ['Own vehicle', 'Bus', 'Train', 'Flight', 'Cab'];
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const title = (s: string): string => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const clean = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function canPlan(app: App, u: Employee): boolean { return canUseNear(app, u); }
/** The middle of a town, from the shops LoyalFlow knows there, or from the PIN list. Null when neither knows it. */
export function positionOfCity(app: App, city: string): { lat: number; lng: number } | null {
  const a = app.db.get<{ lat: number | null; lng: number | null; n: number }>('SELECT avg(lat) AS lat, avg(lng) AS lng, count(*) AS n FROM (SELECT lat, lng FROM leads WHERE city = ? COLLATE NOCASE AND lat IS NOT NULL UNION ALL SELECT lat, lng FROM customers WHERE city = ? COLLATE NOCASE AND lat IS NOT NULL)', [city, city]);
  if (a && a.n > 0 && a.lat !== null && a.lng !== null) return { lat: Math.round(a.lat * 1e4) / 1e4, lng: Math.round(a.lng * 1e4) / 1e4 };
  const p = app.db.get<{ lat: number | null; lng: number | null; n: number }>('SELECT avg(lat) AS lat, avg(lng) AS lng, count(*) AS n FROM pin_codes WHERE district = ? COLLATE NOCASE', [city]);
  return p && p.n > 0 && p.lat !== null && p.lng !== null ? { lat: Math.round(p.lat * 1e4) / 1e4, lng: Math.round(p.lng * 1e4) / 1e4 } : null;
}
function load(app: App, rows: Omit<Trip, 'stops' | 'money'>[]): Trip[] {
  if (!rows.length) return []; const ids = rows.map((r) => r.id); const q = ids.map(() => '?').join(',');
  const stops = app.db.all<Stop>(`SELECT * FROM trip_stops WHERE trip_id IN (${q}) ORDER BY trip_id, position`, ids);
  const money = app.db.all<{ id: string; trip_id: string; kind: string; amount: number; status: string; verify_status: string }>(`SELECT id, trip_id, kind, amount, status, verify_status FROM expenses WHERE trip_id IN (${q}) ORDER BY created_at`, ids);
  return rows.map((r) => ({ ...r, stops: stops.filter((s) => s.trip_id === r.id), money: money.filter((m) => m.trip_id === r.id) }));
}
const SELECT = 'SELECT t.*, e.full_name AS name FROM trips t JOIN employees e ON e.id = t.employee_id';
export function getTrip(app: App, id: string): Trip | undefined { return load(app, app.db.all<Omit<Trip, 'stops' | 'money'>>(`${SELECT} WHERE t.id = ?`, [id]))[0]; }

export interface TripInput { from?: unknown; to?: unknown; purpose?: unknown; meeting?: unknown; mode?: unknown; estCost?: unknown; stops?: { city?: unknown; state?: unknown; from?: unknown; to?: unknown }[] }
export function addTrip(app: App, actor: Employee, input: TripInput): Trip {
  if (!canPlan(app, actor)) throw new HttpError(403, 'Travel plans are for the sales and support teams.');
  if (!isDay(input.from) || !isDay(input.to)) throw new HttpError(400, 'Choose the first and last day of the trip.');
  if (input.to < input.from) throw new HttpError(400, 'The last day is before the first day.');
  if ((new Date(input.to).getTime() - new Date(input.from).getTime()) / 86_400_000 > 45) throw new HttpError(400, 'A trip can be at most 45 days. Enter a longer journey as two trips.');
  const today = localDateString(new Date()); if (input.to < today) throw new HttpError(400, 'This trip is already over. A travel plan is for today or later.');
  const purpose = clean(input.purpose, 300); if (purpose.length < 3) throw new HttpError(400, 'Write the purpose of the trip.');
  const stops = (input.stops || []).map((s) => ({ city: title(clean(s.city, 80)), state: clean(s.state, 80), from: isDay(s.from) ? s.from : input.from as string, to: isDay(s.to) ? s.to : (isDay(s.from) ? s.from : input.to as string) })).filter((s) => s.city);
  if (!stops.length) throw new HttpError(400, 'Enter at least one place you will visit.');
  for (const s of stops) { if (s.to < s.from) throw new HttpError(400, `For ${s.city}, the last day is before the first day.`); if (s.from < input.from || s.to > input.to) throw new HttpError(400, `The days for ${s.city} are outside the trip (${input.from} to ${input.to}).`); }
  const cost = input.estCost === null || input.estCost === undefined || input.estCost === '' ? null : Number(input.estCost); if (cost !== null && !(cost >= 0)) throw new HttpError(400, 'The likely cost is not a number.');
  const id = app.db.nextId('TR'); const at = new Date().toISOString(); const mode = MODES.includes(String(input.mode)) ? String(input.mode) : '';
  app.db.transaction(() => {
    app.db.run('INSERT INTO trips (id, employee_id, from_date, to_date, purpose, meeting, mode, est_cost, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, actor.id, input.from as string, input.to as string, purpose, clean(input.meeting, 500), mode, cost, 'planned', at, at]);
    stops.forEach((s, i) => { const p = positionOfCity(app, s.city); app.db.run('INSERT INTO trip_stops (trip_id, position, city, state, from_date, to_date, lat, lng) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, i, s.city, stateFor(app, { state: s.state, city: s.city }), s.from, s.to, p?.lat ?? null, p?.lng ?? null]); });
    audit(app.db, { actorId: actor.id, entity: 'trip', entityId: id, action: 'planned', after: { from: input.from, to: input.to, places: stops.map((s) => s.city) } });
  });
  const boss = actor.reporting_manager_id; if (boss && boss !== actor.id) app.notify.send({ employeeId: boss, title: `${actor.full_name} plans to travel: ${stops.map((s) => s.city).join(', ')}`, body: `${input.from} to ${input.to}. ${purpose}`, link: '/trips', kind: 'info', email: false });
  return getTrip(app, id)!;
}
export function cancelTrip(app: App, actor: Employee, id: string, reason: unknown): Trip {
  const t = getTrip(app, id); if (!t) throw new HttpError(404, 'That travel plan is not on record.'); const owner = getEmployee(app.db, t.employee_id)!;
  if (!canWatch(app, actor, owner)) throw new HttpError(403, 'You can cancel your own plan or one of your team’s.');
  if (t.status === 'cancelled') return t; const r = clean(reason, 200); if (r.length < 3) throw new HttpError(400, 'Write why the trip is cancelled.');
  app.db.run("UPDATE trips SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?", [r, new Date().toISOString(), id]); audit(app.db, { actorId: actor.id, entity: 'trip', entityId: id, action: 'cancelled', after: { reason: r } });
  if (actor.id !== owner.id) app.notify.send({ employeeId: owner.id, title: 'Your travel plan was cancelled', body: `${actor.full_name}: ${r}`, link: '/trips', kind: 'warn', email: false });
  return getTrip(app, id)!;
}
/** Trips the viewer may see (their own and their people's) that touch the days asked for. */
export function tripsBetween(app: App, viewer: Employee, from: string, to: string, opts: { cancelled?: boolean } = {}): Trip[] {
  const rows = app.db.all<Omit<Trip, 'stops' | 'money'>>(`${SELECT} WHERE t.to_date >= ? AND t.from_date <= ?${opts.cancelled ? '' : " AND t.status = 'planned'"} ORDER BY t.from_date, e.full_name`, [from, to]);
  const ok = new Map<string, boolean>(); const may = (id: string): boolean => { if (!ok.has(id)) { const e = getEmployee(app.db, id); ok.set(id, !!e && canWatch(app, viewer, e)); } return ok.get(id)!; };
  return load(app, rows.filter((r) => may(r.employee_id)));
}
export function myTrips(app: App, employeeId: string): Trip[] { return load(app, app.db.all<Omit<Trip, 'stops' | 'money'>>(`${SELECT} WHERE t.employee_id = ? ORDER BY t.from_date DESC LIMIT 40`, [employeeId])); }

export interface Whereabouts { e: Employee; seen: { at: string; lat: number; lng: number; place: string; points: number; km: number; visits: number } | null; plan: { tripId: string; city: string; state: string; lat: number | null; lng: number | null; purpose: string } | null }
/** For one day: where each person was last seen (today or a past day) and where they planned to be (any day). */
export function whereabouts(app: App, viewer: Employee, day: string): Whereabouts[] {
  const today = localDateString(new Date()); const people = watchable(app, viewer).filter((e) => e.id !== viewer.id || isTracked(app, viewer));
  const plans = tripsBetween(app, viewer, day, day); const extra = plans.map((t) => t.employee_id).filter((id) => !people.some((p) => p.id === id)).map((id) => getEmployee(app.db, id)).filter((e): e is Employee => !!e);
  return [...people, ...extra].map((e) => {
    let seen: Whereabouts['seen'] = null;
    if (day <= today) { const t = dayTrail(app, e.id, day); const p = t.points[t.points.length - 1]; if (p) seen = { at: p.at, lat: p.lat, lng: p.lng, place: p.near || p.place, points: t.points.length, km: t.km, visits: t.visits }; }
    const trip = plans.find((t) => t.employee_id === e.id); const stop = trip?.stops.find((s) => s.from_date <= day && s.to_date >= day) || trip?.stops[0];
    return { e, seen, plan: trip && stop ? { tripId: trip.id, city: stop.city, state: stop.state, lat: stop.lat, lng: stop.lng, purpose: trip.purpose } : null };
  });
}
