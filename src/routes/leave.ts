// Leave under the Attendance and Leave Policy: my leave, a person's leave book for HR and managers, the rules and the year end.
import type { App } from '../app.ts';
import { Router, htmlResponse, file, HttpError, type Ctx } from '../lib/http.ts';
import { getEmployee, type Employee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import { localDateString } from '../lib/time.ts';
import * as lists from '../lib/lists.ts';
import * as lv from '../modules/hr/leave.ts';
import { leavePage, leaveRulesPage, leaveYearEndPage, type LeaveForm } from '../ui/pages/leave.ts';
import { done, fail, view, user, str, num } from './helpers.ts';

/** What the request form needs: the policy, the balances on the day they will apply, and the old types while those still run. */
export function leaveFormData(app: App, me: Employee, preset = ''): LeaveForm {
  const p = lv.policy(app); const today = localDateString(new Date()); const live = today >= p.startsOn; const asOf = live ? today : p.startsOn;
  const fyStart = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`;
  const used = app.db.all<{ type: string; days: number }>("SELECT type, SUM(days) AS days FROM leave_requests WHERE employee_id = ? AND status = 'approved' AND from_date >= ? GROUP BY type", [me.id, fyStart]);
  return { policy: p, live, today, balances: lv.balances(app, me, asOf), onProbation: lv.onProbation(app, me, asOf), probationEnds: lv.probationEnds(app, me), preset: preset === 'WFH' ? 'WFH' : '',
    oldTypes: live ? [] : lists.items('hr.leaveTypes').map((t) => ({ code: t.value, label: t.label, left: (t.n ?? 0) - (used.find((u) => u.type === t.value)?.days || 0) })) };
}

export function register(r: Router<Employee>, app: App): void {
  type C = Ctx<Employee>;
  const attempt = async (ctx: C, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1]) => { try { return done(ctx, fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  const years = (): number[] => { const y = Number(localDateString(new Date()).slice(0, 4)); const first = Number(lv.policy(app).startsOn.slice(0, 4)); return [...new Set([y - 1, y, y + 1])].filter((x) => x >= Math.min(first, y)); };
  /** HR and the executives see anyone. A manager sees the people who report to them. Everyone sees their own. */
  const personFor = (ctx: C): { me: Employee; e: Employee; mine: boolean } => {
    const me = user(ctx); const id = ctx.query.get('person') || ''; if (!id || id === me.id) return { me, e: me, mine: true };
    const e = getEmployee(app.db, id); if (!e || !(lv.canManageLeave(app, me) || isExecutive(me) || e.reporting_manager_id === me.id)) throw new HttpError(404, 'That person\'s leave is not open to you.');
    return { me, e, mine: false };
  };

  r.get('/leave', (ctx) => {
    const v = view(ctx); const { me, e, mine } = personFor(ctx); const today = localDateString(new Date()); const p = lv.policy(app);
    const year = Number(ctx.query.get('year')) || Number((today >= p.startsOn ? today : p.startsOn).slice(0, 4));
    return htmlResponse(leavePage(v, { person: { id: e.id, name: e.full_name }, mine, canManage: lv.canManageLeave(app, me), book: lv.leaveBook(app, e, year, today), policy: p, years: years() }));
  });
  r.get('/leave/rules', (ctx) => { const v = view(ctx); if (!lv.canManageLeave(app, v.user)) throw new HttpError(403, 'Only HR and the executives change the leave rules.'); return htmlResponse(leaveRulesPage(v, lv.policy(app))); });
  r.post('/leave/rules', (ctx) => attempt(ctx, (b) => { lv.savePolicy(app, user(ctx), { startsOn: str(b, 'startsOn'), elPerMonth: num(b, 'elPerMonth'), elCreditOn: str(b, 'elCreditOn'), slclPerYear: num(b, 'slclPerYear'), probationMonths: num(b, 'probationMonths'), elNoticeDays: num(b, 'elNoticeDays'), elMaxRun: num(b, 'elMaxRun'), slclMaxRun: num(b, 'slclMaxRun'), medicalAfterDays: num(b, 'medicalAfterDays') }); return { reload: true, toast: { title: 'Leave rules saved', kind: 'success' } }; }));
  r.get('/leave/year-end', (ctx) => {
    const v = view(ctx); if (!lv.canManageLeave(app, v.user) && !isExecutive(v.user)) throw new HttpError(403, 'The year-end list is for HR and the executives.');
    const today = localDateString(new Date()); const p = lv.policy(app); const year = Number(ctx.query.get('year')) || Number((today >= p.startsOn ? today : p.startsOn).slice(0, 4));
    return htmlResponse(leaveYearEndPage(v, { year, rows: lv.yearEnd(app, year), years: years(), startsOn: p.startsOn }));
  });
  r.post('/leave/adjust', (ctx) => attempt(ctx, (b) => { lv.adjust(app, user(ctx), str(b, 'person'), { type: str(b, 'type'), year: Number(str(b, 'year')), days: Number(str(b, 'days')), note: str(b, 'note') }); return { reload: true, toast: { title: 'Balance corrected', kind: 'success' } }; }));
  r.post('/leave/:id/cancel', (ctx) => attempt(ctx, () => { lv.cancelLeave(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: 'Cancelled', body: 'The days are back in the balance.', kind: 'success' } }; }));
  r.post('/leave/:id/ask-paper', (ctx) => attempt(ctx, () => { lv.askForPaper(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: 'Asked', body: 'The person has been told to attach it.', kind: 'success' } }; }));
  r.post('/leave/:id/paper', (ctx) => attempt(ctx, (b) => { if (!str(b, 'file')) throw new HttpError(400, 'Choose the file.'); lv.attachPaper(app, user(ctx), ctx.params.id, { base64: str(b, 'file'), name: str(b, 'fileName') || 'certificate.pdf' }); return { reload: true, toast: { title: 'Attached', body: 'Only you and HR can open it.', kind: 'success' } }; }));
  r.get('/leave/:id/paper', (ctx) => { const f = lv.paper(app, user(ctx), ctx.params.id); return file(f.buf, f.name, f.mime, true); });
}
