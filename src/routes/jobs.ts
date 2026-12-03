// My jobs: the simple phone screen for the production floor. A person sees only work orders in their own name.
import type { App } from '../app.ts';
import { Router, htmlResponse, HttpError, type Ctx } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { deptCode } from '../lib/scope.ts';
import { getSetting } from '../lib/settings.ts';
import { audit } from '../lib/audit.ts';
import { localDateString } from '../lib/time.ts';
import { listWorkOrders, requireWorkOrder, moveWorkOrder, stagesInUse, type WorkOrder } from '../modules/production/service.ts';
import { myJobsPage } from '../ui/pages/jobs.ts';
import { done, fail, view, user, str } from './helpers.ts';

/** The people who run the floor: the Production head from Settings and the team leads of Production. */
export function floorLeads(app: App): string[] {
  const ids = app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'PRD' AND e.functional_role IN ('team_lead', 'hod') AND e.status = 'active'").map((r) => r.id);
  const hod = getSetting(app.db, 'company').productionHodId; return [...new Set([...(hod ? [hod] : []), ...ids])];
}
export function myJobs(app: App, me: Employee, now = new Date()): { today: string; mine: WorkOrder[]; passed: WorkOrder[]; free: WorkOrder[]; next: 'qc' | 'packed'; lead: string } {
  const all = listWorkOrders(app, { stages: ['queued', 'in_production', 'qc', 'packed'], limit: 1000 }); const leads = floorLeads(app); const floor = deptCode(app.db, me) === 'PRD';
  const order = (a: WorkOrder, b: WorkOrder): number => (a.stage === b.stage ? 0 : a.stage === 'in_production' ? -1 : 1);
  return { today: localDateString(now), mine: all.filter((w) => w.assignee_id === me.id && (w.stage === 'queued' || w.stage === 'in_production')).sort(order), passed: all.filter((w) => w.assignee_id === me.id && (w.stage === 'qc' || w.stage === 'packed')).slice(0, 8),
    free: floor && !leads.includes(me.id) ? all.filter((w) => w.stage === 'queued' && w.kind === 'order' && (!w.assignee_id || leads.includes(w.assignee_id))).slice(0, 10) : [], next: stagesInUse(app).includes('qc') ? 'qc' : 'packed',
    lead: leads.length ? app.db.get<{ n: string }>('SELECT full_name AS n FROM employees WHERE id = ?', [leads[0]])?.n || '' : '' };
}

export function register(r: Router<Employee>, app: App): void {
  type C = Ctx<Employee>;
  const attempt = async (ctx: C, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1]) => { try { return done(ctx, fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  const tell = (me: Employee, title: string, body: string, id: string, kind: 'info' | 'warn' = 'info'): void => { for (const who of floorLeads(app)) if (who !== me.id) app.notify.send({ employeeId: who, title, body, link: `/work-orders/${id}`, kind, email: false }); };
  const own = (ctx: C): { me: Employee; w: WorkOrder } => { const me = user(ctx); const w = requireWorkOrder(app, ctx.params.id); if (w.assignee_id !== me.id) throw new HttpError(403, 'This job is not in your name. · यह काम आपके नाम पर नहीं है।'); return { me, w }; };

  r.get('/my-jobs', (ctx) => { const v = view(ctx); return htmlResponse(myJobsPage(v, myJobs(app, v.user))); });
  r.post('/my-jobs/:id/take', (ctx) => attempt(ctx, () => {
    const me = user(ctx); const w = requireWorkOrder(app, ctx.params.id); if (deptCode(app.db, me) !== 'PRD') throw new HttpError(403, 'Free jobs are taken by the Production team.');
    if (w.stage !== 'queued' || (w.assignee_id && w.assignee_id !== me.id && !floorLeads(app).includes(w.assignee_id))) throw new HttpError(409, 'Someone else has already taken this job. · यह काम किसी और ने ले लिया है।');
    app.db.run('UPDATE work_orders SET assignee_id = ?, updated_at = ? WHERE id = ?', [me.id, new Date().toISOString(), w.id]); audit(app.db, { entity: 'work_order', entityId: w.id, action: 'assign', actorId: me.id, after: { assignee: me.full_name } });
    moveWorkOrder(app, me, w.id, 'in_production'); tell(me, `${me.full_name} took ${w.id}`, `${w.product} × ${w.qty}`, w.id);
    return { reload: true, toast: { title: 'The job is yours · काम आपका है', kind: 'success' } };
  }));
  r.post('/my-jobs/:id/start', (ctx) => attempt(ctx, () => { const { me, w } = own(ctx); if (w.stage !== 'queued') throw new HttpError(409, 'This job has already been started.'); moveWorkOrder(app, me, w.id, 'in_production'); return { reload: true, toast: { title: 'Started · शुरू हो गया', kind: 'success' } }; }));
  r.post('/my-jobs/:id/done', (ctx) => attempt(ctx, () => {
    const { me, w } = own(ctx); if (w.stage !== 'in_production') throw new HttpError(409, 'Press Start first. · पहले शुरू करें दबाएँ।');
    const next = stagesInUse(app).includes('qc') ? 'qc' : 'packed'; moveWorkOrder(app, me, w.id, next);
    tell(me, `${w.id} finished by ${me.full_name}`, `${w.product} × ${w.qty}. ${next === 'qc' ? 'Ready for checking.' : 'Ready for dispatch.'}`, w.id);
    return { reload: true, confetti: true, toast: { title: 'Well done · शाबाश', body: next === 'qc' ? 'Sent for checking. · जाँच के लिए भेजा गया।' : 'Sent for dispatch. · भेजने के लिए तैयार।', kind: 'success' } };
  }));
  r.post('/my-jobs/:id/problem', (ctx) => attempt(ctx, (b) => {
    const { me, w } = own(ctx); const note = str(b, 'note').trim().slice(0, 300); if (note.length < 3) throw new HttpError(400, 'Say what the problem is. · दिक्कत बताएँ।');
    app.db.run('UPDATE work_orders SET notes = ?, updated_at = ? WHERE id = ?', [`${w.notes ? `${w.notes}\n` : ''}Problem (${me.full_name}, ${localDateString(new Date())}): ${note}`, new Date().toISOString(), w.id]);
    audit(app.db, { entity: 'work_order', entityId: w.id, action: 'problem', actorId: me.id, after: { note } }); tell(me, `Problem on ${w.id}`, `${me.full_name}: ${note}`, w.id, 'warn');
    return { reload: true, toast: { title: 'Your team lead has been told · लीड को बता दिया गया', kind: 'success' } };
  }));
}
