// Pre-sales: the lead list, the call screen, importing, sharing leads out, collateral, and passing a lead to field sales.
import type { App } from '../app.ts';
import { Router, htmlResponse, file, json, HttpError } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import * as ps from '../modules/presales/service.ts';
import { leadsPage, leadPage, importPage, sharePage, collateralPage, handoverModal, addLeadModal, editLeadModal, visitPage } from '../ui/pages/presales.ts';
import { done, fail, view, user, str, num } from './helpers.ts';
import { importHistory, historySpan } from '../modules/presales/daily.ts';

const MIME: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };

/** The link a customer opens from WhatsApp. No sign-in: the long random token in the link is the key. */
export function registerPublic(r: Router<Employee>, app: App): void {
  r.get('/c/:token', (ctx) => {
    const f = ps.collateralFile(app, ctx.params.token); if (!f) throw new HttpError(404, 'This file is no longer available. Please ask us to send it again.');
    const ext = (f.name.split('.').pop() || '').toLowerCase(); const res = file(f.body, f.name, MIME[ext] || 'application/octet-stream', ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'mp4'].includes(ext));
    res.headers['cache-control'] = 'private, max-age=3600'; res.headers['x-robots-tag'] = 'noindex'; return res;
  });
}

export function register(r: Router<Employee>, app: App): void {
  type C = Parameters<typeof fail>[0];
  const guard = async (ctx: C, fn: () => unknown | Promise<unknown>) => { try { return await fn() as ReturnType<typeof done>; } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  const worker = (u: Employee): void => { if (!ps.canWork(app, u)) throw new HttpError(403, 'Leads are for the Pre-sales and sales teams.'); };
  const runner = (u: Employee): void => { if (!ps.canRun(app, u)) throw new HttpError(403, 'Importing and sharing out leads is for the Pre-sales team and sales managers.'); };

  r.get('/presales', (ctx) => {
    const v = view(ctx); worker(v.user); const run = ps.canRun(app, v.user); const q = ctx.query;
    const who = run ? q.get('who') || 'me' : 'me'; const stage = (q.get('stage') || 'due') as ps.LeadStage | 'due' | 'open';
    const f: ps.LeadFilter = { stage: stage === 'due' || stage === 'open' || ps.STAGES.includes(stage) ? stage : 'due', q: (q.get('q') || '').trim().slice(0, 60) || undefined, batchId: num({ b: q.get('batch') || '' }, 'b') || undefined };
    if (who === 'me') f.ownerId = v.user.id; else if (who === 'none') f.unassigned = true; else if (who !== 'all') f.ownerId = who;
    const page = Math.max(1, Number(q.get('page')) || 1); f.limit = 100; f.offset = (page - 1) * 100;
    const ownerForCounts = who === 'me' ? v.user.id : who !== 'all' && who !== 'none' ? who : undefined;
    return htmlResponse(leadsPage(v, { leads: ps.listLeads(app, f), total: ps.countLeads(app, f), page, counts: ps.stageCounts(app, ownerForCounts), due: ps.countLeads(app, { ...f, stage: 'due', q: undefined, offset: 0 }), stage: f.stage as string, who, q: f.q || '', run,
      callers: run ? ps.callers(app) : [], board: run ? ps.teamBoard(app) : [], unassigned: run ? ps.countLeads(app, { unassigned: true, stage: 'open' }) : 0, next: ps.nextLead(app, v.user.id)?.id || null }));
  });
  r.get('/presales/next', (ctx) => { const u = user(ctx); worker(u); const n = ps.nextLead(app, u.id, ctx.query.get('after') || ''); return { status: 303, headers: { location: n ? `/presales/lead/${n.id}` : '/presales?done=1' }, body: '' }; });
  r.get('/presales/new', (ctx) => { worker(user(ctx)); return htmlResponse(addLeadModal()); });
  r.post('/presales/new', async (ctx) => guard(ctx, async () => { const l = ps.addLead(app, user(ctx), await ctx.body()); return done(ctx, { redirect: `/presales/lead/${l.id}`, toast: { title: 'Lead added', body: l.name, kind: 'success' } }); }));

  // ----- a visit in person, entered on the phone -----
  r.get('/presales/visit', (ctx) => { const v = view(ctx); worker(v.user); return htmlResponse(visitPage(v, { cities: ps.recentCities(app, v.user.id), today: ps.myVisitsToday(app, v.user.id), saved: ctx.query.get('saved') || '' })); });
  r.post('/presales/visit', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const b64 = str(b, 'photo');
    const out = ps.logVisit(app, user(ctx), { name: str(b, 'name'), contact_name: str(b, 'contact_name'), phone: str(b, 'phone'), city: str(b, 'city'), area: str(b, 'area'), outcome: str(b, 'outcome'), remark: str(b, 'remark'), next: str(b, 'next'), interest: str(b, 'interest'), lat: b.lat, lng: b.lng, photo: b64 ? Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64') : null });
    return done(ctx, { redirect: `/presales/visit?saved=${out.lead.id}`, toast: { title: 'Visit saved', body: out.existing ? `${out.lead.name} was already on the list; the visit is added there.` : out.lead.name, kind: 'success' } });
  }));
  r.get('/presales/lead/:id/photo', (ctx) => { const f = ps.leadPhoto(app, user(ctx), ctx.params.id); if (!f) throw new HttpError(404, 'There is no photo on this lead.'); const res = file(f.body, 'visit-photo', f.mime, true); res.headers['cache-control'] = 'private, max-age=86400'; return res; });

  // ----- one lead: the call screen -----
  r.get('/presales/lead/:id', (ctx) => {
    const v = view(ctx); worker(v.user); const l = ps.requireLead(app, v.user, ctx.params.id);
    return htmlResponse(leadPage(v, { l, events: ps.listEvents(app, l.id), collateral: ps.listCollateral(app), message: ps.getMessage(app), deal: ps.dealProgress(app, l), next: ps.nextLead(app, v.user.id, l.id)?.id || null, run: ps.canRun(app, v.user) }));
  });
  r.get('/presales/lead/:id/edit', (ctx) => { const u = user(ctx); return htmlResponse(editLeadModal(ps.requireLead(app, u, ctx.params.id))); });
  r.post('/presales/lead/:id/edit', async (ctx) => guard(ctx, async () => { ps.editLead(app, user(ctx), ctx.params.id, await ctx.body()); return done(ctx, { reload: true, toast: { title: 'Saved', kind: 'success' } }); }));
  r.post('/presales/lead/:id/call', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const u = user(ctx); const l = ps.logCall(app, u, ctx.params.id, { outcome: str(b, 'outcome'), remark: str(b, 'remark'), next: str(b, 'next') });
    const n = str(b, 'then') === 'next' ? ps.nextLead(app, u.id, l.id) : undefined;
    return done(ctx, { redirect: n ? `/presales/lead/${n.id}` : str(b, 'then') === 'next' ? '/presales?done=1' : `/presales/lead/${l.id}`, toast: { title: 'Call saved', body: `${l.name}: ${ps.OUTCOME_LABEL[l.last_outcome] || ''}`, kind: 'success' } });
  }));
  r.post('/presales/lead/:id/follow-up', async (ctx) => guard(ctx, async () => { const b = await ctx.body(); ps.setFollowUp(app, user(ctx), ctx.params.id, { next: str(b, 'next'), remark: str(b, 'remark') }); return done(ctx, { reload: true, toast: { title: 'Follow-up saved', kind: 'success' } }); }));
  r.post('/presales/lead/:id/collateral', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const raw = b.items; const ids = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((x) => Number(x)).filter((x) => x > 0);
    const out = ps.sendCollateral(app, user(ctx), ctx.params.id, ids, str(b, 'message'));
    return json({ ok: true, open: out.wa, reload: true, toast: { title: 'Collateral recorded as sent', body: 'WhatsApp opens with the message ready. Press Send there.', kind: 'success' } });
  }));
  r.post('/presales/lead/:id/demo', async (ctx) => guard(ctx, async () => { const b = await ctx.body(); ps.planDemo(app, user(ctx), ctx.params.id, { mode: str(b, 'mode'), at: str(b, 'at'), remark: str(b, 'remark') }); return done(ctx, { reload: true, toast: { title: 'Demo planned', kind: 'success' } }); }));
  r.post('/presales/lead/:id/demo-done', async (ctx) => guard(ctx, async () => { const b = await ctx.body(); ps.demoDone(app, user(ctx), ctx.params.id, { remark: str(b, 'remark'), next: str(b, 'next') }); return done(ctx, { reload: true, toast: { title: 'Demo marked as given', kind: 'success' } }); }));
  r.post('/presales/lead/:id/close', async (ctx) => guard(ctx, async () => { const b = await ctx.body(); ps.closeLead(app, user(ctx), ctx.params.id, str(b, 'reason') || str(b, 'note')); return done(ctx, { reload: true, toast: { title: 'Lead closed', kind: 'info' } }); }));
  r.post('/presales/lead/:id/reopen', async (ctx) => guard(ctx, () => { ps.reopenLead(app, user(ctx), ctx.params.id); return done(ctx, { reload: true }); }));
  r.get('/presales/lead/:id/handover', (ctx) => { const u = user(ctx); return htmlResponse(handoverModal(ps.requireLead(app, u, ctx.params.id), ps.fieldSales(app))); });
  r.post('/presales/lead/:id/handover', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const l = ps.handToSales(app, user(ctx), ctx.params.id, { toId: str(b, 'toId'), note: str(b, 'note'), value: num(b, 'value'), title: str(b, 'title') });
    return done(ctx, { reload: true, confetti: true, toast: { title: `Passed to ${l.handed_name}`, body: `It is now deal ${l.deal_id} in the pipeline.`, kind: 'success' } });
  }));

  // ----- import, share out, move -----
  r.get('/presales/import', (ctx) => { const v = view(ctx); runner(v.user); return htmlResponse(importPage(v, { batches: ps.listBatches(app), last: Number(ctx.query.get('batch')) || 0, history: historySpan(app) })); });
  r.post('/presales/history', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const b64 = str(b, 'file'); if (!b64) throw new HttpError(400, 'Choose a file first.');
    const res = importHistory(app, user(ctx), str(b, 'fileName') || 'log.csv', Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64')); const unknown = res.members.filter((m) => !m.matched).map((m) => m.name);
    return done(ctx, { redirect: `/reports/presales-daily?from=${res.from}&to=${res.to}`, toast: { title: `${res.saved} daily lines loaded`, body: unknown.length ? `${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not in People, so ${unknown.length === 1 ? 'the name is' : 'the names are'} kept as written.` : undefined, kind: 'success' } });
  }));
  r.get('/presales/template.xlsx', (ctx) => { runner(user(ctx)); return file(ps.template(), 'loyalflow-leads-template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); });
  r.post('/presales/import', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const b64 = str(b, 'file'); if (!b64) throw new HttpError(400, 'Choose a file first.');
    const res = ps.importLeads(app, user(ctx), str(b, 'fileName') || 'upload.xlsx', Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64'));
    return done(ctx, { redirect: res.added ? `/presales/share?batch=${res.batchId}` : `/presales/import?batch=${res.batchId}`, toast: { title: `${res.added} lead${res.added === 1 ? '' : 's'} added`, body: [res.duplicates ? `${res.duplicates} already on the list` : '', res.noPhone ? `${res.noPhone} without a phone number` : '', res.noLocation ? `${res.noLocation} without a location` : ''].filter(Boolean).join(', ') || undefined, kind: res.added ? 'success' : 'warn' } });
  }));
  r.get('/presales/share', (ctx) => {
    const v = view(ctx); runner(v.user); const batch = Number(ctx.query.get('batch')) || 0; const m = ctx.query.get('by'); const by = m === 'city' || m === 'language' ? m : 'random';
    return htmlResponse(sharePage(v, { by, batch, batches: ps.listBatches(app), callers: ps.callers(app), groups: by === 'random' ? [] : ps.unassignedGroups(app, by, batch || undefined), unassigned: ps.countLeads(app, { unassigned: true, stage: 'open', batchId: batch || undefined }) }));
  });
  r.post('/presales/share', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const method = str(b, 'method') as ps.ShareInput['method']; const people = Array.isArray(b.people) ? b.people.map(String) : b.people ? [String(b.people)] : [];
    const map: Record<string, string> = {}; const n = Math.min(500, num(b, 'count') ?? 0); for (let i = 0; i < n; i++) if (str(b, `to_${i}`)) map[str(b, `val_${i}`)] = str(b, `to_${i}`);
    const res = ps.shareOut(app, user(ctx), { method: ['random', 'city', 'language'].includes(method) ? method : 'random', batchId: num(b, 'batch') || undefined, people, map });
    return done(ctx, { redirect: res.left ? `/presales/share?by=${method}${num(b, 'batch') ? `&batch=${num(b, 'batch')}` : ''}` : '/presales?who=all&stage=new', toast: { title: `${res.given} lead${res.given === 1 ? '' : 's'} shared out`, body: `${res.per.map((p) => `${p.name.split(' ')[0]} ${p.n}`).join(', ')}${res.left ? `. ${res.left} still unassigned.` : ''}`, kind: 'success' } });
  }));
  r.post('/presales/move', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const ids = Array.isArray(b.ids) ? b.ids.map(String) : b.ids ? [String(b.ids)] : [];
    const n = ps.reassign(app, user(ctx), ids, str(b, 'toId')); return done(ctx, { reload: true, toast: { title: `${n} lead${n === 1 ? '' : 's'} moved`, kind: 'success' } });
  }));

  // ----- collateral -----
  r.get('/presales/collateral', (ctx) => { const v = view(ctx); worker(v.user); return htmlResponse(collateralPage(v, { items: ps.listCollateral(app), message: ps.getMessage(app), run: ps.canRun(app, v.user), links: Object.fromEntries(ps.listCollateral(app).map((c) => [c.id, ps.collateralLink(app, c)])) })); });
  r.post('/presales/collateral', async (ctx) => guard(ctx, async () => {
    const b = await ctx.body(); const b64 = str(b, 'file');
    const c = ps.saveCollateral(app, user(ctx), { title: str(b, 'title'), url: str(b, 'url'), fileName: str(b, 'fileName'), file: b64 ? Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64') : null });
    return done(ctx, { reload: true, toast: { title: 'Added', body: c.title, kind: 'success' } });
  }));
  r.post('/presales/collateral/:id/remove', async (ctx) => guard(ctx, () => { ps.removeCollateral(app, user(ctx), Number(ctx.params.id)); return done(ctx, { reload: true, toast: { title: 'Removed', kind: 'info' } }); }));
  r.post('/presales/message', async (ctx) => guard(ctx, async () => { ps.saveMessage(app, user(ctx), str(await ctx.body(), 'message')); return done(ctx, { reload: true, toast: { title: 'Message saved', kind: 'success' } }); }));
}
