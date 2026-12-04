// Leave under the Attendance and Leave Policy: my leave, a person's leave book for HR and managers, the rules and the year end.
import { doorDay, rules as attRules } from '../modules/hr/attendance-rules.ts';
import type { App } from '../app.ts';
import { Router, htmlResponse, file, HttpError, type Ctx } from '../lib/http.ts';
import { getEmployee, type Employee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import { localDateString } from '../lib/time.ts';
import * as lists from '../lib/lists.ts';
import * as lv from '../modules/hr/leave.ts';
import { leavePage, leaveRulesPage, leaveYearEndPage, latePage, policiesPage, policyPage, policyFormPage, type LeaveForm } from '../ui/pages/leave.ts';
import * as disc from '../modules/hr/discipline.ts';
import * as pn from '../modules/hr/punch.ts';
import { saveRules, canEditRules } from '../modules/hr/attendance-rules.ts';
import { punchModal, punchDetailModal, officesPage } from '../ui/pages/leave.ts';
import * as pol from '../modules/hr/policies.ts';
import { rules as attendanceRules } from '../modules/hr/attendance-rules.ts';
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

  // ----- punching with a photo and the position; office fences -----
  r.get('/attendance/punch', (ctx) => { const ru = attendanceRules(app); return htmlResponse(punchModal({ kind: ctx.query.get('kind') === 'out' ? 'out' : 'in', needPhoto: ru.punchPhoto, needLocation: ru.punchLocation, fences: pn.fenced(app).length, keepDays: ru.photoKeepDays })); });
  r.get('/attendance/punch-detail/:employee/:date', (ctx) => { const me = user(ctx); const p = pn.punchDetail(app, me, ctx.params.employee, ctx.params.date); const names = new Map(pn.offices(app).map((o) => [o.id, o.name])); return htmlResponse(punchDetailModal({ name: getEmployee(app.db, ctx.params.employee)?.full_name || '', employeeId: ctx.params.employee, p, siteName: (id) => names.get(id) || '', door: (() => { const dd = doorDay(app, ctx.params.employee, ctx.params.date); return dd && dd.knowsDoors ? { breaks: dd.breaks, outNow: ctx.params.date === localDateString(new Date()) ? dd.outNow : null, lunchMinutes: attRules(app).lunchMinutes } : null; })() })); });
  r.get('/attendance/punch-photo/:employee/:date/:kind', (ctx) => { const f = pn.punchPhoto(app, user(ctx), ctx.params.employee, ctx.params.date, ctx.params.kind); return file(f.buf, `punch-${ctx.params.date}-${ctx.params.kind}.jpg`, f.mime, true); });
  r.get('/attendance/offices', (ctx) => { const v = view(ctx); if (!canEditRules(app, v.user)) throw new HttpError(403, 'Only HR and the executives set office locations.'); return htmlResponse(officesPage(v, { offices: pn.offices(app), rules: attendanceRules(app) })); });
  r.post('/attendance/offices', (ctx) => attempt(ctx, (b) => { const o = pn.saveOffice(app, user(ctx), { id: str(b, 'id') || undefined, name: str(b, 'name'), city: str(b, 'city'), address: str(b, 'address'), lat: str(b, 'lat'), lng: str(b, 'lng'), radius: str(b, 'radius') }); return { reload: true, toast: { title: 'Saved', body: o.lat != null ? `${o.name}: fence of ${o.radius_m} metres.` : `${o.name} has no position yet.`, kind: o.lat != null ? 'success' : 'warn' } }; }));
  r.post('/attendance/punch-rules', (ctx) => attempt(ctx, (b) => { const on = (k: string): boolean => b[k] === 'on' || b[k] === true || b[k] === '1'; saveRules(app, user(ctx), { punchPhoto: on('punchPhoto'), punchLocation: on('punchLocation'), photoKeepDays: Number(str(b, 'photoKeepDays')) }); return { reload: true, toast: { title: 'Saved', kind: 'success' } }; }));

  // ----- late coming, warnings and the two-week plan -----
  r.get('/attendance/late', (ctx) => {
    const v = view(ctx); const today = localDateString(new Date()); const p = lv.policy(app);
    return htmlResponse(latePage(v, { rows: disc.board(app, v.user, today), canRecord: disc.canRecord(app, v.user), own: !disc.managesPeople(app, v.user), canManage: lv.canManageLeave(app, v.user), rules: attendanceRules(app), live: today >= p.startsOn, startsOn: p.startsOn, month: new Date(`${today}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }));
  });
  r.post('/attendance/late/plan/:id', (ctx) => attempt(ctx, (b) => { disc.closeDap(app, user(ctx), Number(ctx.params.id), str(b, 'outcome'), str(b, 'note')); return { reload: true, toast: { title: 'Outcome recorded', kind: 'success' } }; }));
  r.post('/attendance/late/:id', (ctx) => attempt(ctx, (b) => { const a = disc.issue(app, user(ctx), ctx.params.id, str(b, 'kind'), str(b, 'note')); return { reload: true, toast: { title: `${disc.ACTION_LABEL[a.kind]} recorded`, body: 'The person, their manager, the COO and the CEO have been told.', kind: 'success' } }; }));

  // ----- policies to read and accept -----
  r.get('/policies', (ctx) => { const v = view(ctx); return htmlResponse(policiesPage(v, { list: pol.listPolicies(app, v.user), canManage: pol.canManage(app, v.user), accepted: pol.accepted })); });
  r.get('/policies/new', (ctx) => { const v = view(ctx); if (!pol.canManage(app, v.user)) throw new HttpError(403, 'Policies are added by HR or an executive.'); return htmlResponse(policyFormPage(v, null)); });
  r.post('/policies/save', (ctx) => attempt(ctx, (b) => { const p = pol.savePolicy(app, user(ctx), { id: str(b, 'id') || undefined, title: str(b, 'title'), version: str(b, 'version'), body: str(b, 'body'), file: str(b, 'file') ? { base64: str(b, 'file'), name: str(b, 'fileName') || 'policy.pdf' } : null }); return { redirect: `/policies/${p.id}`, toast: { title: 'Saved', body: 'Everyone is asked to read and accept this version.', kind: 'success' } }; }));
  r.get('/policies/:id', (ctx) => { const v = view(ctx); const p = pol.getPolicy(app, v.user, ctx.params.id); if (!p || !p.active) throw new HttpError(404, 'That policy is not on record.'); const m = pol.canManage(app, v.user); return htmlResponse(policyPage(v, { p, ok: pol.accepted(p), canManage: m, acks: m ? pol.acks(app, p.id) : [] })); });
  r.get('/policies/:id/edit', (ctx) => { const v = view(ctx); if (!pol.canManage(app, v.user)) throw new HttpError(403, 'Policies are changed by HR or an executive.'); const p = pol.getPolicy(app, v.user, ctx.params.id); if (!p) throw new HttpError(404, 'That policy is not on record.'); return htmlResponse(policyFormPage(v, p)); });
  r.get('/policies/:id/file', (ctx) => { const f = pol.policyFile(app, ctx.params.id); return file(f.buf, f.name, 'application/pdf', true); });
  r.post('/policies/:id/accept', (ctx) => attempt(ctx, () => { pol.accept(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: 'Thank you', body: 'Your acceptance is recorded.', kind: 'success' } }; }));
  r.post('/policies/:id/retire', (ctx) => attempt(ctx, () => { pol.retire(app, user(ctx), ctx.params.id); return { redirect: '/policies', toast: { title: 'Withdrawn', kind: 'success' } }; }));
}
