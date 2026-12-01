// Reports: the hub, one screen per report, and the Excel export.
import type { App } from '../app.ts';
import { Router, htmlResponse, file } from '../lib/http.ts';
import { type Employee, listDepartments, listEmployees } from '../modules/people/model.ts';
import { scopeFor } from '../lib/scope.ts';
import { buildXlsx, type Sheet } from '../lib/xlsx.ts';
import { localDateString } from '../lib/time.ts';
import { reportsFor, getReport, runReport, defaultRange, MENU_OF, type Column, type Cell } from '../modules/reports/engine.ts';
import { reportsHubPage, reportPage } from '../ui/pages/reports.ts';
import { reportsFloorPage } from '../ui/pages/reports-floor.ts';
import { buildBrief, teamsUserSees } from '../modules/brief/service.ts';
import { fail, view, done, user, str } from './helpers.ts';
import { HttpError } from '../lib/http.ts';
import { listViews, saveView, deleteView } from '../modules/reports/views.ts';
import { measures, departments } from '../modules/brief/service.ts';
import { KPI_DEFS } from '../modules/kpi/engine.ts';
import { dictionaryPage, saveViewModal } from '../ui/pages/reports.ts';

function quickRanges(now = new Date()): { label: string; from: string; to: string }[] {
  const today = localDateString(now); const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); const p2 = (n: number): string => String(n).padStart(2, '0');
  const first = (yy: number, mm: number): string => { while (mm < 1) { mm += 12; yy--; } return `${yy}-${p2(mm)}-01`; };
  const lastDay = (yy: number, mm: number): string => { while (mm < 1) { mm += 12; yy--; } return `${yy}-${p2(mm)}-${p2(new Date(Date.UTC(yy, mm, 0)).getUTCDate())}`; };
  const fy = m >= 4 ? y : y - 1;
  const dow = new Date(today + 'T00:00:00Z').getUTCDay() || 7; const monday = new Date(Date.parse(today + 'T00:00:00Z') - (dow - 1) * 86400000).toISOString().slice(0, 10);
  return [{ label: 'Today', from: today, to: today }, { label: 'This week', from: monday, to: today }, { label: 'This month', from: first(y, m), to: today }, { label: 'Last month', from: first(y, m - 1), to: lastDay(y, m - 1) }, { label: 'Last 3 months', ...defaultRange(now) }, { label: 'Last 6 months', from: first(y, m - 5), to: today }, { label: 'This financial year', from: `${fy}-04-01`, to: today }, { label: 'Last 12 months', from: first(y, m - 11), to: today }];
}
const slug = (label: string): string => label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const xfmt = (c: Column): 'text' | 'number' | 'inr' => (c.fmt === 'money' ? 'inr' : c.fmt === 'int' || c.fmt === 'num' || c.fmt === 'pct' ? 'number' : 'text');
const xcell = (c: Cell): string | number | null => (c && typeof c === 'object' ? c.text : c);

export function register(r: Router<Employee>, app: App): void {
  r.get('/reports', (ctx) => {
    const v = view(ctx); const menu = ctx.query.get('module') || '';
    const all = reportsFor(app, v.user); const shown = menu ? all.filter((x) => MENU_OF[x.module] === menu) : all;
    // People who lead a team open on the view from above; the plain list is one click away.
    const canFloor = teamsUserSees(app, v.user).length > 0;
    if (canFloor && !menu && ctx.query.get('view') !== 'list') { const brief = buildBrief(app, v.user); if (brief.rows.length) return htmlResponse(reportsFloorPage(v, { brief, reports: all })); }
    return htmlResponse(reportsHubPage(v, { reports: shown, menu, floor: canFloor && !menu, views: listViews(app, v.user.id) }));
  });

  const prepare = (ctx: { query: URLSearchParams }, user: Employee, key: string) => {
    const def = getReport(key); if (!def || !def.allowed(app, user)) return null;
    // A saved view keeps a moving period ("this month") by name, so it is still right next month.
    const named = quickRanges().find((x) => slug(x.label) === ctx.query.get('range'));
    return { def, ...runReport(app, user, def, { from: named?.from || ctx.query.get('from') || undefined, to: named?.to || ctx.query.get('to') || undefined, departmentId: ctx.query.get('department') || undefined, personId: ctx.query.get('person') || undefined }) };
  };

  // What each measure means, in one place.
  r.get('/reports/dictionary', (ctx) => {
    const v = view(ctx); const names = new Map(departments(app).map((d) => [d.id, d.name]));
    return htmlResponse(dictionaryPage(v, { measures: measures(app).map((m) => ({ name: m.name, dept: names.get(m.deptId) || m.deptId, help: m.help, unit: m.unit, kind: m.kind, direction: m.direction })),
      kpis: KPI_DEFS.map((k) => ({ name: k.name, dept: k.ownerDept, help: k.definition, period: k.periodKind, direction: k.direction, manual: k.source === 'manual' })), reports: reportsFor(app, v.user).map((x) => ({ key: x.key, title: x.title, about: x.about, module: x.module })) }));
  });
  // Saved views: a person's own shortcuts.
  r.get('/reports/views/new', (ctx) => htmlResponse(saveViewModal(ctx.query.get('href') || '/reports')));
  r.post('/reports/views', async (ctx) => {
    const b = await ctx.body();
    try { saveView(app, user(ctx).id, str(b, 'name'), str(b, 'href')); return done(ctx, { reload: true, toast: { title: 'View saved', body: 'Find it under Saved views.', kind: 'success' } }); }
    catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; }
  });
  r.post('/reports/views/delete', async (ctx) => { const b = await ctx.body(); deleteView(app, user(ctx).id, str(b, 'name')); return done(ctx, { reload: true }); });

  r.get('/reports/:key', (ctx) => {
    const v = view(ctx); let key = ctx.params.key; const xlsx = key.endsWith('.xlsx'); if (xlsx) key = key.slice(0, -5);
    const def0 = getReport(key); if (!def0) return fail(ctx, 404, 'There is no such report.');
    const out = prepare(ctx, v.user, key); if (!out) return fail(ctx, 403, 'Your role does not include this report.');
    const { def, result, ctx: rc } = out;
    if (xlsx) {
      const rows = result.rows.map((row) => row.map(xcell)); if (result.totals) rows.push(result.totals.map(xcell));
      const sheet: Sheet = { name: def.title.slice(0, 28), columns: result.columns.map((c) => ({ header: c.fmt === 'pct' ? `${c.header} (%)` : c.header, width: c.width || (c.fmt === 'link' || !c.fmt ? 26 : 16), format: xfmt(c) })), rows };
      const about: Sheet = { name: 'About', columns: [{ header: 'Item', width: 22 }, { header: 'Value', width: 70 }], rows: [['Report', def.title], ['What it shows', def.about], ...(def.noRange ? [] : [['From', rc.from], ['To', rc.to]] as [string, string][]), ['Department', rc.departmentId || 'All'], ['Person', rc.personId || 'Everyone'], ['Run by', v.user.full_name], ['Run on', localDateString(new Date())], ...(result.note ? [['Note', result.note] as [string, string]] : [])] };
      return file(buildXlsx([sheet, about], { title: def.title }), `loyalflow-${def.key}-${rc.from}-to-${rc.to}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
    const scope = scopeFor(app.db, v.user);
    const people = def.filters.includes('person') ? listEmployees(app.db, { status: 'active' }).filter((e) => !rc.people || scope.people.has(e.id)).map((e) => ({ id: e.id, full_name: e.full_name })) : [];
    const q = new URLSearchParams(); for (const k of ['from', 'to', 'department', 'person', 'range']) { const x = ctx.query.get(k); if (x) q.set(k, x); }
    const sv = new URLSearchParams(); const match = def.noRange ? undefined : quickRanges().find((x) => slug(x.label) === ctx.query.get('range'));
    if (match) sv.set('range', slug(match.label)); else if (!def.noRange) { sv.set('from', rc.from); sv.set('to', rc.to); }
    if (rc.departmentId) sv.set('department', rc.departmentId); if (rc.personId) sv.set('person', rc.personId);
    return htmlResponse(reportPage(v, { def, result, ctx: rc, siblings: reportsFor(app, v.user).filter((x) => x.module === def.module), departments: def.filters.includes('department') ? listDepartments(app.db).map((d) => ({ id: d.id, name: d.name })) : [], people, saveHref: `/reports/${def.key}${sv.toString() ? `?${sv.toString()}` : ''}`, ranges: quickRanges(), query: q.toString() ? `?${q.toString()}` : '' }));
  });
}
