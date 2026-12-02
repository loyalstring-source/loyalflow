// "Waiting on me" and the joining and leaving checklists. Registered before the people routes, so /people/checklists is not read as a person.
import type { App } from '../app.ts';
import { Router, htmlResponse, HttpError } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { waitingFor, stuckByTeam, seesAllWaiting } from '../modules/nudges/chase.ts';
import * as cl from '../modules/people/checklists.ts';
import { canManage as isHr } from '../modules/assets/service.ts';
import { waitingPage, checklistsPage, checklistPage } from '../ui/pages/chase.ts';
import { done, fail, view, user, str } from './helpers.ts';

type Ctx = Parameters<Parameters<Router<Employee>['get']>[1]>[0];
export function register(r: Router<Employee>, app: App): void {
  const attempt = async (ctx: Ctx, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1]) => { try { return done(ctx, fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  r.get('/waiting', (ctx) => { const u = user(ctx); return htmlResponse(waitingPage(view(ctx), { mine: waitingFor(app, u), teams: seesAllWaiting(app, u) ? stuckByTeam(app) : null, lists: cl.canSeeChecklists(app, u) ? cl.openChecklists(app).length : 0 })); });
  const see = (ctx: Ctx): Employee => { const u = user(ctx); if (!cl.canSeeChecklists(app, u)) throw new HttpError(403, 'Joining and leaving checklists are open to HR, Accounts and the person\'s manager.'); return u; };
  r.get('/people/checklists', (ctx) => { const u = see(ctx); const wide = isHr(app, u) || cl.canWork(app, u, ''); const mine = (c: cl.Checklist): boolean => wide || cl.canWork(app, u, c.employee_id);
    return htmlResponse(checklistsPage(view(ctx), { open: cl.openChecklists(app).filter(mine), done: cl.recentChecklists(app).filter(mine), people: isHr(app, u) ? app.db.all("SELECT id, full_name AS name FROM employees WHERE status = 'active' ORDER BY full_name") : [], canStart: isHr(app, u) })); });
  r.post('/people/checklists/start', (ctx) => attempt(ctx, (b) => { const c = cl.startChecklist(app, user(ctx), str(b, 'employeeId'), str(b, 'kind') === 'joining' ? 'joining' : 'leaving'); return { redirect: `/people/checklists/${c.id}` }; }));
  r.post('/people/checklists/items/:id', (ctx) => attempt(ctx, (b) => { cl.tick(app, user(ctx), Number(ctx.params.id), { done: str(b, 'done') === '1', na: str(b, 'na') === '1', note: str(b, 'note') }); return { reload: true }; }));
  r.get('/people/checklists/:id', (ctx) => { const u = see(ctx); const c = cl.getChecklist(app, ctx.params.id); if (!c) throw new HttpError(404, 'That checklist is not on record.'); if (!cl.canWork(app, u, c.employee_id)) throw new HttpError(403, 'This checklist is for another team.');
    const list = cl.items(app, c.id); return htmlResponse(checklistPage(view(ctx), { c, items: list, blockers: Object.fromEntries(list.map((i) => [i.key, c.status === 'open' ? cl.blocker(app, c, i.key) : ''])), canWork: true, canClose: isHr(app, u) })); });
  r.post('/people/checklists/:id/close', (ctx) => attempt(ctx, () => { const c = cl.closeChecklist(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: `${c.kind === 'leaving' ? 'Leaving' : 'Joining'} checklist closed`, body: c.name, kind: 'success' } }; }));
}
