// Places: the state hotspot map, where field staff were, Near me, and the position sources (PIN list, Google).
import type { App } from '../app.ts';
import { Router, htmlResponse, json, HttpError } from '../lib/http.ts';
import { type Employee, getEmployee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import { localDateString } from '../lib/time.ts';
import * as geo from '../modules/geo/service.ts';
import { stateName, STATES } from '../modules/geo/india.ts';
import { canRun, canWork, callers } from '../modules/presales/service.ts';
import { getCustomer } from '../modules/sales/service.ts';
import { atLeast } from '../lib/roles.ts';
import { audit } from '../lib/audit.ts';
import { hotspotPage, trackTeamPage, trailPage, nearPage, nearList, customerPlaceModal, tripsPage, tripModal } from '../ui/pages/geo.ts';
import * as trips from '../modules/geo/trips.ts';
import { done, fail, view, user, str, num } from './helpers.ts';

export function register(r: Router<Employee>, app: App): void {
  type C = Parameters<typeof fail>[0];
  const guard = async (ctx: C, fn: () => unknown | Promise<unknown>) => { try { return await fn() as ReturnType<typeof done>; } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  const day = (v: string | null): string => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

  // ----- leads by state and place -----
  r.get('/presales/map', (ctx) => {
    const v = view(ctx); if (!canWork(app, v.user)) throw new HttpError(403, 'The lead map is for the Pre-sales and sales teams.'); const run = canRun(app, v.user); const q = ctx.query;
    const f = { ownerId: run ? q.get('who') || undefined : v.user.id, source: q.get('source') || undefined, from: day(q.get('from')) || undefined, to: day(q.get('to')) || undefined };
    const state = stateName(q.get('state'));
    return htmlResponse(hotspotPage(v, { h: geo.hotspots(app, f), state, places: state ? geo.places(app, state, f) : [], run, callers: run ? callers(app) : [], who: f.ownerId && run ? f.ownerId : '', source: f.source || '', from: f.from || '', to: f.to || '',
      sources: app.db.all<{ source: string }>("SELECT DISTINCT source FROM leads WHERE source <> '' ORDER BY source LIMIT 60").map((s) => s.source), status: run ? geo.geoStatus(app) : null }));
  });
  r.post('/presales/map/state', async (ctx) => guard(ctx, async () => { const u = user(ctx); if (!canRun(app, u)) throw new HttpError(403, 'Setting the state of a place is for the Pre-sales team and sales managers.'); const b = await ctx.body(); const n = geo.setCityState(app, u, str(b, 'city'), str(b, 'state')); return done(ctx, { reload: true, toast: { title: `${n} record${n === 1 ? '' : 's'} updated`, kind: 'success' } }); }));
  r.post('/geo/fill', async (ctx) => guard(ctx, () => { const u = user(ctx); if (!canRun(app, u)) throw new HttpError(403, 'This is for the Pre-sales team and sales managers.'); const s = geo.fillStates(app); const p = geo.fillFromPins(app); return done(ctx, { reload: true, toast: { title: 'Places updated', body: `${s} state${s === 1 ? '' : 's'} worked out, ${p} position${p === 1 ? '' : 's'} taken from PIN codes.`, kind: 'success' } }); }));
  r.post('/geo/pins', async (ctx) => guard(ctx, async () => {
    const u = user(ctx); if (!canRun(app, u)) throw new HttpError(403, 'This is for the Pre-sales team and sales managers.'); const b = await ctx.body(); const b64 = str(b, 'file'); if (!b64) throw new HttpError(400, 'Choose the PIN list file first.');
    const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64'); const res = geo.loadPins(app, buf.toString('utf8').includes('�') ? buf.toString('latin1') : buf.toString('utf8')); const filled = geo.fillFromPins(app);
    audit(app.db, { actorId: u.id, entity: 'pin_codes', entityId: 'upload', action: 'loaded', after: res }); return done(ctx, { reload: true, toast: { title: `${res.pins} PIN codes loaded`, body: `${filled} lead${filled === 1 ? '' : 's'} and customers were given a position.`, kind: 'success' } });
  }));
  r.post('/geo/google', async (ctx) => guard(ctx, async () => { const u = user(ctx); if (!canRun(app, u)) throw new HttpError(403, 'This is for the Pre-sales team and sales managers.'); const res = await geo.googleLookup(app, 100); return done(ctx, { reload: true, toast: { title: `${res.found} of ${res.looked} addresses found`, body: res.stopped || (res.left ? `${res.left} still to look up. Press again for the next 100.` : 'Nothing left to look up.'), kind: res.stopped ? 'warn' : 'success' } }); }));

  // ----- where field staff were -----
  r.get('/track', (ctx) => {
    const v = view(ctx); const people = geo.watchable(app, v.user); const self = geo.isTracked(app, v.user);
    if (!people.filter((p) => p.id !== v.user.id).length) { if (self) return { status: 303, headers: { location: `/track/${v.user.id}` }, body: '' }; throw new HttpError(403, 'This page is for the managers of field staff.'); }
    const today = localDateString(new Date()); const d = day(ctx.query.get('day')) || today; const until = localDateString(new Date(Date.now() + 14 * 86_400_000));
    return htmlResponse(trackTeamPage(v, { day: d, today, rows: trips.whereabouts(app, v.user, d), upcoming: trips.tripsBetween(app, v.user, today, until), codes: geo.trackedCodes(app), depts: app.db.all<{ code: string; name: string }>("SELECT code, name FROM departments WHERE code <> 'LEAD' ORDER BY name"), canSet: isExecutive(v.user) }));
  });
  // ----- travel plans -----
  r.get('/trips', (ctx) => { const v = view(ctx); const team = geo.watchable(app, v.user).some((p) => p.id !== v.user.id); if (!trips.canPlan(app, v.user) && !team) throw new HttpError(403, 'Travel plans are for the sales and support teams and their managers.');
    const today = localDateString(new Date()); return htmlResponse(tripsPage(v, { mine: trips.myTrips(app, v.user.id), team: team ? trips.tripsBetween(app, v.user, today, localDateString(new Date(Date.now() + 60 * 86_400_000))).filter((t) => t.employee_id !== v.user.id) : [], canPlan: trips.canPlan(app, v.user), today })); });
  r.get('/trips/new', (ctx) => { const u = user(ctx); if (!trips.canPlan(app, u)) throw new HttpError(403, 'Travel plans are for the sales and support teams.'); return htmlResponse(tripModal(localDateString(new Date()), app.db.all<{ city: string }>("SELECT city FROM leads WHERE city <> '' GROUP BY city UNION SELECT city FROM customers WHERE city <> '' GROUP BY city ORDER BY 1 LIMIT 300").map((c) => c.city))); });
  r.post('/trips', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const stops = []; for (let i = 0; i < 6; i++) stops.push({ city: str(b, `city_${i}`), from: str(b, `from_${i}`), to: str(b, `to_${i}`) });
    const t = trips.addTrip(app, user(ctx), { from: str(b, 'from'), to: str(b, 'to'), purpose: str(b, 'purpose'), meeting: str(b, 'meeting'), mode: str(b, 'mode'), estCost: num(b, 'estCost'), stops });
    return done(ctx, { redirect: '/trips', toast: { title: 'Travel plan saved', body: `${t.stops.map((x) => x.city).join(', ')}. Your manager has been told.`, kind: 'success' } });
  }));
  r.post('/trips/:id/cancel', async (ctx) => guard(ctx, async () => { const b = await ctx.body(); trips.cancelTrip(app, user(ctx), ctx.params.id, str(b, 'reason') || str(b, 'note')); return done(ctx, { reload: true, toast: { title: 'Trip cancelled', kind: 'info' } }); }));
  r.get('/track/:id', (ctx) => {
    const v = view(ctx); const e = getEmployee(app.db, ctx.params.id); if (!e) throw new HttpError(404, 'That person is not on record.');
    if (!geo.canWatch(app, v.user, e)) throw new HttpError(403, 'You can see your own trail and that of the people who report to you.');
    const d = day(ctx.query.get('day')) || localDateString(new Date()); const month = /^\d{4}-\d{2}$/.test(ctx.query.get('month') || '') ? ctx.query.get('month')! : d.slice(0, 7);
    return htmlResponse(trailPage(v, { e, trail: geo.dayTrail(app, e.id, d), days: geo.monthDays(app, e.id, month), month, self: e.id === v.user.id, tracked: geo.isTracked(app, e) }));
  });
  // The phone reporting where it is while LoyalFlow is open. Kept only for tracked staff, on duty, who have read the notice.
  r.post('/track/ping', async (ctx) => { const u = user(ctx); const b = await ctx.body(); const kept = geo.recordPing(app, u, { lat: b.lat, lng: b.lng, accuracy: b.accuracy, source: 'auto' }); return json({ ok: true, kept, on: geo.isTracked(app, u) && geo.hasAcked(app, u.id) && geo.onDuty(app, u.id) }); });
  r.post('/track/ack', async (ctx) => { const u = user(ctx); if (geo.isTracked(app, u)) geo.ack(app, u); return done(ctx, { reload: true, toast: { title: 'Thank you', body: 'You can see your own trail under Home → My trail.', kind: 'success' } }); });
  r.post('/track/teams', async (ctx) => guard(ctx, async () => { const b = await ctx.body(); const raw = b.codes; const list = geo.saveTracked(app, user(ctx), (Array.isArray(raw) ? raw : raw ? [raw] : []).map(String)); return done(ctx, { reload: true, toast: { title: 'Saved', body: list.length ? `Tracked teams: ${list.join(', ')}` : 'No team is tracked now.', kind: 'success' } }); }));

  // ----- near me -----
  r.get('/near', (ctx) => { const v = view(ctx); if (!geo.canUseNear(app, v.user)) throw new HttpError(403, 'Near me is for the sales and support teams.'); return htmlResponse(nearPage(v, { sales: atLeast(app.db, v.user, 'sales', 'work') || isExecutive(v.user) })); });
  r.get('/near/list', (ctx) => {
    const v = view(ctx); const lat = Number(ctx.query.get('lat')), lng = Number(ctx.query.get('lng')); const radius = num({ r: ctx.query.get('r') || '' }, 'r') || 5;
    try { const res = geo.nearby(app, v.user, lat, lng, radius, { allLeads: canRun(app, v.user) || ctx.query.get('all') === '1' && atLeast(app.db, v.user, 'sales', 'manage') }); return htmlResponse(nearList(res, lat, lng)); }
    catch (e) { if (e instanceof HttpError) return htmlResponse(nearList(null, lat, lng, e.message), e.status); throw e; }
  });

  // ----- a customer's place -----
  r.get('/customers/:id/place', (ctx) => { const u = user(ctx); if (!atLeast(app.db, u, 'sales', 'work') && !atLeast(app.db, u, 'desk', 'work')) throw new HttpError(403, 'Changing a customer’s place is for the sales and support teams.'); const c = getCustomer(app, ctx.params.id); if (!c) throw new HttpError(404, 'Customer not found'); return htmlResponse(customerPlaceModal(c, STATES.map((s) => s.name))); });
  r.post('/customers/:id/place', async (ctx) => guard(ctx, async () => {
    const u = user(ctx); if (!atLeast(app.db, u, 'sales', 'work') && !atLeast(app.db, u, 'desk', 'work')) throw new HttpError(403, 'Changing a customer’s place is for the sales and support teams.');
    const c = getCustomer(app, ctx.params.id); if (!c) throw new HttpError(404, 'Customer not found'); const b = await ctx.body(); const city = str(b, 'city').replace(/\s+/g, ' ').slice(0, 80); if (!city) throw new HttpError(400, 'Enter the city or town.');
    const pincode = str(b, 'pincode').replace(/\D/g, '').slice(0, 6); if (pincode && pincode.length !== 6) throw new HttpError(400, 'A PIN code has six digits.');
    const state = geo.stateFor(app, { state: str(b, 'state'), pincode, city });
    app.db.run('UPDATE customers SET city = ?, area = ?, state = ?, pincode = ? WHERE id = ?', [city, str(b, 'area').slice(0, 160), state, pincode, c.id]);
    if ((b.here === true || str(b, 'here') === '1') && geo.validPos(b.lat, b.lng)) geo.learnPosition(app, 'customers', c.id, Number(b.lat), Number(b.lng)); else geo.fillFromPins(app);
    audit(app.db, { actorId: u.id, entity: 'customer', entityId: c.id, action: 'place', after: { city, state, pincode, here: b.here === true } });
    return done(ctx, { reload: true, toast: { title: 'Place saved', body: state ? `${city}, ${state}` : city, kind: 'success' } });
  }));
}
