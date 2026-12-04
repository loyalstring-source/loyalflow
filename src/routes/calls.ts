// Phone calls through Tata Tele Smartflo: the Call button, the list, the pop-up, the settings, and the address Smartflo reports calls to.
import type { App } from '../app.ts';
import { Router, htmlResponse, HttpError, json, redirect, readBody, type Ctx } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import * as tel from '../modules/telephony/service.ts';
import { callsPage, callSettingsPage, livePop } from '../ui/pages/calls.ts';
import { done, fail, view, user, str } from './helpers.ts';

export function registerPublic(r: Router<Employee>, app: App): void {
  // Smartflo reports each call here. The long random part of the address is the password; anything else is refused.
  const take = async (ctx: Ctx<Employee>) => {
    if (!tel.secretMatches(app, ctx.params.secret)) return json({ ok: false }, 404);
    let body: Record<string, unknown> = Object.fromEntries(ctx.query.entries());
    if (ctx.method === 'POST') {
      const rawText = (await readBody(ctx.req)).toString('utf8').trim();
      if (rawText.startsWith('{')) { try { body = { ...body, ...(JSON.parse(rawText) as Record<string, unknown>) }; } catch { return json({ ok: false, error: 'not readable' }, 400); } }
      else if (rawText) body = { ...body, ...Object.fromEntries(new URLSearchParams(rawText).entries()) };
    }
    const event = String(body.event || ''); delete body.event;
    const res = tel.webhook(app, body, (['ringing', 'answered', 'missed', 'hangup'].includes(event) ? event : '') as tel.HookEvent);
    return json(res.ok ? { ok: true } : { ok: false, error: res.why }, res.ok ? 200 : 400);
  };
  r.get('/hooks/smartflo/:secret', take); r.post('/hooks/smartflo/:secret', take);
}

export function register(r: Router<Employee>, app: App): void {
  type C = Ctx<Employee>;
  const attempt = async (ctx: C, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1] | Promise<Parameters<typeof done>[1]>) => { try { return done(ctx, await fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };

  r.get('/calls', (ctx) => {
    const v = view(ctx); const me = v.user; const team = tel.seesTeam(app, me);
    if (!tel.onCallTeam(app, me) && !tel.numberOf(app, me.id)) throw new HttpError(403, 'Phone calls are for the Support and Pre-sales teams.');
    const showQ = ctx.query.get('show') || 'all'; const f: tel.CallFilter = { show: (['all', 'missed', 'in', 'out'].includes(showQ) ? showQ : 'all') as tel.CallFilter['show'], who: team ? ctx.query.get('who') || undefined : undefined, q: (ctx.query.get('q') || '').trim() || undefined };
    return htmlResponse(callsPage(v, { calls: tel.listCalls(app, me, f), f, team, canCall: tel.canCall(app, me), on: tel.settings(app).on, hasNumber: !!tel.numberOf(app, me.id), setUp: tel.canSetUp(me) || team, today: tel.today(app, me), people: tel.agents(app).filter((a) => a.number).map((a) => ({ id: a.id, name: a.name })) }));
  });
  r.get('/calls/live', (ctx) => htmlResponse(livePop(tel.live(app, user(ctx)))));
  r.get('/calls/settings', (ctx) => {
    const v = view(ctx); if (!tel.canSetUp(v.user) && !tel.seesTeam(app, v.user)) throw new HttpError(403, 'Phone settings are for team leads and management.');
    const s = tel.settings(app); return htmlResponse(callSettingsPage(v, { s, agents: tel.agents(app), hook: `${app.cfg.baseUrl}/hooks/smartflo/${s.secret}`, setUp: tel.canSetUp(v.user) }));
  });
  r.post('/calls/settings', (ctx) => attempt(ctx, (b) => {
    const fresh = b.newAddress === true; tel.saveSettings(app, user(ctx), fresh ? { newAddress: true } : { on: b.on === '1' || b.on === true || b.on === 'on', token: str(b, 'token'), callerId: str(b, 'callerId') });
    return { reload: true, toast: { title: fresh ? 'New addresses made. Replace them in the Smartflo portal.' : 'Phone settings saved', kind: 'success' } };
  }));
  r.post('/calls/numbers', (ctx) => attempt(ctx, (b) => {
    const numbers: Record<string, string> = {}; for (const [k, val] of Object.entries(b)) if (k.startsWith('n_')) numbers[k.slice(2)] = String(val ?? '');
    const n = tel.saveNumbers(app, user(ctx), numbers); return { reload: true, toast: { title: n ? `${n} ${n === 1 ? 'number' : 'numbers'} saved` : 'Nothing changed', kind: 'success' } };
  }));
  r.post('/calls/dial', (ctx) => attempt(ctx, async (b) => {
    await tel.clickToCall(app, user(ctx), { number: str(b, 'number'), ticketId: str(b, 'ticketId') || undefined, leadId: str(b, 'leadId') || undefined, customerId: str(b, 'customerId') || undefined, returns: Number(b.returns) || undefined });
    return { toast: { title: 'Your Smartflo phone is ringing', body: 'Answer it and the customer is called.', kind: 'success' } };
  }));
  r.post('/calls/:id/returned', (ctx) => attempt(ctx, () => { tel.markReturned(app, user(ctx), Number(ctx.params.id)); return { reload: true, toast: { title: 'Marked as rung back', kind: 'success' } }; }));
  r.post('/calls/:id/ticket', (ctx) => attempt(ctx, (b) => { tel.linkTicket(app, user(ctx), Number(ctx.params.id), str(b, 'ticketId').trim().toUpperCase()); return { reload: true, toast: { title: 'Call put on the ticket', kind: 'success' } }; }));
  // The recording stays with Tata. LoyalFlow only sends the person there, and only a person allowed to see the call.
  r.get('/calls/:id/recording', (ctx) => {
    const me = user(ctx); const c = tel.getCall(app, Number(ctx.params.id)); if (!c || !c.recording_url) throw new HttpError(404, 'There is no recording for this call.');
    if (!(tel.seesTeam(app, me) || c.employee_id === me.id)) throw new HttpError(403, 'A recording can be played by the person who took the call, their team lead and management.');
    if (!/^https:\/\//.test(c.recording_url)) throw new HttpError(404, 'There is no recording for this call.');
    return redirect(c.recording_url, 302);
  });
}
