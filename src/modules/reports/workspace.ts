// The reporting workspace: the company overview and one page per department.
// Everything here is read from measures and reports that already exist (the monthly-target measures in brief/service,
// the weekly KPI tiles, and the report engine). Nothing is invented: where LoyalFlow does not record something, the
// department's `missing` list says so and the page shows it as "Not collected yet", never as a zero.
import { localDateString } from '../../lib/time.ts';
import type { App } from '../../app.ts';
import { canRun as canRunLeads, canWork as canWorkLeads } from '../presales/service.ts';
import { HttpError } from '../../lib/http.ts';
import type { Employee } from '../people/model.ts';
import { buildBrief, departments, isCompanyLevel, fmt, monthName, type Brief, type Row, type Attention, type ChartCard } from '../brief/service.ts';
import { tilesFor, type Tile } from '../kpi/engine.ts';
import { deptKpis } from '../kpi/views.ts';
import { getReport, reportsFor, runReport, type ModuleId, type Cell } from './engine.ts';

export type Status = 'good' | 'warn' | 'crit' | 'none';
const statusOf = (r: Row | undefined): Status => (!r || r.mtd === null || r.tone === 'ink' ? 'none' : r.tone);
const WORST: Status[] = ['crit', 'warn', 'good', 'none'];

interface DeptConfig {
  /** Report groups whose detailed reports belong on this department's page. */
  modules: ModuleId[];
  /** The report whose rows make the breakdown, its heading, and which columns carry the label and the number. */
  breakdown?: { report: string; title: string; label: number; value: number; label2?: number };
  /** Where the work itself is done. */
  actions: [label: string, href: string][];
  /** What LoyalFlow does not record for this department today. */
  missing: string[];
  note?: string;
}
const CONFIG: Record<string, DeptConfig> = {
  SAL: { modules: ['sales'], breakdown: { report: 'sales-by-person', title: 'Won, by salesperson', label: 0, value: 4 },
    actions: [['Open pipeline', '/pipeline'], ['Estimates', '/estimates'], ['Customers', '/customers'], ['Why deals were lost', '/reports/sales-lost-reasons']],
    missing: ['A forecast by expected close date (the close date is optional on a deal)', 'Receivables: collections are typed into the daily review, not calculated from invoices'] },
  PRE: { modules: ['sales'], breakdown: { report: 'presales-callers', title: 'Calls, by caller', label: 0, value: 1 },
    actions: [['Open the lead list', '/presales'], ['Daily activity log', '/reports/presales-daily'], ['Leads by source', '/reports/presales-sources'], ['Share out leads', '/presales/share'], ['Collateral', '/presales/collateral']],
    missing: ['How long each call lasted (calls are made from the caller’s own phone, so only the result is recorded)', 'Whether the customer opened the collateral'] },
  DM: { modules: ['sales'], breakdown: { report: 'sales-sources', title: 'By source of lead', label: 0, value: 1 },
    actions: [['Tasks', '/tasks'], ['Where deals come from', '/reports/sales-sources'], ['Daily review', '/dsr']],
    missing: ['Campaigns as a record with dates and cost', 'Spend by channel', 'Lead quality', 'Website and social media figures'] },
  SUP: { modules: ['support'], breakdown: { report: 'support-by-type', title: 'By type of request', label: 0, label2: 1, value: 2 },
    actions: [['Tickets board', '/desk'], ['Repeat problems', '/reports/support-repeat'], ['Implementation timelines', '/reports/support-implementations'], ['Tickets by customer', '/reports/support-by-customer']], missing: [] },
  DEV: { modules: ['dev'], breakdown: { report: 'dev-projects', title: 'By project (team level)', label: 0, value: 1 },
    actions: [['Dev board', '/dev'], ['Bugs', '/reports/dev-bugs'], ['Release history', '/reports/dev-releases'], ['Daily review', '/dsr']],
    missing: ['Escaped defects (a bug is not marked as found before or after release)', 'Team capacity for a sprint', 'A release-readiness checklist'],
    note: 'This page reports delivery health for the team. It does not rank developers or count their activity.' },
  QA: { modules: ['dev'], breakdown: { report: 'dev-bugs', title: 'Bugs, by project', label: 0, label2: 1, value: 2 },
    actions: [['Dev board', '/dev'], ['Bugs', '/reports/dev-bugs'], ['Daily review', '/dsr']],
    missing: ['Test runs and pass rate', 'Test coverage', 'Whether a bug was found before or after release'] },
  PRD: { modules: ['production'], breakdown: { report: 'prod-stage-time', title: 'Orders: days waiting in the queue', label: 0, label2: 2, value: 4 },
    actions: [['Work orders', '/production'], ['Late orders', '/reports/prod-late'], ['Purchases by supplier', '/reports/fin-purchases']],
    missing: ['Stock of tags, readers and printers', 'Installations at customer sites', 'Hardware service requests as their own record'] },
  HR: { modules: ['attendance', 'hiring', 'appraisals'], breakdown: { report: 'hire-vacancies', title: 'Vacancies: applications received', label: 0, value: 5 },
    actions: [['Hiring', '/hire'], ['Attendance', '/attendance'], ['People', '/people'], ['Waiting time in hiring', '/reports/hire-aging']],
    missing: ['An attrition report (leaving dates are recorded; the report is not built yet)', 'Time taken to finish onboarding'] },
  ACC: { modules: ['finance'], breakdown: { report: 'fin-expenses-category', title: 'Spend by category', label: 0, value: 2 },
    actions: [['Expenses', '/money'], ['Waiting to be paid', '/reports/fin-payables'], ['Ledger', '/reports/fin-ledger'], ['Budget against spend', '/reports/fin-budget']],
    missing: ['Receivables and collections calculated from invoices (they are typed in today)', 'Cash and bank position'] },
  LEAD: { modules: ['approvals', 'sops', 'dsr', 'admin'], breakdown: { report: 'approvals-waiting', title: 'Approvals waiting now', label: 0, label2: 1, value: 5 },
    actions: [['Approvals', '/approvals'], ['Tasks', '/tasks'], ['Checklist compliance', '/reports/sop-compliance'], ['Who changed what', '/reports/admin-audit']], missing: [],
    note: 'Leadership is not one team’s output. This page covers the routines that cut across the company.' }
};
/** The measure a department leads with, where it is not simply its first. */
const LEAD_KEY: Record<string, string> = { HR: 'attendance' };
/** Weekly measures that say the same thing as a monthly-target measure already on the page; shown once, with the monthly target. */
const REPEATS = new Set(['bookings_mtd', 'collections_mtd', 'on_time_dispatch', 'sla_compliance']);
const ORDER = ['SAL', 'PRE', 'DM', 'SUP', 'DEV', 'QA', 'PRD', 'HR', 'ACC', 'LEAD'];

export interface DeptLine {
  id: string; code: string; name: string; head: string | null; status: Status;
  /** The department's lead measure in its own unit, or null when there is nothing to show yet. */
  lead: { name: string; value: string; target: string; pct: number | null; outlook: string; help: string } | null;
  /** One line of context: the other measures, or why there is no data. */
  sub: string; weeks: (number | null)[];
  /** The same measure for the month before, when Compare is on. */
  prev?: { label: string; value: string; pct: number | null } | null;
}
export interface Change { title: string; dept: string; code: string; before: string; after: string; up: boolean; good: boolean }
export interface Overview {
  company: boolean; month: string; day: string; elapsed: number; workdays: number;
  lines: DeptLine[]; counts: Record<Status, number>;
  cards: { name: string; value: string; sub: string; status: Status; weeks: (number | null)[]; source: string; href: string }[];
  changes: Change[]; attention: Attention[]; quiet: number;
  people: Brief['people'];
  /** True when a finished month is being shown instead of the current one. */
  past: boolean; compare: string | null;
}

/** Heads of department see every department's summary, as agreed on 30 Nov 2026; what lies behind a figure still follows each report's own rule. */
const seesAll = (u: Employee): boolean => isCompanyLevel(u) || u.functional_role === 'hod';
const asCompany = (u: Employee): Employee => (isCompanyLevel(u) ? u : { ...u, functional_role: 'executive' as const });

/** A link to a detailed report is only offered to someone that report allows; otherwise the reader is sent to `fallback` (or nowhere). */
function linkGuard(app: App, viewer: Employee): (href: string, fallback?: string) => string {
  const keys = new Set(reportsFor(app, viewer).map((r) => r.key));
  return (href, fallback = '') => { const m = /^\/reports\/([a-z-]+)(?:[?#].*)?$/.exec(href); return !m || m[1] === 'dept' || keys.has(m[1]) ? href : fallback; };
}
export function canOpenDept(app: App, u: Employee, deptId: string): boolean {
  return seesAll(u) || u.department_id === deptId || departments(app).some((d) => d.id === deptId && d.hod_id === u.id);
}
export function canSeeOverview(u: Employee): boolean { return seesAll(u); }

function lineFor(d: { id: string; code: string; name: string; head: string | null }, rows: Row[], leadTile: Tile | null): DeptLine {
  const mine = rows.filter((r) => r.teamId === d.id);
  if (!mine.length) {
    // Leadership has no monthly-target measure; its line is the company-wide checklist figure.
    if (leadTile && leadTile.value !== null) return { id: d.id, code: d.code, name: d.name, head: d.head, status: leadTile.rag === 'neutral' ? 'none' : leadTile.rag, weeks: leadTile.series.map((p) => p.value),
      lead: { name: leadTile.name, value: leadTile.display, target: leadTile.targetDisplay, pct: leadTile.target ? Math.round((leadTile.value / leadTile.target) * 100) : null, outlook: leadTile.delta, help: leadTile.definition || '' }, sub: `${leadTile.name} · target ${leadTile.targetDisplay}` };
    return { id: d.id, code: d.code, name: d.name, head: d.head, status: 'none', lead: null, sub: 'Nothing is measured for this department yet', weeks: [] };
  }
  // Attendance, not the count of roles filled, is HR's lead measure.
  const lead = mine.find((r) => LEAD_KEY[d.code] === r.m.key) || mine[0]; const others = mine.filter((r) => r !== lead);
  const status = WORST.find((s) => mine.some((r) => statusOf(r) === s)) || 'none';
  if (lead.mtd === null) return { id: d.id, code: d.code, name: d.name, head: d.head, status: 'none', lead: null, weeks: [], sub: lead.m.key.startsWith('tasks_done') ? 'Daily review not started, so there is nothing to measure yet' : `${lead.m.name}: no figures this month` };
  return { id: d.id, code: d.code, name: d.name, head: d.head, status, weeks: lead.weeks,
    lead: { name: lead.m.name, value: fmt(lead.m.unit, lead.mtd), target: fmt(lead.m.unit, lead.target.value), pct: lead.pctOfTarget === null ? null : Math.round(lead.pctOfTarget), outlook: lead.outlook, help: lead.m.help },
    sub: [`${lead.m.name} · target ${fmt(lead.m.unit, lead.target.value)}`, ...others.filter((r) => r.mtd !== null).map((r) => `${r.m.name} ${fmt(r.m.unit, r.mtd)} of ${fmt(r.m.unit, r.target.value)}`)].join(' · ') };
}

/** The moment to work a month out from: now for the current month, the last minute (IST) of the month for a finished one. */
export function periodNow(month: string | null | undefined, now = new Date()): { now: Date; past: boolean; month: string } {
  const cur = localDateString(now).slice(0, 7);
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month >= cur) return { now, past: false, month: cur };
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)); const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { now: new Date(`${month}-${String(last).padStart(2, '0')}T23:59:00+05:30`), past: true, month };
}
export function recentMonths(now = new Date(), n = 12): string[] {
  const cur = localDateString(now).slice(0, 7); let y = Number(cur.slice(0, 4)), m = Number(cur.slice(5, 7)); const out: string[] = [];
  for (let i = 0; i < n; i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); m--; if (m < 1) { m = 12; y--; } }
  return out;
}

export function buildOverview(app: App, viewer: Employee, now = new Date(), opts: { compare?: boolean; past?: boolean } = {}): Overview {
  if (!canSeeOverview(viewer)) throw new HttpError(403, 'The company overview is for the leadership team and heads of department.');
  const b = buildBrief(app, asCompany(viewer), now); const depts = departments(app);
  const lead = depts.find((d) => d.code === 'LEAD'); const leadTile = lead ? tilesFor(app, ['sop_compliance'], { type: 'company', id: '*' }, now)[0] : null;
  const lines = [...depts].sort((x, y) => (ORDER.indexOf(x.code) + 99) % 99 - (ORDER.indexOf(y.code) + 99) % 99).map((d) => lineFor(d, b.rows, d.code === 'LEAD' ? leadTile : null));
  const counts: Record<Status, number> = { good: 0, warn: 0, crit: 0, none: 0 }; for (const l of lines) counts[l.status]++;
  const row = (key: string): Row | undefined => b.rows.find((r) => r.m.key === key);
  const card = (r: Row | undefined, href: string): Overview['cards'][number] | null => (r && r.mtd !== null ? { name: r.m.name, value: fmt(r.m.unit, r.mtd), sub: r.outlook ? `${r.outlook} · target ${fmt(r.m.unit, r.target.value)}` : `Target ${fmt(r.m.unit, r.target.value)}`, status: statusOf(r), weeks: r.weeks, source: r.m.help, href } : null);
  const cards = [card(row('sales_won'), '/reports/dept/SAL'), card(row('tickets_in_time'), '/reports/dept/SUP'), card(row('on_time_dispatch'), '/reports/dept/PRD')].filter((c): c is NonNullable<typeof c> => !!c);
  if (b.people) cards.push({ name: 'People at work today', value: `${b.people.atWork} of ${b.people.heads}`, sub: `${b.people.late} late · ${b.people.notIn} not in · ${b.people.onLeave} on leave`, status: 'none', weeks: [], source: 'Attendance, today', href: '/reports/dept/HR' });
  // What moved: this week against last week, for every measure that has both. Largest relative move first.
  const changes = b.rows.filter((r) => r.week !== null && r.lastWeek !== null && r.week !== r.lastWeek).map((r) => {
    const up = r.week! > r.lastWeek!; const rel = Math.abs(r.week! - r.lastWeek!) / Math.max(Math.abs(r.lastWeek!), 1e-9);
    return { rel, c: { title: `${r.m.name} ${up ? 'rose' : 'fell'}`, dept: r.team, code: r.teamCode, before: fmt(r.m.unit, r.lastWeek), after: fmt(r.m.unit, r.week), up, good: up === (r.m.direction === 'up') } };
  }).sort((x, y) => y.rel - x.rel).slice(0, 5).map((x) => x.c);
  const guard = linkGuard(app, viewer); const codeOf = new Map(depts.map((d) => [d.name, d.code]));
  const attention = b.attention.map((a) => ({ ...a, href: guard(a.href, codeOf.has(a.team) ? `/reports/dept/${codeOf.get(a.team)}` : '/') }));
  let compare: string | null = null;
  if (opts.compare) {
    const before = periodNow(recentMonths(now, 2)[1], new Date()); compare = before.month;
    const pb = buildBrief(app, asCompany(viewer), before.now); const pl = lead ? tilesFor(app, ['sop_compliance'], { type: 'company', id: '*' }, before.now)[0] : null;
    for (const l of lines) { const d = depts.find((x) => x.id === l.id)!; const p = lineFor(d, pb.rows, d.code === 'LEAD' ? pl : null); l.prev = p.lead ? { label: compare, value: p.lead.value, pct: p.lead.pct } : null; }
  }
  // A finished month has no "today": the people card and the live alerts belong to the current month only.
  if (opts.past) return { company: isCompanyLevel(viewer), month: b.month, day: b.day, elapsed: b.elapsed, workdays: b.workdays, lines, counts, cards: cards.filter((c) => c.name !== 'People at work today'), changes: [], attention: [], quiet: 0, people: null, past: true, compare };
  return { company: isCompanyLevel(viewer), month: b.month, day: b.day, elapsed: b.elapsed, workdays: b.workdays, lines, counts, cards, changes, attention, quiet: b.quiet, people: b.people, past: false, compare };
}

export interface BreakRow { label: string; value: string; n: number; href?: string }
export interface DeptReport {
  code: string; name: string; head: string | null; month: string; status: Status;
  /** Whether the viewer may go below team totals (records, people). */
  detail: boolean;
  primary: DeptLine['lead']; primaryWeeks: (number | null)[]; rows: { name: string; value: string; target: string; status: Status; outlook: string; help: string; report: string; weeks: (number | null)[] }[];
  tiles: Tile[]; charts: ChartCard[];
  breakdown: { title: string; rows: BreakRow[]; href: string; period: string } | null;
  attention: Attention[]; actions: [string, string][]; reports: { key: string; title: string }[]; missing: string[]; note: string; reason: string;
}
const text = (c: Cell): string => (c === null || c === undefined ? '' : typeof c === 'object' ? String((c as { text?: unknown }).text ?? '') : String(c));
const linkOf = (c: Cell): string | undefined => (c !== null && typeof c === 'object' ? String((c as { href?: unknown }).href ?? '') || undefined : undefined);

export function buildDept(app: App, viewer: Employee, code: string, now = new Date()): DeptReport {
  const d = departments(app).find((x) => x.code === code.toUpperCase());
  if (!d) throw new HttpError(404, 'There is no department with that code.');
  if (!canOpenDept(app, viewer, d.id)) throw new HttpError(403, `${d.name}'s report is for its own team, heads of department and the leadership team.`);
  const cfg = CONFIG[d.code] || { modules: [], actions: [], missing: [] };
  const b = buildBrief(app, asCompany(viewer), now);
  const leadTile = d.code === 'LEAD' ? tilesFor(app, ['sop_compliance'], { type: 'company', id: '*' }, now)[0] : null;
  const line = lineFor(d, b.rows, leadTile);
  const mine = b.rows.filter((r) => r.teamId === d.id);
  // Team leads and above see what lies behind the totals; everyone else sees the team's totals only.
  const detail = isCompanyLevel(viewer) || viewer.functional_role === 'hod' || (viewer.functional_role === 'team_lead' && viewer.department_id === d.id) || d.hod_id === viewer.id;
  const scope = d.code === 'LEAD' ? { type: 'company' as const, id: '*' } : { type: 'department' as const, id: d.id };
  // Supporting measures: this department's own weekly measures, leaving out any with nothing recorded.
  const tiles = tilesFor(app, deptKpis(d.code).filter((k) => !(d.code === 'LEAD' && k === 'sop_compliance') && !REPEATS.has(k) && !(d.code !== 'LEAD' && k === 'sop_compliance')), scope, now).filter((t) => t.value !== null).slice(0, 3);
  const allowed = reportsFor(app, viewer); const guard = linkGuard(app, viewer);
  let breakdown: DeptReport['breakdown'] = null;
  const def = cfg.breakdown ? getReport(cfg.breakdown.report) : undefined;
  if (cfg.breakdown && def && detail && allowed.some((r) => r.key === def.key)) {
    const from = `${b.month}-01`; const { result } = runReport(app, viewer, def, { from, to: b.day });
    const bd = cfg.breakdown; const col = result.columns[bd.value]; const unit = (col?.header || '').toLowerCase();
    const show = (c: Cell): string => { const n = typeof c === 'number' ? c : Number(text(c)); if (!Number.isFinite(n)) return text(c); return col?.fmt === 'money' ? fmt('inr', n) : col?.fmt === 'pct' ? `${Math.round(n * 10) / 10}%` : `${Math.round(n * 10) / 10}`; };
    const rows = result.rows.map((r): BreakRow => { const n = typeof r[bd.value] === 'number' ? (r[bd.value] as number) : Number(text(r[bd.value])) || 0; const second = bd.label2 !== undefined ? text(r[bd.label2]) : '';
      return { label: text(r[bd.label]) + (second ? ` · ${second}` : ''), value: `${show(r[bd.value])}${col?.fmt === 'money' ? '' : ` ${unit}`}`, n, href: linkOf(r[bd.label]) }; })
      .filter((r) => r.label).sort((x, y) => y.n - x.n).slice(0, 6);
    if (rows.length) breakdown = { title: bd.title, rows, href: `/reports/${def.key}?from=${from}&to=${b.day}`, period: `${monthName(b.month, true)} to date` };
  }
  return {
    code: d.code, name: d.name, head: d.head, month: b.month, status: line.status, detail,
    primary: line.lead, primaryWeeks: line.weeks, reason: line.lead ? '' : line.sub,
    rows: mine.filter((r) => r.m.key !== (LEAD_KEY[d.code] || mine[0]?.m.key) && r.mtd !== null).map((r) => ({ name: r.m.name, value: fmt(r.m.unit, r.mtd), target: fmt(r.m.unit, r.target.value), status: statusOf(r), outlook: r.outlook, help: r.m.help, report: guard(r.m.report), weeks: r.weeks })),
    tiles, charts: b.charts.filter((c) => c.teamCode === d.code || (d.code === 'HR' && c.teamCode === 'HIRE')).filter((c) => c.type === 'hbars' || c.labels.length > 1).map((c) => ({ ...c, report: guard(c.report) })),   // one point is not a trend
    breakdown, attention: b.attention.filter((a) => a.team === d.name || (d.code === 'HR' && /hiring|people/i.test(a.team))).map((a) => ({ ...a, href: guard(a.href) })),
    // A link to a detailed report is offered only to someone that report allows.
    actions: cfg.actions.filter(([, href]) => (!href.startsWith('/reports/') || allowed.some((r) => `/reports/${r.key}` === href)) && (!href.startsWith('/presales') || (href === '/presales/share' ? canRunLeads(app, viewer) : canWorkLeads(app, viewer)))), reports: allowed.filter((r) => cfg.modules.includes(r.module)).map((r) => ({ key: r.key, title: r.title })),
    missing: cfg.missing, note: cfg.note || ''
  };
}
