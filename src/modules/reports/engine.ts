// Reports for every module. Each report is a definition: who may run it, which filters it takes, and a function
// that turns a date range into columns, rows, an optional totals row and an optional chart.
// One screen (/reports) and one Excel export serve them all.
import { seesTeam as seesCalls } from '../telephony/service.ts';
import type { Params } from '../../db/index.ts';
import type { App } from '../../app.ts';
import type { Employee } from '../people/model.ts';
import { can, scopeFor } from '../../lib/scope.ts';
import { atLeast } from '../../lib/roles.ts';
import { rules as attendanceRules, doorDay } from '../hr/attendance-rules.ts';
import { monthSheet } from '../hr/attendance.ts';
import { policy as leavePolicy, balances as leaveBalances, typeLabel as leaveTypeLabel } from '../hr/leave.ts';
import { budgets } from '../ops/service.ts';
import { STAGES as DEAL_STAGES, STAGE_LABEL as DEAL_LABEL, WIN_CHANCE } from '../sales/service.ts';
import { STAGES as HIRE_STAGES, STAGE_LABEL as HIRE_LABEL } from '../hr/recruiting.ts';
import { RATINGS } from '../hr/appraisal.ts';
import * as lists from '../../lib/lists.ts';
import { dailyLog } from '../presales/daily.ts';
import { periodBoard } from '../brief/people-targets.ts';
import { localDateString, addDays, fiscalYear } from '../../lib/time.ts';
import { listOrders, listPayments, seesAllOrders, canSeeOrders, ORDER_STAGES, STAGE_NAME } from '../orders/service.ts';
import { shipping } from '../orders/dispatch.ts';
import { listAssets, canManage as canManageAssets, heldByLeavers, CONDITIONS } from '../assets/service.ts';
import { owedToVendors } from '../orders/supply.ts';
import { pettySpends, pettyHolders, holderBalance } from '../money/service.ts';

export type Fmt = 'text' | 'int' | 'money' | 'pct' | 'num' | 'date' | 'link';
export interface Column { header: string; fmt?: Fmt; width?: number }
export type Cell = string | number | null | { text: string; href: string };
export interface Chart { title: string; unit?: string; labels: string[]; values: number[] }
/** One person against a monthly target, drawn as a card: a ring, a bar with the target marked, and a daily trend. */
export interface PersonProgress { id: string; name: string; value: number; target: number | null; today: number; week: number; trend: number[] }
export interface ReportResult { columns: Column[]; rows: Cell[][]; totals?: Cell[]; chart?: Chart; note?: string; people?: PersonProgress[]; peopleTitle?: string }
export interface RunCtx { from: string; to: string; departmentId: string; personId: string; /** People whose records the viewer may see; null means everyone. */ people: Set<string> | null; viewer: Employee }
export type ModuleId = 'sales' | 'support' | 'dev' | 'production' | 'finance' | 'attendance' | 'hiring' | 'appraisals' | 'sops' | 'approvals' | 'dsr' | 'assets' | 'admin';
export interface ReportDef {
  key: string; module: ModuleId; title: string; about: string;
  /** Which filters mean something for this report. The date range always applies unless `noRange`. */
  filters: ('department' | 'person')[]; noRange?: boolean;
  allowed: (app: App, user: Employee) => boolean;
  run: (app: App, c: RunCtx) => ReportResult;
}
export const MODULE_NAME: Record<ModuleId, string> = { sales: 'Sales', support: 'Support', dev: 'Development', production: 'Production', finance: 'Finance', attendance: 'Attendance and leave', hiring: 'Hiring', appraisals: 'Appraisals', sops: 'SOPs', approvals: 'Approvals', dsr: 'Daily review', assets: 'Assets and office', admin: 'Administration' };
/** Which menu module each group of reports sits under. */
export const MENU_OF: Record<ModuleId, string> = { sales: 'sales', support: 'support', dev: 'dev', production: 'production', finance: 'company', attendance: 'people', hiring: 'people', appraisals: 'people', sops: 'company', approvals: 'company', dsr: 'company', assets: 'company', admin: 'admin' };

import { ledger, advanceState, isAccounts, ENTRY_LABEL } from '../money/service.ts';
// ---------- helpers ----------
const TZ = "'+330 minutes'";
const ld = (col: string): string => `date(${col}, ${TZ})`;          // a stored UTC time as a local date
const ym = (col: string): string => `strftime('%Y-%m', ${col}, ${TZ})`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (m: string): string => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const pct = (a: number, b: number): number | null => (b ? Math.round((a / b) * 1000) / 10 : null);
const r1 = (n: number | null | undefined): number | null => (n == null ? null : Math.round(n * 10) / 10);
const sum = (rows: Cell[][], i: number): number => rows.reduce((n, r) => n + (typeof r[i] === 'number' ? (r[i] as number) : 0), 0);
function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []; let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)); const ey = Number(to.slice(0, 4)), em = Number(to.slice(5, 7));
  while ((y < ey || (y === ey && m <= em)) && out.length < 36) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
/** Adds "column IN (…)" for the people the viewer may see, the department and the person filter. `col` is an employee id column. */
function who(c: RunCtx, col: string, params: Params, opts: { deptVia?: string } = {}): string {
  const parts: string[] = [];
  if (c.people) { if (!c.people.size) return ' AND 1 = 0'; parts.push(`${col} IN (${[...c.people].map(() => '?').join(',')})`); params.push(...c.people); }
  if (c.personId) { parts.push(`${col} = ?`); params.push(c.personId); }
  if (c.departmentId) { parts.push(`${opts.deptVia || `(SELECT department_id FROM employees WHERE id = ${col})`} = ?`); params.push(c.departmentId); }
  return parts.length ? ' AND ' + parts.join(' AND ') : '';
}
const between = (col: string, c: RunCtx, params: Params): string => { params.push(c.from, c.to); return `${col} BETWEEN ? AND ?`; };
const link = (text: string | null | undefined, href: string): Cell => (text ? { text, href } : null);
const sales = (app: App, u: Employee): boolean => atLeast(app.db, u, 'sales', 'view');
const desk = (app: App, u: Employee): boolean => atLeast(app.db, u, 'desk', 'view');
const callsLead = (app: App, u: Employee): boolean => seesCalls(app, u);
const dev = (app: App, u: Employee): boolean => atLeast(app.db, u, 'dev', 'view');
const prod = (app: App, u: Employee): boolean => atLeast(app.db, u, 'production', 'view');
const ordersAll = (app: App, u: Employee): boolean => seesAllOrders(app, u);
const ordersAny = (app: App, u: Employee): boolean => canSeeOrders(app, u);
const daysSince = (iso: string | null | undefined): number | null => (iso ? Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000)) : null);
const payWord = (s: { pay_verified_at: string | null; override_at: string | null; pay_confirmed_at: string | null }): string => (s.pay_verified_at ? 'Verified by Accounts' : s.override_at ? 'Dispatch allowed before payment' : s.pay_confirmed_at ? 'Waiting for Accounts' : 'Not confirmed by Sales');
const assetsHr = (app: App, u: Employee): boolean => canManageAssets(app, u);
const officeMoney = (app: App, u: Employee): boolean => canManageAssets(app, u) || isAccounts(app, u);
const managerOrAbove = (app: App, u: Employee): boolean => can(app.db, u, 'reports.company');
const attendanceAllowed = (app: App, u: Employee): boolean => can(app.db, u, 'attendance.manage') || scopeFor(app.db, u).level !== 'self';
/** Pay figures are for the people who run payroll, and the executives. */
const payAllowed = (app: App, u: Employee): boolean => can(app.db, u, 'payroll.run');
const netValue = 'd.value * (1 - COALESCE(d.discount_pct, 0) / 100.0)';

// ---------- the reports ----------
export const REPORTS: ReportDef[] = [
  // ===== Sales =====
  { key: 'sales-won-lost', module: 'sales', title: 'Won and lost by month', about: 'Deals closed each month, their value after discount, and the win rate.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = []; const w = who(c, 'd.owner_id', p);
      const rows = monthsBetween(c.from, c.to).map((m): Cell[] => {
        const won = app.db.get<{ n: number; v: number }>(`SELECT COUNT(*) AS n, COALESCE(SUM(${netValue}), 0) AS v FROM deals d WHERE d.stage = 'won' AND ${ym('d.won_at')} = ? AND ${ld('d.won_at')} BETWEEN ? AND ?${w}`, [m, c.from, c.to, ...p])!;
        const lost = app.db.get<{ n: number; v: number }>(`SELECT COUNT(*) AS n, COALESCE(SUM(${netValue}), 0) AS v FROM deals d WHERE d.stage = 'lost' AND ${ym('d.lost_at')} = ? AND ${ld('d.lost_at')} BETWEEN ? AND ?${w}`, [m, c.from, c.to, ...p])!;
        return [monthLabel(m), won.n, Math.round(won.v), lost.n, Math.round(lost.v), pct(won.n, won.n + lost.n)];
      });
      const tw = sum(rows, 1), tl = sum(rows, 3);
      return { columns: [{ header: 'Month' }, { header: 'Won', fmt: 'int' }, { header: 'Won value', fmt: 'money' }, { header: 'Lost', fmt: 'int' }, { header: 'Lost value', fmt: 'money' }, { header: 'Win rate', fmt: 'pct' }], rows,
        totals: ['Total', tw, sum(rows, 2), tl, sum(rows, 4), pct(tw, tw + tl)], chart: { title: 'Won value by month', unit: '₹', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[2]) || 0) } };
    } },
  { key: 'sales-by-person', module: 'sales', title: 'Sales by person', about: 'For each sales person: open deals now, what they won and lost in the period, and how active they were.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = []; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const rows = app.db.all<{ id: string; name: string; open_n: number; open_v: number; won_n: number; won_v: number; lost_n: number; acts: number }>(`SELECT e.id, e.full_name AS name,
        (SELECT COUNT(*) FROM deals d WHERE d.owner_id = e.id AND d.stage NOT IN ('won','lost')) AS open_n,
        (SELECT COALESCE(SUM(${netValue}), 0) FROM deals d WHERE d.owner_id = e.id AND d.stage NOT IN ('won','lost')) AS open_v,
        (SELECT COUNT(*) FROM deals d WHERE d.owner_id = e.id AND d.stage = 'won' AND ${ld('d.won_at')} BETWEEN ?1 AND ?2) AS won_n,
        (SELECT COALESCE(SUM(${netValue}), 0) FROM deals d WHERE d.owner_id = e.id AND d.stage = 'won' AND ${ld('d.won_at')} BETWEEN ?1 AND ?2) AS won_v,
        (SELECT COUNT(*) FROM deals d WHERE d.owner_id = e.id AND d.stage = 'lost' AND ${ld('d.lost_at')} BETWEEN ?1 AND ?2) AS lost_n,
        (SELECT COUNT(*) FROM activities a WHERE a.actor_id = e.id AND a.kind IN ('call','visit','demo','email') AND ${ld('a.at')} BETWEEN ?1 AND ?2) AS acts
        FROM employees e WHERE e.id IN (SELECT owner_id FROM deals)${w} ORDER BY won_v DESC, open_v DESC`, [c.from, c.to, ...p])
        .map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.open_n, Math.round(r.open_v), r.won_n, Math.round(r.won_v), r.lost_n, pct(r.won_n, r.won_n + r.lost_n), r.acts]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Open deals', fmt: 'int' }, { header: 'Open value', fmt: 'money' }, { header: 'Won', fmt: 'int' }, { header: 'Won value', fmt: 'money' }, { header: 'Lost', fmt: 'int' }, { header: 'Win rate', fmt: 'pct' }, { header: 'Calls, visits, demos', fmt: 'int' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), pct(sum(rows, 3), sum(rows, 3) + sum(rows, 5)), sum(rows, 7)],
        chart: { title: 'Won value by person', unit: '₹', labels: rows.map((r) => (r[0] as { text: string }).text), values: rows.map((r) => Number(r[4]) || 0) } };
    } },
  { key: 'sales-lost-reasons', module: 'sales', title: 'Why deals were lost', about: 'Lost deals in the period, grouped by the reason given.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'd.owner_id', p);
      const rows = app.db.all<{ r: string; n: number; v: number }>(`SELECT COALESCE(NULLIF(d.lost_reason, ''), 'No reason given') AS r, COUNT(*) AS n, COALESCE(SUM(d.value), 0) AS v FROM deals d WHERE d.stage = 'lost' AND ${ld('d.lost_at')} BETWEEN ? AND ?${w} GROUP BY 1 ORDER BY n DESC`, p).map((r): Cell[] => [r.r, r.n, Math.round(r.v)]);
      const t = sum(rows, 1);
      return { columns: [{ header: 'Reason' }, { header: 'Deals', fmt: 'int' }, { header: 'List value', fmt: 'money' }, { header: 'Share', fmt: 'pct' }], rows: rows.map((r) => [...r, pct(Number(r[1]), t)]), totals: ['Total', t, sum(rows, 2), t ? 100 : null],
        chart: { title: 'Lost deals by reason', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'sales-funnel', module: 'sales', title: 'Stage by stage', about: 'Of the deals created in the period, how many got at least as far as each stage. For a lost deal the stage it reached is worked out from what it had (need recorded, estimate, purchase order), so read this as a guide.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'd.owner_id', p);
      const deals = app.db.all<{ stage: string; quote_attached: number; qualified_need: string | null; po_received: number }>(`SELECT d.stage, d.quote_attached, d.qualified_need, d.po_received FROM deals d WHERE ${ld('d.created_at')} BETWEEN ? AND ?${w}`, p);
      const reached = (d: { stage: string; quote_attached: number; qualified_need: string | null; po_received: number }): number => {
        if (d.stage !== 'lost') return DEAL_STAGES.indexOf(d.stage as typeof DEAL_STAGES[number]);
        return d.po_received ? DEAL_STAGES.indexOf('negotiation') : d.quote_attached ? DEAL_STAGES.indexOf('proposal') : d.qualified_need ? DEAL_STAGES.indexOf('qualified') : 0;
      };
      let prev = deals.length;
      const rows = DEAL_STAGES.map((s, i): Cell[] => { const n = deals.filter((d) => reached(d) >= i).length; const row: Cell[] = [DEAL_LABEL[s], n, pct(n, deals.length), i === 0 ? null : pct(n, prev)]; prev = n; return row; });
      return { columns: [{ header: 'Stage' }, { header: 'Deals that got here', fmt: 'int' }, { header: 'Of all created', fmt: 'pct' }, { header: 'Of the stage before', fmt: 'pct' }], rows, note: `${deals.length} deals were created in the period.`,
        chart: { title: 'Deals reaching each stage', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'sales-estimates', module: 'sales', title: 'Estimates sent and accepted', about: 'Estimates finalised in the period for each person: how many were sent, accepted, declined or ran out of time.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = [localDateString(new Date()), c.from, c.to]; const w = who(c, 'd.owner_id', p);
      const rows = app.db.all<{ id: string; name: string; n: number; sent: number; acc: number; dec: number; exp: number; v: number }>(`SELECT o.id, o.full_name AS name, COUNT(*) AS n,
        SUM(CASE WHEN e.status IN ('sent','accepted','declined') THEN 1 ELSE 0 END) AS sent, SUM(CASE WHEN e.status = 'accepted' THEN 1 ELSE 0 END) AS acc, SUM(CASE WHEN e.status = 'declined' THEN 1 ELSE 0 END) AS dec,
        SUM(CASE WHEN e.status = 'sent' AND e.valid_until < ? THEN 1 ELSE 0 END) AS exp, COALESCE(SUM(CASE WHEN e.status = 'accepted' THEN e.taxable ELSE 0 END), 0) AS v
        FROM estimates e JOIN deals d ON d.id = e.deal_id JOIN employees o ON o.id = d.owner_id WHERE e.status NOT IN ('draft','superseded') AND e.estimate_date BETWEEN ? AND ?${w} GROUP BY o.id ORDER BY v DESC, n DESC`, p)
        .map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.n, r.sent, r.acc, r.dec, r.exp, pct(r.acc, r.acc + r.dec), Math.round(r.v)]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Finalised', fmt: 'int' }, { header: 'Sent', fmt: 'int' }, { header: 'Accepted', fmt: 'int' }, { header: 'Declined', fmt: 'int' }, { header: 'Expired', fmt: 'int' }, { header: 'Accepted of answered', fmt: 'pct' }, { header: 'Accepted value before GST', fmt: 'money' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), pct(sum(rows, 3), sum(rows, 3) + sum(rows, 4)), sum(rows, 7)] };
    } },
  { key: 'sales-products', module: 'sales', title: 'Sales by product', about: 'What was quoted and what customers accepted, product by product, on estimates dated in the period.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'd.owner_id', p);
      const rows = app.db.all<{ name: string; unit: string; q: number; qv: number; a: number; av: number }>(`SELECT i.name, i.unit, SUM(i.qty) AS q, SUM(i.taxable) AS qv, SUM(CASE WHEN e.status = 'accepted' THEN i.qty ELSE 0 END) AS a, SUM(CASE WHEN e.status = 'accepted' THEN i.taxable ELSE 0 END) AS av
        FROM estimate_items i JOIN estimates e ON e.id = i.estimate_id JOIN deals d ON d.id = e.deal_id WHERE e.status IN ('final','sent','accepted','declined') AND e.estimate_date BETWEEN ? AND ?${w} GROUP BY i.name, i.unit ORDER BY av DESC, qv DESC`, p)
        .map((r): Cell[] => [r.name, r.unit, r1(r.q), Math.round(r.qv), r1(r.a), Math.round(r.av)]);
      return { columns: [{ header: 'Product' }, { header: 'Unit' }, { header: 'Quantity quoted', fmt: 'num' }, { header: 'Quoted value', fmt: 'money' }, { header: 'Quantity accepted', fmt: 'num' }, { header: 'Accepted value', fmt: 'money' }], rows, totals: ['Total', null, null, sum(rows, 3), null, sum(rows, 5)],
        chart: { title: 'Accepted value by product', unit: '₹', labels: rows.slice(0, 12).map((r) => String(r[0])), values: rows.slice(0, 12).map((r) => Number(r[5])) } };
    } },
  { key: 'presales-callers', module: 'sales', title: 'Pre-sales: calls and results by caller', about: 'What each caller did on leads in the period: calls made, people reached, collateral sent, demos given and leads passed to field sales.', filters: ['person'], allowed: sales,
    run(app, c) {
      const params: Params = [c.from, c.to];
      const ev = app.db.all<{ who: string; name: string; kind: string; outcome: string; n: number }>(`SELECT v.actor_id AS who, e.full_name AS name, v.kind, v.outcome, COUNT(*) AS n FROM lead_events v JOIN employees e ON e.id = v.actor_id WHERE ${ld('v.at')} BETWEEN ? AND ?${who(c, 'v.actor_id', params)} GROUP BY 1, 3, 4`, params);
      const ids = [...new Set(ev.map((x) => x.who))]; const n = (id: string, f: (x: { kind: string; outcome: string }) => boolean): number => ev.filter((x) => x.who === id && f(x)).reduce((a, x) => a + x.n, 0);
      const rows = ids.map((id): Cell[] => { const calls = n(id, (x) => x.kind === 'call'); const reached = n(id, (x) => x.kind === 'call' && ['interested', 'call_back', 'not_interested'].includes(x.outcome)); const interested = n(id, (x) => x.kind === 'call' && x.outcome === 'interested');
        return [ev.find((x) => x.who === id)!.name, calls, reached, pct(reached, calls), interested, n(id, (x) => x.kind === 'whatsapp'), n(id, (x) => x.kind === 'demo' && x.outcome === 'given'), n(id, (x) => x.kind === 'handover')]; }).sort((a, b) => Number(b[1]) - Number(a[1]));
      return { columns: [{ header: 'Caller' }, { header: 'Calls made', fmt: 'int' }, { header: 'Spoke to the person', fmt: 'int' }, { header: 'Reached', fmt: 'pct' }, { header: 'Said interested', fmt: 'int' }, { header: 'Collateral sent', fmt: 'int' }, { header: 'Demos given', fmt: 'int' }, { header: 'Passed to field sales', fmt: 'int' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), pct(sum(rows, 2), sum(rows, 1)), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7)], chart: { title: 'Calls made', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) },
        note: '“Spoke to the person” counts calls marked Interested, Asked to call back or Not interested. No answer, busy and wrong number are calls made but not reached.' };
    } },
  { key: 'presales-daily', module: 'sales', title: 'Pre-sales: daily activity log', about: 'One line per person per day: calls made, potential clients, details shared, appointments booked and deals closed. The same sheet the team kept in Excel, now worked out from what is recorded on leads.', filters: ['person'], allowed: sales,
    run(app, c) {
      const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const list = dailyLog(app, c.from, c.to, c.personId).filter((r) => !c.people || (r.employeeId && c.people.has(r.employeeId)) || (!r.employeeId && c.viewer.functional_role !== 'ic'));
      const rows = list.map((r): Cell[] => [r.day, DOW[new Date(`${r.day}T06:00:00Z`).getUTCDay()], r.member, r.calls, r.potential, r.shared, r.appointments, r.closed, r.status, r.notes, r.source === 'excel' ? 'Old Excel log' : 'LoyalFlow']);
      const worked = list.filter((r) => r.calls !== null); const excel = list.filter((r) => r.source === 'excel').length; const byDay = [...new Set(list.map((r) => r.day))];
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Day' }, { header: 'Pre-sales member' }, { header: 'Calls made', fmt: 'int' }, { header: 'Potential clients', fmt: 'int' }, { header: 'Details shared', fmt: 'int' }, { header: 'Appointments booked', fmt: 'int' }, { header: 'Deals closed', fmt: 'int' }, { header: 'Status' }, { header: 'Notes' }, { header: 'From' }], rows,
        totals: [`${worked.length} days worked`, null, null, sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), null, null, null],
        chart: byDay.length > 1 ? { title: 'Calls made per day, whole team', labels: byDay.map((d) => d.slice(5)), values: byDay.map((d) => list.filter((r) => r.day === d).reduce((n, r) => n + (r.calls || 0), 0)) } : undefined,
        note: `Potential clients are calls and visits marked Interested. Details shared are collateral sent on WhatsApp. Appointments booked are demos planned. Deals closed are won deals that began as that person’s lead. An empty figure means it was not recorded or the person was away; it is not a zero.${excel ? ` ${excel} line${excel === 1 ? ' comes' : 's come'} from the old Excel log.` : ''}` };
    } },
  { key: 'presales-sources', module: 'sales', title: 'Pre-sales: leads by source', about: 'Leads added in the period by where they came from, and how far they have gone: reached, interested, passed to field sales, won.', filters: [], allowed: sales,
    run(app, c) {
      const list = app.db.all<{ src: string; stage: string; calls: number; coll: string | null; demo: string | null; won: number }>(`SELECT COALESCE(NULLIF(l.source, ''), 'Not filled in') AS src, l.stage, l.calls, l.collateral_sent_at AS coll, l.demo_done_at AS demo, CASE WHEN d.stage = 'won' THEN 1 ELSE 0 END AS won FROM leads l LEFT JOIN deals d ON d.id = l.deal_id WHERE ${ld('l.created_at')} BETWEEN ? AND ?`, [c.from, c.to]);
      const rows = [...new Set(list.map((x) => x.src))].map((s): Cell[] => { const l = list.filter((x) => x.src === s); const handed = l.filter((x) => x.stage === 'handed').length;
        return [s, l.length, l.filter((x) => x.calls > 0).length, l.filter((x) => ['interested', 'collateral', 'demo', 'demo_done', 'handed'].includes(x.stage)).length, l.filter((x) => x.coll).length, l.filter((x) => x.demo).length, handed, pct(handed, l.length), l.filter((x) => x.won).length, l.filter((x) => x.stage === 'closed').length]; }).sort((a, b) => Number(b[1]) - Number(a[1]));
      return { columns: [{ header: 'Source' }, { header: 'Leads added', fmt: 'int' }, { header: 'Called', fmt: 'int' }, { header: 'Interested', fmt: 'int' }, { header: 'Collateral sent', fmt: 'int' }, { header: 'Demo given', fmt: 'int' }, { header: 'Passed to field sales', fmt: 'int' }, { header: 'Passed, of added', fmt: 'pct' }, { header: 'Won', fmt: 'int' }, { header: 'Closed', fmt: 'int' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), pct(sum(rows, 6), sum(rows, 1)), sum(rows, 8), sum(rows, 9)], chart: { title: 'Leads added, by source', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'sales-forecast', module: 'sales', title: 'Sales forecast', about: 'Open deals by the month they are expected to close, at full value and weighted by how far along each deal is.', filters: ['department', 'person'], noRange: true, allowed: sales,
    run(app, c) {
      const params: Params = []; const today = localDateString(new Date());
      const deals = app.db.all<{ m: string | null; stage: string; v: number; late: number }>(`SELECT substr(d.expected_close, 1, 7) AS m, d.stage, ${netValue} AS v, CASE WHEN d.expected_close < '${today}' THEN 1 ELSE 0 END AS late FROM deals d WHERE d.stage NOT IN ('won','lost')${who(c, 'd.owner_id', params)}`, params);
      const keys = [...new Set(deals.map((d) => d.m || ''))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));
      const rows = keys.map((k): Cell[] => { const l = deals.filter((d) => (d.m || '') === k);
        return [k ? monthLabel(k) : 'No close date set', l.length, Math.round(l.reduce((n, d) => n + d.v, 0)), k ? Math.round(l.reduce((n, d) => n + d.v * ((WIN_CHANCE as Record<string, number>)[d.stage] ?? 0) / 100, 0)) : null, k ? l.filter((d) => d.late).length : null]; });
      const dated = rows.filter((r) => r[0] !== 'No close date set'); const undated = deals.filter((d) => !d.m).length;
      return { columns: [{ header: 'Expected to close in' }, { header: 'Open deals', fmt: 'int' }, { header: 'Value', fmt: 'money' }, { header: 'Weighted by stage', fmt: 'money' }, { header: 'Already past the date', fmt: 'int' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(dated, 3), sum(dated, 4)], chart: dated.length ? { title: 'Weighted forecast by month', labels: dated.map((r) => String(r[0])), values: dated.map((r) => Number(r[3])) } : undefined,
        note: `Weighted value multiplies each deal by the chance for its stage (set in Lists and options). ${undated ? `${undated} open deal${undated === 1 ? ' has' : 's have'} no expected close date, so ${undated === 1 ? 'it is' : 'they are'} left out of the weighted forecast: open the deal and set the date.` : 'Every open deal has an expected close date.'}` };
    } },
  { key: 'sales-target-collected', module: 'sales', title: 'Target against collected, by person', about: 'Each salesperson\'s monthly collection target against what they collected this month, with today, this week and the last three months beside it.', filters: ['person'], noRange: true, allowed: sales,
    run(app, c) {
      const board = periodBoard(app, 'collections').filter((r) => (!c.people || c.people.has(r.id)) && (!c.personId || r.id === c.personId));
      const pc = (got: number, target: number | null): number | null => (target ? Math.round((got / target) * 1000) / 10 : null);
      const rows = board.map((r): Cell[] => [{ text: r.name, href: `/people/${r.id}` }, Math.round(r.today), Math.round(r.week), r.target, Math.round(r.month), pc(r.month, r.target), r.target == null ? null : Math.max(0, Math.round(r.target - r.month)), Math.round(r.quarter)]);
      const tgt = board.some((r) => r.target != null) ? board.reduce((n, r) => n + (r.target || 0), 0) : null; const got = board.filter((r) => r.target != null).reduce((n, r) => n + r.month, 0); const none = board.filter((r) => r.target == null).length;
      // What each person collected on each of the last 30 days, for the trend line on their card.
      const days: string[] = []; for (let i = 29; i >= 0; i--) days.push(localDateString(addDays(new Date(), -i)));
      const daily = new Map<string, number>(); for (const x of app.db.all<{ e: string; d: string; v: number }>("SELECT employee_id AS e, day AS d, COALESCE(SUM(COALESCE(amount_actual, self_amount, 0)), 0) AS v FROM dsr_items WHERE kind = 'collection' AND day >= ? GROUP BY employee_id, day", [days[0]])) daily.set(`${x.e}:${x.d}`, x.v);
      const people = board.map((r) => ({ id: r.id, name: r.name, value: Math.round(r.month), target: r.target, today: Math.round(r.today), week: Math.round(r.week), trend: days.map((d) => daily.get(`${r.id}:${d}`) || 0) }));
      return { people, peopleTitle: 'Each person against the month\'s target', columns: [{ header: 'Person', width: 26 }, { header: 'Collected today', fmt: 'money' }, { header: 'Collected this week', fmt: 'money' }, { header: 'Target for the month', fmt: 'money' }, { header: 'Collected this month', fmt: 'money' }, { header: '% of target', fmt: 'pct' }, { header: 'Still to collect', fmt: 'money' }, { header: 'Collected in the last 3 months', fmt: 'money' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), tgt, sum(rows, 4), pc(got, tgt), tgt == null ? null : sum(rows, 6), sum(rows, 7)],
        chart: board.length ? { title: 'Collected this month', unit: '₹', labels: board.map((r) => r.name.split(' ')[0]), values: board.map((r) => Math.round(r.month)) } : undefined,
        note: `The target is for the month only, as set for each person on the Targets page. There is no target for a day, a week or three months: those columns show only what was collected. This week runs from Monday to today; the last three months is this month and the two before it. Collected is what each person recorded as received in the Sales daily review. ${none ? `${none} ${none === 1 ? 'person has' : 'people have'} no target this month, so no percentage is shown for them, and the total percentage counts only people who have a target.` : 'Everyone has a target this month.'}` };
    } },
  { key: 'sales-sources', module: 'sales', title: 'Where deals come from', about: 'Deals created in the period by source, and how many of them were won.', filters: ['department', 'person'], allowed: sales,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'd.owner_id', p);
      const rows = app.db.all<{ s: string; n: number; won: number; lost: number; v: number }>(`SELECT COALESCE(NULLIF(d.source, ''), 'Not recorded') AS s, COUNT(*) AS n, SUM(CASE WHEN d.stage = 'won' THEN 1 ELSE 0 END) AS won, SUM(CASE WHEN d.stage = 'lost' THEN 1 ELSE 0 END) AS lost, COALESCE(SUM(CASE WHEN d.stage = 'won' THEN ${netValue} ELSE 0 END), 0) AS v FROM deals d WHERE ${ld('d.created_at')} BETWEEN ? AND ?${w} GROUP BY 1 ORDER BY n DESC`, p)
        .map((r): Cell[] => [r.s, r.n, r.won, r.lost, r.n - r.won - r.lost, pct(r.won, r.won + r.lost), Math.round(r.v)]);
      return { columns: [{ header: 'Source' }, { header: 'Deals', fmt: 'int' }, { header: 'Won', fmt: 'int' }, { header: 'Lost', fmt: 'int' }, { header: 'Still open', fmt: 'int' }, { header: 'Win rate', fmt: 'pct' }, { header: 'Won value', fmt: 'money' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), pct(sum(rows, 2), sum(rows, 2) + sum(rows, 3)), sum(rows, 6)],
        chart: { title: 'Deals by source', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },

  // ===== Support =====
  { key: 'support-by-customer', module: 'support', title: 'Tickets by customer', about: 'Tickets raised in the period for each customer, how many are still open, and how they were handled.', filters: [], allowed: desk,
    run(app, c) {
      const rows = app.db.all<{ id: string; name: string; n: number; open: number; late: number; h: number | null; rating: number | null }>(`SELECT c.id, c.name, COUNT(*) AS n, SUM(CASE WHEN t.status NOT IN ('resolved','closed') THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN t.within_sla = 0 THEN 1 ELSE 0 END) AS late,
        AVG(CASE WHEN t.resolved_at IS NOT NULL THEN (julianday(t.resolved_at) - julianday(t.created_at)) * 24 END) AS h, AVG(t.rating) AS rating FROM tickets t JOIN customers c ON c.id = t.customer_id WHERE ${ld('t.created_at')} BETWEEN ? AND ? GROUP BY c.id ORDER BY n DESC`, [c.from, c.to])
        .map((r): Cell[] => [link(r.name, `/customers/${r.id}`), r.n, r.open, r.late, r1(r.h), r1(r.rating)]);
      return { columns: [{ header: 'Customer', fmt: 'link' }, { header: 'Tickets', fmt: 'int' }, { header: 'Open now', fmt: 'int' }, { header: 'Past resolution time', fmt: 'int' }, { header: 'Average hours to resolve', fmt: 'num' }, { header: 'Average rating (of 5)', fmt: 'num' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), null, null],
        chart: { title: 'Tickets by customer', labels: rows.slice(0, 12).map((r) => (r[0] as { text: string }).text), values: rows.slice(0, 12).map((r) => Number(r[1])) } };
    } },
  { key: 'calls-by-person', module: 'support', title: 'Phone calls by person', about: 'Calls through Smartflo in the period for each person in Support and Pre-sales: made, received, answered, missed and the time spent talking. People are listed by name.', filters: [], allowed: callsLead,
    run(app, c) {
      const rows = app.db.all<{ name: string; outgoing: number; reached: number; incoming: number; missed: number; secs: number }>(`SELECT e.full_name AS name, SUM(CASE WHEN k.direction = 'out' THEN 1 ELSE 0 END) AS outgoing, SUM(CASE WHEN k.direction = 'out' AND k.answered_at IS NOT NULL THEN 1 ELSE 0 END) AS reached,
        SUM(CASE WHEN k.direction = 'in' AND k.answered_at IS NOT NULL THEN 1 ELSE 0 END) AS incoming, SUM(CASE WHEN k.status = 'missed' THEN 1 ELSE 0 END) AS missed, SUM(k.seconds) AS secs
        FROM (SELECT c.*, c.employee_id AS who FROM calls c WHERE c.employee_id IS NOT NULL UNION ALL SELECT c.*, e2.id AS who FROM calls c JOIN employees e2 ON (',' || c.rung || ',') LIKE '%,' || e2.id || ',%' WHERE c.status = 'missed' AND c.employee_id IS NULL) k
        JOIN employees e ON e.id = k.who WHERE ${ld('k.started_at')} BETWEEN ? AND ? AND k.status <> 'failed' GROUP BY e.id ORDER BY e.full_name`, [c.from, c.to])
        .map((r): Cell[] => [r.name, r.outgoing, r.reached, pct(r.reached, r.outgoing), r.incoming, r.missed, Math.round(r.secs / 60), r.reached + r.incoming ? r1(r.secs / 60 / (r.reached + r.incoming)) : null]);
      return { columns: [{ header: 'Person' }, { header: 'Calls made', fmt: 'int' }, { header: 'Reached', fmt: 'int' }, { header: 'Reached %', fmt: 'pct' }, { header: 'Incoming answered', fmt: 'int' }, { header: 'Missed', fmt: 'int' }, { header: 'Minutes talking', fmt: 'int' }, { header: 'Average minutes a call', fmt: 'num' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), pct(sum(rows, 2), sum(rows, 1)), sum(rows, 4), sum(rows, 5), sum(rows, 6), null] };
    } },
  { key: 'calls-missed', module: 'support', title: 'Missed calls and ring-backs', about: 'Every incoming call nobody answered in the period, whether someone rang back, who, and how long the customer waited.', filters: [], allowed: callsLead,
    run(app, c) {
      const rows = app.db.all<{ at: string; number: string; cid: string | null; cname: string | null; lname: string | null; back: string | null; who: string | null }>(`SELECT k.started_at AS at, k.number, k.customer_id AS cid, cu.name AS cname, l.name AS lname, k.returned_at AS back, r.full_name AS who
        FROM calls k LEFT JOIN customers cu ON cu.id = k.customer_id LEFT JOIN leads l ON l.id = k.lead_id LEFT JOIN employees r ON r.id = k.returned_by WHERE k.status = 'missed' AND ${ld('k.started_at')} BETWEEN ? AND ? ORDER BY k.started_at DESC`, [c.from, c.to]);
      const out = rows.map((r): Cell[] => [r.at.slice(0, 10), r.number, r.cid ? link(r.cname, `/customers/${r.cid}`) : r.lname || 'Not in LoyalFlow', r.back ? 'Rung back' : 'Waiting', r.who || '', r.back ? Math.max(0, Math.round((Date.parse(r.back) - Date.parse(r.at)) / 60000)) : null]);
      const done = rows.filter((r) => r.back).length;
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Number' }, { header: 'Customer or lead', fmt: 'link' }, { header: 'Ring-back' }, { header: 'By' }, { header: 'Minutes waited', fmt: 'int' }], rows: out,
        totals: [`${rows.length} missed`, null, null, `${done} rung back${rows.length ? ` (${pct(done, rows.length)}%)` : ''}`, null, null] };
    } },
  { key: 'support-by-type', module: 'support', title: 'Tickets by type and priority', about: 'Tickets raised in the period, by type and priority, with how many were resolved in time.', filters: [], allowed: desk,
    run(app, c) {
      const rows = app.db.all<{ type: string; priority: string; n: number; res: number; ok: number; late: number }>(`SELECT t.type, t.priority, COUNT(*) AS n, SUM(CASE WHEN t.resolved_at IS NOT NULL THEN 1 ELSE 0 END) AS res, SUM(CASE WHEN t.within_sla = 1 THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN t.within_sla = 0 THEN 1 ELSE 0 END) AS late FROM tickets t WHERE ${ld('t.created_at')} BETWEEN ? AND ? GROUP BY t.type, t.priority ORDER BY t.type, t.priority`, [c.from, c.to])
        .map((r): Cell[] => [lists.label('desk.types', r.type), lists.label('desk.priorities', r.priority), r.n, r.res, r.ok, r.late, pct(r.ok, r.ok + r.late)]);
      return { columns: [{ header: 'Type' }, { header: 'Priority' }, { header: 'Raised', fmt: 'int' }, { header: 'Resolved', fmt: 'int' }, { header: 'In time', fmt: 'int' }, { header: 'Late', fmt: 'int' }, { header: 'In time', fmt: 'pct' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), pct(sum(rows, 4), sum(rows, 4) + sum(rows, 5))] };
    } },
  { key: 'support-by-person', module: 'support', title: 'Tickets by person', about: 'For each person who owns tickets: what they resolved in the period, how fast, and what customers said.', filters: ['department', 'person'], allowed: desk,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 't.assignee_id', p);
      const rows = app.db.all<{ id: string; name: string; res: number; ok: number; late: number; fr: number | null; h: number | null; rating: number | null; reo: number }>(`SELECT e.id, e.full_name AS name, COUNT(*) AS res, SUM(CASE WHEN t.within_sla = 1 THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN t.within_sla = 0 THEN 1 ELSE 0 END) AS late,
        AVG(CASE WHEN t.first_response_at IS NOT NULL THEN (julianday(t.first_response_at) - julianday(t.created_at)) * 1440 END) AS fr, AVG((julianday(t.resolved_at) - julianday(t.created_at)) * 24) AS h, AVG(t.rating) AS rating, SUM(t.reopen_count) AS reo
        FROM tickets t JOIN employees e ON e.id = t.assignee_id WHERE t.resolved_at IS NOT NULL AND ${ld('t.resolved_at')} BETWEEN ? AND ?${w} GROUP BY e.id ORDER BY res DESC`, p)
        .map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.res, pct(r.ok, r.ok + r.late), r.fr == null ? null : Math.round(r.fr), r1(r.h), r1(r.rating), r.reo]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Resolved', fmt: 'int' }, { header: 'In time', fmt: 'pct' }, { header: 'Average minutes to first reply', fmt: 'int' }, { header: 'Average hours to resolve', fmt: 'num' }, { header: 'Average rating (of 5)', fmt: 'num' }, { header: 'Reopened', fmt: 'int' }], rows, totals: ['Total', sum(rows, 1), null, null, null, null, sum(rows, 6)],
        chart: { title: 'Tickets resolved by person', labels: rows.map((r) => (r[0] as { text: string }).text), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'support-repeat', module: 'support', title: 'Repeat problems', about: 'Customers who raised three or more tickets in the period, and tickets that were reopened. These are the places to look for a root cause.', filters: [], allowed: desk,
    run(app, c) {
      const rows = app.db.all<{ id: string; name: string; n: number; reo: number; last: string; subjects: string }>(`SELECT c.id, c.name, COUNT(*) AS n, SUM(t.reopen_count) AS reo, MAX(${ld('t.created_at')}) AS last, GROUP_CONCAT(t.subject, ' | ') AS subjects FROM tickets t JOIN customers c ON c.id = t.customer_id WHERE t.type = 'support' AND ${ld('t.created_at')} BETWEEN ? AND ? GROUP BY c.id HAVING COUNT(*) >= 3 OR SUM(t.reopen_count) > 0 ORDER BY n DESC`, [c.from, c.to])
        .map((r): Cell[] => [link(r.name, `/customers/${r.id}`), r.n, r.reo, r.last, r.subjects.length > 160 ? r.subjects.slice(0, 157) + '…' : r.subjects]);
      return { columns: [{ header: 'Customer', fmt: 'link' }, { header: 'Tickets', fmt: 'int' }, { header: 'Times reopened', fmt: 'int' }, { header: 'Last raised', fmt: 'date' }, { header: 'What they were about', width: 60 }], rows };
    } },
  { key: 'support-ratings', module: 'support', title: 'Customer ratings', about: 'Ratings customers gave after a ticket was resolved in the period, lowest first.', filters: ['department', 'person'], allowed: desk,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 't.assignee_id', p);
      const all = app.db.all<{ id: string; subject: string; customer: string; name: string | null; rating: number; d: string }>(`SELECT t.id, t.subject, c.name AS customer, e.full_name AS name, t.rating, ${ld('t.resolved_at')} AS d FROM tickets t JOIN customers c ON c.id = t.customer_id LEFT JOIN employees e ON e.id = t.assignee_id WHERE t.rating IS NOT NULL AND ${ld('t.resolved_at')} BETWEEN ? AND ?${w} ORDER BY t.rating, t.resolved_at DESC LIMIT 500`, p);
      const avg = all.length ? Math.round(all.reduce((n, r) => n + r.rating, 0) / all.length * 10) / 10 : null;
      return { columns: [{ header: 'Ticket', fmt: 'link' }, { header: 'Subject', width: 44 }, { header: 'Customer' }, { header: 'Handled by' }, { header: 'Rating (of 5)', fmt: 'int' }, { header: 'Resolved', fmt: 'date' }], rows: all.map((r): Cell[] => [link(r.id, `/tickets/${r.id}`), r.subject, r.customer, r.name, r.rating, r.d]),
        note: all.length ? `${all.length} ratings, average ${avg} of 5.` : undefined, chart: { title: 'Ratings given', labels: ['1', '2', '3', '4', '5'], values: [1, 2, 3, 4, 5].map((n) => all.filter((r) => r.rating === n).length) } };
    } },
  { key: 'support-implementations', module: 'support', title: 'Implementation timelines', about: 'Implementation tickets raised in the period: days planned against days taken.', filters: [], allowed: desk,
    run(app, c) {
      const rows = app.db.all<{ id: string; subject: string; customer: string; d: string; plan: number | null; days: number; status: string; stage: string | null }>(`SELECT t.id, t.subject, c.name AS customer, ${ld('t.created_at')} AS d, t.impl_plan_days AS plan, CAST(julianday(COALESCE(t.resolved_at, 'now')) - julianday(t.created_at) AS INTEGER) AS days, t.status, t.impl_stage AS stage FROM tickets t JOIN customers c ON c.id = t.customer_id WHERE t.type = 'implementation' AND ${ld('t.created_at')} BETWEEN ? AND ? ORDER BY t.created_at DESC`, [c.from, c.to])
        .map((r): Cell[] => [link(r.id, `/tickets/${r.id}`), r.customer, r.subject, r.d, r.plan, r.days, r.plan == null ? null : r.days - r.plan, ['resolved', 'closed'].includes(r.status) ? 'Finished' : r.stage ? `Open · ${r.stage}` : 'Open']);
      return { columns: [{ header: 'Ticket', fmt: 'link' }, { header: 'Customer' }, { header: 'Subject', width: 40 }, { header: 'Started', fmt: 'date' }, { header: 'Days planned', fmt: 'int' }, { header: 'Days so far', fmt: 'int' }, { header: 'Days over plan', fmt: 'int' }, { header: 'Status' }], rows };
    } },

  // ===== Development =====
  { key: 'dev-releases', module: 'dev', title: 'Release history', about: 'Releases planned or shipped in the period, with how late they were and how much went into each.', filters: [], allowed: dev,
    run(app, c) {
      const rows = app.db.all<{ id: string; version: string; name: string; project: string | null; planned: string | null; rel: string | null; n: number; bugs: number; status: string }>(`SELECT r.id, r.version, r.name, p.name AS project, r.planned_date AS planned, ${ld('r.released_at')} AS rel, (SELECT COUNT(*) FROM dev_issues i WHERE i.release_id = r.id) AS n, (SELECT COUNT(*) FROM dev_issues i WHERE i.release_id = r.id AND i.type = 'bug') AS bugs, r.status
        FROM releases r LEFT JOIN projects p ON p.id = r.project_id WHERE COALESCE(${ld('r.released_at')}, r.planned_date, ${ld('r.created_at')}) BETWEEN ? AND ? ORDER BY COALESCE(r.released_at, r.planned_date) DESC`, [c.from, c.to])
        .map((r): Cell[] => [link(r.version, `/dev/releases/${r.id}`), r.name, r.project, r.planned, r.rel, r.planned && r.rel ? Math.round((Date.parse(r.rel) - Date.parse(r.planned)) / 86400000) : null, r.n, r.bugs, r.status === 'released' ? 'Released' : 'Planned']);
      return { columns: [{ header: 'Version', fmt: 'link' }, { header: 'Name' }, { header: 'Project' }, { header: 'Planned', fmt: 'date' }, { header: 'Released', fmt: 'date' }, { header: 'Days late', fmt: 'int' }, { header: 'Issues', fmt: 'int' }, { header: 'Of which bugs', fmt: 'int' }, { header: 'Status' }], rows };
    } },
  { key: 'dev-projects', module: 'dev', title: 'Work by project', about: 'For each project: what is open now, what was released in the period, and the hours logged.', filters: [], allowed: dev,
    run(app, c) {
      const rows = app.db.all<{ id: string | null; name: string; open: number; bugs: number; done: number; pts: number; mins: number }>(`SELECT p.id, COALESCE(p.name, 'No project') AS name, SUM(CASE WHEN i.status != 'released' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN i.status != 'released' AND i.type = 'bug' THEN 1 ELSE 0 END) AS bugs,
        SUM(CASE WHEN i.status = 'released' AND ${ld('i.released_at')} BETWEEN ?1 AND ?2 THEN 1 ELSE 0 END) AS done, COALESCE(SUM(CASE WHEN i.status = 'released' AND ${ld('i.released_at')} BETWEEN ?1 AND ?2 THEN i.points ELSE 0 END), 0) AS pts,
        COALESCE((SELECT SUM(l.minutes) FROM time_logs l JOIN dev_issues x ON x.id = l.entity_id WHERE l.entity_type = 'issue' AND COALESCE(x.project_id, '') = COALESCE(p.id, '') AND ${ld('l.started_at')} BETWEEN ?1 AND ?2), 0) AS mins
        FROM dev_issues i LEFT JOIN projects p ON p.id = i.project_id GROUP BY p.id ORDER BY open DESC`, [c.from, c.to])
        .map((r): Cell[] => [r.id ? link(r.name, `/dev/projects/${r.id}`) : r.name, r.open, r.bugs, r.done, r.pts, r1(r.mins / 60)]);
      return { columns: [{ header: 'Project', fmt: 'link' }, { header: 'Open issues', fmt: 'int' }, { header: 'Open bugs', fmt: 'int' }, { header: 'Released in period', fmt: 'int' }, { header: 'Points released', fmt: 'int' }, { header: 'Hours logged', fmt: 'num' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), r1(sum(rows, 5))],
        chart: { title: 'Hours logged by project', unit: 'h', labels: rows.map((r) => (typeof r[0] === 'object' && r[0] ? r[0].text : String(r[0]))), values: rows.map((r) => Number(r[5]) || 0) } };
    } },
  { key: 'dev-bugs', module: 'dev', title: 'Bugs', about: 'Bugs raised in the period by project and part of the product, with how many are still open and how many came back.', filters: [], allowed: dev,
    run(app, c) {
      const rows = app.db.all<{ project: string; comp: string; n: number; open: number; reo: number; fromCust: number }>(`SELECT COALESCE(p.name, 'No project') AS project, COALESCE(NULLIF(i.component, ''), 'Not set') AS comp, COUNT(*) AS n, SUM(CASE WHEN i.status != 'released' THEN 1 ELSE 0 END) AS open, SUM(i.reopen_count) AS reo, SUM(CASE WHEN i.customer_id IS NOT NULL THEN 1 ELSE 0 END) AS fromCust
        FROM dev_issues i LEFT JOIN projects p ON p.id = i.project_id WHERE i.type = 'bug' AND ${ld('i.created_at')} BETWEEN ? AND ? GROUP BY 1, 2 ORDER BY n DESC`, [c.from, c.to]).map((r): Cell[] => [r.project, r.comp, r.n, r.open, r.reo, r.fromCust]);
      return { columns: [{ header: 'Project' }, { header: 'Part of the product' }, { header: 'Bugs raised', fmt: 'int' }, { header: 'Still open', fmt: 'int' }, { header: 'Times reopened', fmt: 'int' }, { header: 'From a customer', fmt: 'int' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5)] };
    } },
  { key: 'dev-after-release', module: 'dev', title: 'Bugs found after release', about: 'Bugs raised each month, split by whether our own testing caught them or they were found after release. A measure of the team’s release quality, never of a person.', filters: [], allowed: dev,
    run(app, c) {
      const list = app.db.all<{ m: string; after: number }>(`SELECT ${ym('i.created_at')} AS m, i.found_after_release AS after FROM dev_issues i WHERE i.type = 'bug' AND ${ld('i.created_at')} BETWEEN ? AND ?`, [c.from, c.to]);
      const rows = monthsBetween(c.from, c.to).map((m): Cell[] => { const l = list.filter((x) => x.m === m); const a = l.filter((x) => x.after).length; return [monthLabel(m), l.length, l.length - a, a, pct(a, l.length)]; });
      return { columns: [{ header: 'Month' }, { header: 'Bugs raised', fmt: 'int' }, { header: 'Caught before release', fmt: 'int' }, { header: 'Found after release', fmt: 'int' }, { header: 'Share found after release', fmt: 'pct' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), pct(sum(rows, 3), sum(rows, 1))], chart: { title: 'Bugs found after release', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[3])) },
        note: 'A bug counts as found after release when it came from a support ticket, has a customer on it, or was marked so on the issue. Shown for the team as a whole only.' };
    } },

  // ===== Production =====
  { key: 'prod-on-time', module: 'production', title: 'On-time dispatch by month', about: 'Orders dispatched each month and how many left on or before the promised date.', filters: [], allowed: prod,
    run(app, c) {
      const rows = monthsBetween(c.from, c.to).map((m): Cell[] => {
        const r = app.db.get<{ n: number; ok: number; noDate: number; late: number | null }>(`SELECT COUNT(*) AS n, SUM(CASE WHEN w.promised_date IS NOT NULL AND ${ld('w.dispatched_at')} <= w.promised_date THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN w.promised_date IS NULL THEN 1 ELSE 0 END) AS noDate,
          AVG(CASE WHEN w.promised_date IS NOT NULL AND ${ld('w.dispatched_at')} > w.promised_date THEN julianday(${ld('w.dispatched_at')}) - julianday(w.promised_date) END) AS late FROM work_orders w WHERE w.kind = 'order' AND w.dispatched_at IS NOT NULL AND ${ym('w.dispatched_at')} = ? AND ${ld('w.dispatched_at')} BETWEEN ? AND ?`, [m, c.from, c.to])!;
        const dated = r.n - (r.noDate || 0);
        return [monthLabel(m), r.n, r.ok || 0, dated - (r.ok || 0), pct(r.ok || 0, dated), r1(r.late)];
      });
      return { columns: [{ header: 'Month' }, { header: 'Dispatched', fmt: 'int' }, { header: 'On time', fmt: 'int' }, { header: 'Late', fmt: 'int' }, { header: 'On time', fmt: 'pct' }, { header: 'Average days late', fmt: 'num' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), pct(sum(rows, 2), sum(rows, 2) + sum(rows, 3)), null],
        chart: { title: 'Orders dispatched by month', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'prod-stage-time', module: 'production', title: 'Time in each stage', about: 'For orders dispatched in the period: days waiting to start, days in production and packing, and days from packing to dispatch.', filters: [], allowed: prod,
    run(app, c) {
      const d = (a: string, b: string): string => `julianday(${b}) - julianday(${a})`;
      const rows = app.db.all<{ id: string; customer: string | null; product: string; qty: number; q: number | null; mk: number | null; ds: number | null; dl: number | null; tot: number }>(`SELECT w.id, c.name AS customer, w.product, w.qty, ${d('w.created_at', 'w.started_at')} AS q, ${d('w.started_at', 'w.packed_at')} AS mk, ${d('w.packed_at', 'w.dispatched_at')} AS ds, ${d('w.dispatched_at', 'w.delivered_at')} AS dl, ${d('w.created_at', 'w.dispatched_at')} AS tot
        FROM work_orders w LEFT JOIN customers c ON c.id = w.customer_id WHERE w.kind = 'order' AND w.dispatched_at IS NOT NULL AND ${ld('w.dispatched_at')} BETWEEN ? AND ? ORDER BY w.dispatched_at DESC LIMIT 500`, [c.from, c.to]);
      const avg = (k: 'q' | 'mk' | 'ds' | 'dl' | 'tot'): number | null => { const v = rows.map((r) => r[k]).filter((x): x is number => x != null); return v.length ? r1(v.reduce((a, b) => a + b, 0) / v.length) : null; };
      return { columns: [{ header: 'Order', fmt: 'link' }, { header: 'Customer' }, { header: 'Product' }, { header: 'Qty', fmt: 'int' }, { header: 'Days in queue', fmt: 'num' }, { header: 'Days making and packing', fmt: 'num' }, { header: 'Days packed to dispatch', fmt: 'num' }, { header: 'Days in transit', fmt: 'num' }, { header: 'Days order to dispatch', fmt: 'num' }],
        rows: rows.map((r): Cell[] => [link(r.id, `/work-orders/${r.id}`), r.customer, r.product, r.qty, r1(r.q), r1(r.mk), r1(r.ds), r1(r.dl), r1(r.tot)]), totals: ['Average', null, null, null, avg('q'), avg('mk'), avg('ds'), avg('dl'), avg('tot')],
        chart: { title: 'Average days in each stage', unit: 'days', labels: ['In queue', 'Making and packing', 'Packed to dispatch', 'In transit'], values: [avg('q') || 0, avg('mk') || 0, avg('ds') || 0, avg('dl') || 0] } };
    } },
  { key: 'prod-late', module: 'production', title: 'Late orders', about: 'Orders promised in the period that are past their date and not yet dispatched, or that left late.', filters: [], allowed: prod,
    run(app, c) {
      const today = localDateString(new Date());
      const rows = app.db.all<{ id: string; customer: string | null; product: string; promised: string; stage: string; disp: string | null; mat: string | null; note: string | null; who: string | null }>(`SELECT w.id, c.name AS customer, w.product, w.promised_date AS promised, w.stage, ${ld('w.dispatched_at')} AS disp, w.materials_status AS mat, w.materials_note AS note, e.full_name AS who FROM work_orders w LEFT JOIN customers c ON c.id = w.customer_id LEFT JOIN employees e ON e.id = w.assignee_id
        WHERE w.kind = 'order' AND w.promised_date BETWEEN ? AND ? AND ((w.dispatched_at IS NULL AND w.promised_date < ?) OR (w.dispatched_at IS NOT NULL AND ${ld('w.dispatched_at')} > w.promised_date)) ORDER BY w.promised_date`, [c.from, c.to, today])
        .map((r): Cell[] => [link(r.id, `/work-orders/${r.id}`), r.customer, r.product, r.promised, r.disp, Math.round((Date.parse(r.disp || today) - Date.parse(r.promised)) / 86400000), r.disp ? 'Left late' : `Not dispatched · ${lists.label('production.stages', r.stage)}`, r.mat === 'short' || r.mat === 'waiting' ? `Materials ${r.mat}${r.note ? ': ' + r.note : ''}` : r.note, r.who]);
      return { columns: [{ header: 'Order', fmt: 'link' }, { header: 'Customer' }, { header: 'Product' }, { header: 'Promised', fmt: 'date' }, { header: 'Dispatched', fmt: 'date' }, { header: 'Days late', fmt: 'int' }, { header: 'Status' }, { header: 'Reason noted', width: 40 }, { header: 'With' }], rows };
    } },

  // ===== Orders, from payment to delivery =====
  { key: 'orders-by-stage', module: 'production', title: 'Orders at each stage', about: 'How many orders stand at each stage today, what they are worth, what is still to be collected and how old the oldest one is.', filters: [], noRange: true, allowed: ordersAny,
    run(app, c) {
      const all = listOrders(app, c.viewer);
      const rows = ORDER_STAGES.map((st): Cell[] => { const os = all.filter((o) => o.stage === st); return [STAGE_NAME[st], os.length, os.reduce((a, o) => a + o.value, 0), os.reduce((a, o) => a + o.balance, 0), os.length ? Math.max(...os.map((o) => daysSince(o.created_at) || 0)) : null]; });
      return { columns: [{ header: 'Stage' }, { header: 'Orders', fmt: 'int' }, { header: 'Value', fmt: 'money' }, { header: 'To be collected', fmt: 'money' }, { header: 'Oldest (days)', fmt: 'int' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), null],
        chart: { title: 'Orders at each stage', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) }, note: all.length ? undefined : 'No orders yet. An order is created when a salesperson claims a payment.' };
    } },
  { key: 'orders-open-age', module: 'production', title: 'Open orders by age', about: 'Every order not yet delivered, oldest first: where it stands, how long it has been open and whether the payment is cleared for dispatch.', filters: [], noRange: true, allowed: ordersAny,
    run(app, c) {
      const rows = listOrders(app, c.viewer, { open: true }).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((o): Cell[] => { const s = shipping(app, o.id); return [link(o.id, `/orders/${o.id}`), o.customer, o.owner, STAGE_NAME[o.stage], localDateString(new Date(o.created_at)), daysSince(o.created_at), o.value, o.balance, payWord(s)]; });
      return { columns: [{ header: 'Order', fmt: 'link' }, { header: 'Customer' }, { header: 'Salesperson' }, { header: 'Stage' }, { header: 'Placed', fmt: 'date' }, { header: 'Days open', fmt: 'int' }, { header: 'Value', fmt: 'money' }, { header: 'To be collected', fmt: 'money' }, { header: 'Full payment' }], rows, totals: ['Total', null, null, null, null, null, sum(rows, 6), sum(rows, 7), null] };
    } },
  { key: 'orders-dispatched', module: 'production', title: 'Dispatches: time taken, on time and insurance', about: 'Orders dispatched in the period: days from order to dispatch, whether they left by the promised date, who carried them, the insured value, and any that left before full payment.', filters: [], allowed: ordersAll,
    run(app, c) {
      const list = app.db.all<{ id: string; customer: string; created_at: string; dispatched_at: string; disp: string; carrier: string; ship_mode: string; tracking_no: string; insured: number; insured_value: number; pay_verified_at: string | null; delivered_at: string | null; promised: string | null }>(`SELECT o.id, c.name AS customer, o.created_at, o.dispatched_at, ${ld('o.dispatched_at')} AS disp, o.carrier, o.ship_mode, o.tracking_no, o.insured, o.insured_value, o.pay_verified_at, o.delivered_at, (SELECT MAX(w.promised_date) FROM work_orders w WHERE w.order_id = o.id) AS promised
        FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.dispatched_at IS NOT NULL AND ${ld('o.dispatched_at')} BETWEEN ? AND ? ORDER BY o.dispatched_at`, [c.from, c.to]);
      const rows = list.map((r): Cell[] => [link(r.id, `/orders/${r.id}`), r.customer, localDateString(new Date(r.created_at)), r.disp, Math.max(0, Math.round((Date.parse(r.disp) - Date.parse(localDateString(new Date(r.created_at)))) / 86400000)), r.promised, r.promised ? (r.disp <= r.promised ? 'On time' : 'Late') : 'No date promised', r.ship_mode === 'hand' ? 'Our own person' : r.carrier, r.tracking_no, r.insured ? r.insured_value : null, r.insured ? 'Insured' : 'Not insured', r.pay_verified_at && r.pay_verified_at <= r.dispatched_at ? 'After full payment' : 'Before full payment', r.delivered_at ? localDateString(new Date(r.delivered_at)) : null]);
      const dated = rows.filter((r) => r[6] !== 'No date promised'); const ok = dated.filter((r) => r[6] === 'On time').length;
      return { columns: [{ header: 'Order', fmt: 'link' }, { header: 'Customer' }, { header: 'Placed', fmt: 'date' }, { header: 'Dispatched', fmt: 'date' }, { header: 'Days taken', fmt: 'int' }, { header: 'Promised', fmt: 'date' }, { header: 'On time' }, { header: 'Carried by' }, { header: 'Tracking' }, { header: 'Insured for', fmt: 'money' }, { header: 'Insurance' }, { header: 'Payment' }, { header: 'Delivered', fmt: 'date' }], rows,
        note: rows.length ? `${rows.length} dispatched. ${dated.length ? `${ok} of ${dated.length} with a promised date left on time.` : 'None had a promised date, so on-time cannot be worked out.'} ${rows.filter((r) => r[10] === 'Not insured').length} without insurance, ${rows.filter((r) => r[11] === 'Before full payment').length} before full payment.` : undefined };
    } },
  { key: 'orders-payment-pending', module: 'sales', title: 'Orders with payment pending', about: 'Orders where money is still to be collected or the full payment has not been verified by Accounts, with those already dispatched shown first.', filters: [], noRange: true, allowed: ordersAny,
    run(app, c) {
      const rows = listOrders(app, c.viewer).map((o) => ({ o, s: shipping(app, o.id) })).filter((x) => x.o.balance > 0.5 || !x.s.pay_verified_at).sort((a, b) => Number(!!b.s.dispatched_at) - Number(!!a.s.dispatched_at) || b.o.balance - a.o.balance)
        .map(({ o, s }): Cell[] => [link(o.id, `/orders/${o.id}`), o.customer, o.owner, STAGE_NAME[o.stage], o.value, o.received, o.balance, payWord(s), s.dispatched_at ? localDateString(new Date(s.dispatched_at)) : null, daysSince(s.dispatched_at), s.override_at ? s.override_reason : null]);
      return { columns: [{ header: 'Order', fmt: 'link' }, { header: 'Customer' }, { header: 'Salesperson' }, { header: 'Stage' }, { header: 'Order value', fmt: 'money' }, { header: 'Received', fmt: 'money' }, { header: 'To be collected', fmt: 'money' }, { header: 'Full payment' }, { header: 'Dispatched', fmt: 'date' }, { header: 'Days since dispatch', fmt: 'int' }, { header: 'Why it left before payment', width: 40 }], rows, totals: ['Total', null, null, null, sum(rows, 4), sum(rows, 5), sum(rows, 6), null, null, null, null] };
    } },
  { key: 'orders-unclaimed-payments', module: 'finance', title: 'Payments not claimed yet', about: 'Money that has reached the bank and is still waiting for a salesperson to say which customer and estimate it is for, oldest first.', filters: [], noRange: true, allowed: (app, u) => isAccounts(app, u),
    run(app) {
      const rows = listPayments(app, { status: 'open' }).sort((a, b) => a.paid_on.localeCompare(b.paid_on)).map((p): Cell[] => [p.paid_on, p.payer || p.description.slice(0, 60), p.mode, p.reference, p.amount, p.left, daysSince(`${p.paid_on}T00:00:00+05:30`)]);
      return { columns: [{ header: 'Received on', fmt: 'date' }, { header: 'From (as the bank shows it)', width: 40 }, { header: 'How' }, { header: 'Reference' }, { header: 'Amount', fmt: 'money' }, { header: 'Not claimed', fmt: 'money' }, { header: 'Days waiting', fmt: 'int' }], rows, totals: ['Total', null, null, null, sum(rows, 4), sum(rows, 5), null] };
    } },

  // ===== Assets and office =====
  { key: 'assets-register', module: 'assets', title: 'Asset register', about: 'Every asset in use, physical and digital, with who has it, what it cost and its warranty or renewal date.', filters: [], noRange: true, allowed: assetsHr,
    run(app) {
      const gone = heldByLeavers(app);
      const rows = listAssets(app).map((a): Cell[] => [link(a.tag, `/assets/${a.id}`), a.name, a.type, a.kind === 'digital' ? 'Digital' : 'Physical', a.holders || (a.kind === 'digital' ? 'Nobody' : 'In the store'), a.serial_no, a.vendor, a.purchase_date, a.kind === 'physical' ? a.cost : null, a.kind === 'digital' ? a.monthly_cost : null, a.kind === 'digital' ? a.renews_on : a.warranty_until, CONDITIONS[a.condition] || a.condition, gone.has(a.id) ? 'Holder has left' : a.used && a.kind === 'digital' && a.used < a.seats ? `${a.seats - a.used} seat(s) unused` : '']);
      return { columns: [{ header: 'Tag', fmt: 'link' }, { header: 'Name', width: 30 }, { header: 'Type' }, { header: 'Kind' }, { header: 'With', width: 30 }, { header: 'Serial number' }, { header: 'Bought from' }, { header: 'Bought on', fmt: 'date' }, { header: 'Cost', fmt: 'money' }, { header: 'Cost a month', fmt: 'money' }, { header: 'Warranty or renewal', fmt: 'date' }, { header: 'Condition' }, { header: 'To look at' }], rows, totals: ['Total', null, null, null, null, null, null, null, sum(rows, 8), sum(rows, 9), null, null, null] };
    } },
  { key: 'assets-by-person', module: 'assets', title: 'Assets by person', about: 'What each person holds today, with the value of the physical items in their name. People who have left and still hold something are listed first.', filters: [], noRange: true, allowed: assetsHr,
    run(app) {
      const list = app.db.all<{ id: string; name: string; team: string; status: string; n: number; value: number; items: string; unacked: number }>(`SELECT e.id, e.full_name AS name, d.name AS team, e.status, COUNT(*) AS n, COALESCE(SUM(CASE WHEN a.kind = 'physical' THEN a.cost ELSE 0 END), 0) AS value, group_concat(a.name || ' (' || a.tag || ')', '; ') AS items, SUM(CASE WHEN h.ack_at IS NULL THEN 1 ELSE 0 END) AS unacked
        FROM asset_holders h JOIN assets a ON a.id = h.asset_id JOIN employees e ON e.id = h.employee_id JOIN departments d ON d.id = e.department_id WHERE h.returned_at IS NULL AND a.status = 'active' AND a.confirmed = 1 GROUP BY e.id ORDER BY e.status <> 'active' DESC, d.name, e.full_name`);
      const rows = list.map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.team, r.status === 'active' ? 'Working' : 'Has left', r.n, r.value, r.unacked, r.items]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Team' }, { header: 'Status' }, { header: 'Items', fmt: 'int' }, { header: 'Value of physical items', fmt: 'money' }, { header: 'Not confirmed by them', fmt: 'int' }, { header: 'What they hold', width: 60 }], rows, totals: ['Total', null, null, sum(rows, 3), sum(rows, 4), sum(rows, 5), null] };
    } },
  { key: 'assets-subscriptions', module: 'assets', title: 'Subscriptions and licences', about: 'Every paid plan, licence and login: seats bought, seats in use, what it costs a month and what the unused seats cost.', filters: [], noRange: true, allowed: assetsHr,
    run(app) {
      const rows = listAssets(app, { kind: 'digital' }).map((a): Cell[] => { const free = Math.max(0, a.seats - a.used); return [link(a.name, `/assets/${a.id}`), a.type, a.vendor, a.seats, a.used, free, a.monthly_cost, a.seats ? Math.round((a.monthly_cost / a.seats) * free) : 0, a.monthly_cost * 12, a.renews_on, a.holders]; });
      return { columns: [{ header: 'Plan', fmt: 'link' }, { header: 'Type' }, { header: 'From' }, { header: 'Seats', fmt: 'int' }, { header: 'In use', fmt: 'int' }, { header: 'Unused', fmt: 'int' }, { header: 'Cost a month', fmt: 'money' }, { header: 'Unused seats cost a month', fmt: 'money' }, { header: 'Cost a year', fmt: 'money' }, { header: 'Renews on', fmt: 'date' }, { header: 'Who has it', width: 50 }], rows, totals: ['Total', null, null, sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), sum(rows, 8), null, null],
        chart: rows.length ? { title: 'Cost a month, by plan', unit: '₹', labels: rows.map((r) => (r[0] as { text: string }).text), values: rows.map((r) => Number(r[6])) } : undefined };
    } },
  { key: 'office-spend', module: 'assets', title: 'Office spend by category', about: 'Where the office money went in the period: office purchases paid by Accounts and payments from petty cash, category by category.', filters: [], allowed: officeMoney,
    run(app, c) {
      const list = app.db.all<{ category: string; bought: number; petty: number }>(`SELECT x.category, ROUND(SUM(CASE WHEN x.kind = 'petty' THEN 0 ELSE x.amount END), 2) AS bought, ROUND(SUM(CASE WHEN x.kind = 'petty' THEN x.amount ELSE 0 END), 2) AS petty FROM expenses x
        WHERE x.status = 'paid' AND x.expense_date BETWEEN ? AND ? AND (x.kind = 'petty' OR x.id IN (SELECT expense_id FROM purchases WHERE category <> '' AND expense_id IS NOT NULL)) GROUP BY x.category ORDER BY SUM(x.amount) DESC`, [c.from, c.to]);
      const rows = list.map((r): Cell[] => [r.category, r.bought, r.petty, r.bought + r.petty]); const all = sum(rows, 3);
      for (const r of rows) r.push(pct(Number(r[3]), all));
      return { columns: [{ header: 'Category' }, { header: 'Office purchases', fmt: 'money' }, { header: 'Petty cash', fmt: 'money' }, { header: 'Total', fmt: 'money' }, { header: 'Share', fmt: 'pct' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), all, null], chart: rows.length ? { title: 'Office spend by category', unit: '₹', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[3])) } : undefined };
    } },
  { key: 'petty-cash', module: 'assets', title: 'Petty cash: every payment', about: 'Each payment made from petty cash in the period, by whom and for what, and whether a bill is attached.', filters: [], allowed: officeMoney,
    run(app, c) {
      const rows = pettySpends(app, c.from, c.to).map((s): Cell[] => [s.date, s.holder, s.category, s.description, s.vendor, s.amount, s.docs ? 'Yes' : 'No']);
      const held = pettyHolders(app).map((id) => `${app.db.get<{ n: string }>('SELECT full_name AS n FROM employees WHERE id = ?', [id])?.n || id} holds ₹${Math.round(holderBalance(app, id)).toLocaleString('en-IN')}`);
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Paid by' }, { header: 'Category' }, { header: 'What was bought', width: 40 }, { header: 'Shop' }, { header: 'Amount', fmt: 'money' }, { header: 'Bill attached' }], rows, totals: ['Total', null, null, null, null, sum(rows, 5), null], note: `${held.length ? `Today: ${held.join('; ')}. ` : ''}${rows.filter((r) => r[6] === 'No').length} payment(s) have no bill attached.` };
    } },
  { key: 'vendors-owed', module: 'assets', title: 'Owed to vendors', about: 'Goods received and not yet paid for, vendor by vendor, with what was bought on credit and what is past the date agreed with the shop.', filters: [], noRange: true, allowed: officeMoney,
    run(app) {
      const rows = owedToVendors(app).map((o): Cell[] => [o.vendor, o.bills, o.amount, o.credit, o.next_due, o.overdue, o.oldest ? localDateString(new Date(o.oldest)) : null]);
      return { columns: [{ header: 'Vendor' }, { header: 'Bills', fmt: 'int' }, { header: 'Owed', fmt: 'money' }, { header: 'Of which on credit', fmt: 'money' }, { header: 'Next date to pay', fmt: 'date' }, { header: 'Past its date', fmt: 'money' }, { header: 'Oldest received', fmt: 'date' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), null, sum(rows, 5), null] };
    } },

  // ===== Finance =====
  { key: 'fin-expenses-category', module: 'finance', title: 'Expenses by category', about: 'Expense claims raised in the period, by category.', filters: ['department', 'person'], allowed: managerOrAbove,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'x.employee_id', p);
      const rows = app.db.all<{ cat: string; n: number; ok: number; pend: number; dec: number }>(`SELECT x.category AS cat, COUNT(*) AS n, COALESCE(SUM(CASE WHEN x.status IN ('approved', 'paid') THEN x.amount ELSE 0 END), 0) AS ok, COALESCE(SUM(CASE WHEN x.status = 'pending' THEN x.amount ELSE 0 END), 0) AS pend, COALESCE(SUM(CASE WHEN x.status = 'declined' THEN x.amount ELSE 0 END), 0) AS dec FROM expenses x WHERE x.kind <> 'advance' AND ${ld('x.created_at')} BETWEEN ? AND ?${w} GROUP BY 1 ORDER BY ok DESC`, p).map((r): Cell[] => [r.cat, r.n, Math.round(r.ok), Math.round(r.pend), Math.round(r.dec)]);
      return { columns: [{ header: 'Category' }, { header: 'Claims', fmt: 'int' }, { header: 'Approved', fmt: 'money' }, { header: 'Waiting', fmt: 'money' }, { header: 'Declined', fmt: 'money' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4)],
        chart: { title: 'Approved expenses by category', unit: '₹', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[2])) } };
    } },
  { key: 'fin-expenses-person', module: 'finance', title: 'Expenses by person', about: 'Expense claims raised in the period, person by person, with kilometres claimed.', filters: ['department', 'person'], allowed: managerOrAbove,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'x.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; dept: string; n: number; ok: number; pend: number; km: number }>(`SELECT e.id, e.full_name AS name, d.name AS dept, COUNT(*) AS n, COALESCE(SUM(CASE WHEN x.status IN ('approved', 'paid') THEN x.amount ELSE 0 END), 0) AS ok, COALESCE(SUM(CASE WHEN x.status = 'pending' THEN x.amount ELSE 0 END), 0) AS pend, COALESCE(SUM(x.km), 0) AS km FROM expenses x JOIN employees e ON e.id = x.employee_id JOIN departments d ON d.id = e.department_id WHERE x.kind IN ('reimbursement', 'settlement') AND ${ld('x.created_at')} BETWEEN ? AND ?${w} GROUP BY e.id ORDER BY ok DESC`, p)
        .map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.dept, r.n, Math.round(r.ok), Math.round(r.pend), Math.round(r.km)]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Claims', fmt: 'int' }, { header: 'Approved', fmt: 'money' }, { header: 'Waiting', fmt: 'money' }, { header: 'Kilometres', fmt: 'int' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5)] };
    } },
  { key: 'fin-ledger', module: 'finance', title: 'Expense and advance ledger', about: 'Every line in the ledger for the period: expenses approved, reimbursements paid, advances given, bills accepted against an advance, unspent advance returned, vendor bills and petty cash. Each line shows how it was paid, the reference, and the person\'s balance after it.', filters: ['department', 'person'], allowed: (app, u) => managerOrAbove(app, u) || isAccounts(app, u),
    run(app, c) {
      const TYPE: Record<string, string> = ENTRY_LABEL; const depts = c.departmentId ? new Set(app.db.all<{ id: string }>('SELECT id FROM employees WHERE department_id = ?', [c.departmentId]).map((r) => r.id)) : null;
      const docs = new Map(app.db.all<{ id: string; n: number }>('SELECT expense_id AS id, COUNT(*) AS n FROM expense_docs GROUP BY expense_id').map((r) => [r.id, r.n]));
      const PARTY: Record<string, string> = { employee: 'Employee', vendor: 'Vendor', petty: 'Petty cash' };
      const rows = ledger(app, { employeeId: c.personId || undefined, people: isAccounts(app, c.viewer) ? null : c.people, from: c.from, to: c.to, party: isAccounts(app, c.viewer) && !c.personId ? 'all' : 'employee' }).filter((e) => !depts || depts.has(e.employee_id))
        .map((e): Cell[] => [e.entry_date, PARTY[e.party], e.party === 'employee' ? { text: e.employee_name, href: `/money/ledger?person=${e.employee_id}` } : e.employee_name, e.team, TYPE[e.type] || e.type, e.expense_id ? { text: e.expense_id, href: `/money/${e.expense_id}` } : null, e.category, e.debit || null, e.credit || null, e.mode || null, e.ref || null, e.expense_id ? docs.get(e.expense_id) || 0 : 0, e.balance ?? null]);
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Account' }, { header: 'Person or vendor' }, { header: 'Team' }, { header: 'Entry' }, { header: 'Claim' }, { header: 'Category' }, { header: 'Paid out', fmt: 'money' }, { header: 'Owed or accounted', fmt: 'money' }, { header: 'How paid' }, { header: 'Reference' }, { header: 'Documents', fmt: 'int' }, { header: 'Balance after', fmt: 'money' }], rows,
        totals: ['Total', null, null, null, null, null, null, sum(rows, 7), sum(rows, 8), null, null, null, null],
        note: 'Balance after, for an employee: above zero they hold company money (an advance not yet accounted for); below zero the company owes them. For a vendor: below zero is what is owed to the vendor. For petty cash: the cash in the box.' };
    } },
  { key: 'fin-payables', module: 'finance', title: 'Approved and waiting to be paid', about: 'Reimbursements, advances and vendor bills that are approved but not yet paid by Accounts, oldest first, with days waiting and whether a bill is attached. Not limited by the dates above.', filters: ['department', 'person'], noRange: true, allowed: (app, u) => managerOrAbove(app, u) || isAccounts(app, u),
    run(app, c) {
      const p: Params = []; const w = who({ ...c, people: isAccounts(app, c.viewer) ? null : c.people }, 'x.employee_id', p);
      const rows = app.db.all<{ id: string; emp: string; name: string; team: string; kind: string; category: string; amount: number; at: string; bills: number }>(`SELECT x.id, e.id AS emp, CASE WHEN x.kind = 'vendor' THEN x.vendor_name ELSE e.full_name END AS name, COALESCE((SELECT name FROM departments WHERE id = x.department_id), d.name) AS team, x.kind, x.category, x.amount, COALESCE(t.decided_at, x.created_at) AS at, (SELECT COUNT(*) FROM expense_docs dd WHERE dd.expense_id = x.id AND dd.kind = 'bill') AS bills
        FROM expenses x JOIN employees e ON e.id = x.employee_id JOIN departments d ON d.id = e.department_id LEFT JOIN tasks t ON t.id = x.task_id WHERE x.status = 'approved' AND x.kind IN ('reimbursement', 'advance', 'vendor')${w} ORDER BY at`, p)
        .map((r): Cell[] => [{ text: r.id, href: `/money/${r.id}` }, r.name, r.team, r.kind === 'advance' ? 'Advance' : r.kind === 'vendor' ? 'Vendor bill' : 'Reimbursement', r.category, Math.round(r.amount), r.at.slice(0, 10), Math.max(0, Math.floor((Date.now() - new Date(r.at).getTime()) / 86_400_000)), r.kind === 'advance' ? 'Not needed' : r.bills ? 'Yes' : 'No bill']);
      const by = new Map<string, number>(); for (const r of rows) by.set(String(r[2]), (by.get(String(r[2])) || 0) + Number(r[5]));
      return { columns: [{ header: 'Claim' }, { header: 'Person or vendor' }, { header: 'Team' }, { header: 'Kind' }, { header: 'Category' }, { header: 'Amount', fmt: 'money' }, { header: 'Approved on', fmt: 'date' }, { header: 'Days waiting', fmt: 'int' }, { header: 'Bill attached' }], rows,
        totals: ['Total', null, null, null, null, sum(rows, 5), null, null, null], chart: by.size ? { title: 'Waiting to be paid, by team', unit: '₹', labels: [...by.keys()], values: [...by.values()] } : undefined };
    } },
  { key: 'fin-advances', module: 'finance', title: 'Advances: given, accounted for and outstanding', about: 'Every advance given in the period: the amount, bills accepted against it, money returned, what is still with the person, and how many days it has been open.', filters: ['department', 'person'], allowed: (app, u) => managerOrAbove(app, u) || isAccounts(app, u),
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who({ ...c, people: isAccounts(app, c.viewer) ? null : c.people }, 'x.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; team: string; category: string; amount: number; status: string; paid_at: string; settled_at: string | null }>(`SELECT x.id, e.full_name AS name, d.name AS team, x.category, x.amount, x.status, x.paid_at, x.settled_at FROM expenses x JOIN employees e ON e.id = x.employee_id JOIN departments d ON d.id = e.department_id
        WHERE x.kind = 'advance' AND x.status IN ('paid', 'settled') AND date(x.paid_at, ${TZ}) BETWEEN ? AND ?${w} ORDER BY x.paid_at`, p)
        .map((r): Cell[] => { const st = advanceState(app, r.id); const end = r.settled_at ? new Date(r.settled_at).getTime() : Date.now();
          return [{ text: r.id, href: `/money/${r.id}` }, r.name, r.team, r.category, r.paid_at.slice(0, 10), Math.round(r.amount), Math.round(st.billed), Math.round(st.returned), Math.round(st.excessPaid), Math.round(st.balance), Math.max(0, Math.floor((end - new Date(r.paid_at).getTime()) / 86_400_000)), r.status === 'settled' ? 'Settled' : st.pendingBills ? 'Bills waiting for approval' : st.billed ? 'Partly accounted' : 'No bills yet']; });
      const out = new Map<string, number>(); for (const r of rows) if (Number(r[9]) > 0) out.set(String(r[1]), (out.get(String(r[1])) || 0) + Number(r[9]));
      const top = [...out.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
      return { columns: [{ header: 'Advance' }, { header: 'Person' }, { header: 'Team' }, { header: 'For' }, { header: 'Given on', fmt: 'date' }, { header: 'Given', fmt: 'money' }, { header: 'Bills accepted', fmt: 'money' }, { header: 'Returned', fmt: 'money' }, { header: 'Paid above advance', fmt: 'money' }, { header: 'Still with person', fmt: 'money' }, { header: 'Days open', fmt: 'int' }, { header: 'Status' }], rows,
        totals: ['Total', null, null, null, null, sum(rows, 5), sum(rows, 6), sum(rows, 7), sum(rows, 8), sum(rows, 9), null, null], chart: top.length ? { title: 'Advance money still with each person', unit: '₹', labels: top.map((t) => t[0]), values: top.map((t) => t[1]) } : undefined };
    } },
  { key: 'fin-cash-out', module: 'finance', title: 'Money paid out, month by month', about: 'For planning budgets: each month\'s reimbursements paid, advances given, unspent advance money returned, vendors paid and petty cash spent, the net cash that left, and the expense actually booked.', filters: ['department'], allowed: (app, u) => managerOrAbove(app, u) || isAccounts(app, u),
    run(app, c) {
      const p: Params = [c.from, c.to]; const dept = c.departmentId ? ' AND e.department_id = ?' : ''; if (c.departmentId) p.push(c.departmentId);
      const dept2 = dept.replace('e.department_id', 'COALESCE(x.department_id, e.department_id)');
      const got = new Map(app.db.all<{ m: string; type: string; d: number; cr: number }>(`SELECT substr(l.entry_date, 1, 7) AS m, l.type, SUM(l.debit) AS d, SUM(l.credit) AS cr FROM expense_ledger l JOIN employees e ON e.id = l.employee_id LEFT JOIN expenses x ON x.id = l.expense_id WHERE l.entry_date BETWEEN ? AND ?${dept2} GROUP BY 1, 2`, p).map((r) => [`${r.m}|${r.type}`, r]));
      const v = (m: string, t: string, side: 'd' | 'cr'): number => Math.round(got.get(`${m}|${t}`)?.[side] || 0);
      const rows = monthsBetween(c.from, c.to).map((m): Cell[] => { const paid = v(m, 'claim_paid', 'd') + v(m, 'excess_paid', 'd'); const adv = v(m, 'advance_paid', 'd'); const back = v(m, 'advance_returned', 'cr');
        const ven = v(m, 'vendor_paid', 'd'); const petty = v(m, 'petty_spend', 'cr');
        return [monthLabel(m), paid, adv, back, ven, petty, paid + adv - back + ven + petty, v(m, 'claim_approved', 'cr') + v(m, 'settlement_approved', 'cr') + v(m, 'vendor_bill', 'cr') + petty]; });
      return { columns: [{ header: 'Month' }, { header: 'Reimbursements paid', fmt: 'money' }, { header: 'Advances given', fmt: 'money' }, { header: 'Advance money returned', fmt: 'money' }, { header: 'Vendors paid', fmt: 'money' }, { header: 'Petty cash spent', fmt: 'money' }, { header: 'Net cash out', fmt: 'money' }, { header: 'Expense booked', fmt: 'money' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7)], chart: { title: 'Net cash out by month', unit: '₹', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Math.max(0, Number(r[6]))) },
        note: 'Net cash out is what left the bank or cash box. Expense booked is what was actually spent on the business; the two differ while advances are outstanding.' };
    } },
  { key: 'fin-gst-input', module: 'finance', title: 'GST on bills (input credit)', about: 'Bills in the period that carry a supplier GSTIN: supplier, GSTIN, bill number and date, value before tax, GST and total. For the accountant to claim input credit; only approved or paid bills are listed.', filters: ['department'], allowed: (app, u) => managerOrAbove(app, u) || isAccounts(app, u),
    run(app, c) {
      const p: Params = [c.from, c.to]; if (c.departmentId) p.push(c.departmentId);
      const KIND: Record<string, string> = { reimbursement: 'Reimbursement', settlement: 'Advance settlement', vendor: 'Vendor bill', petty: 'Petty cash' };
      const rows = app.db.all<{ id: string; kind: string; vendor: string; gstin: string; bill_no: string; day: string; amount: number; gst: number | null; category: string; who: string; docs: number }>(`SELECT x.id, x.kind, x.vendor_name AS vendor, x.vendor_gstin AS gstin, x.bill_no, COALESCE(x.expense_date, date(x.created_at, ${TZ})) AS day, x.amount, x.gst_amount AS gst, x.category, e.full_name AS who, (SELECT COUNT(*) FROM expense_docs dd WHERE dd.expense_id = x.id AND dd.kind = 'bill') AS docs
        FROM expenses x JOIN employees e ON e.id = x.employee_id WHERE x.vendor_gstin <> '' AND x.kind <> 'advance' AND x.status IN ('approved', 'paid') AND COALESCE(x.expense_date, date(x.created_at, ${TZ})) BETWEEN ? AND ?${c.departmentId ? ' AND COALESCE(x.department_id, e.department_id) = ?' : ''} ORDER BY day, x.id`, p)
        .map((r): Cell[] => [r.vendor || null, r.gstin, r.bill_no || null, r.day, Math.round((r.amount - (r.gst || 0)) * 100) / 100, r.gst || 0, r.amount, KIND[r.kind] || r.kind, isAccounts(app, c.viewer) ? { text: r.id, href: `/money/${r.id}` } : r.id, r.category, r.kind === 'vendor' || r.kind === 'petty' ? null : r.who, r.docs ? 'Yes' : 'No bill']);
      const by = new Map<string, number>(); for (const r of rows) by.set(String(r[0] || r[1]), (by.get(String(r[0] || r[1])) || 0) + Number(r[5]));
      const top = [...by.entries()].filter((t) => t[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 15);
      return { columns: [{ header: 'Supplier' }, { header: 'GSTIN' }, { header: 'Bill number' }, { header: 'Bill date', fmt: 'date' }, { header: 'Value before tax', fmt: 'money' }, { header: 'GST', fmt: 'money' }, { header: 'Total', fmt: 'money' }, { header: 'Kind' }, { header: 'Claim' }, { header: 'Category' }, { header: 'Claimed by' }, { header: 'Bill attached' }], rows,
        totals: ['Total', null, null, null, sum(rows, 4), sum(rows, 5), sum(rows, 6), null, null, null, null, null], chart: top.length ? { title: 'GST by supplier', unit: '₹', labels: top.map((t) => t[0]), values: top.map((t) => t[1]) } : undefined,
        note: 'The split between CGST, SGST and IGST is not recorded here; it is on the bill, which is attached to each claim. Check each bill before claiming credit.' };
    } },
  { key: 'fin-purchases', module: 'finance', title: 'Purchases by supplier', about: 'Materials planned, ordered and received in the period, supplier by supplier.', filters: [], allowed: (app, u) => atLeast(app.db, u, 'procurement', 'view'),
    run(app, c) {
      const today = localDateString(new Date());
      const rows = app.db.all<{ s: string; n: number; cost: number; rec: number; pend: number; late: number }>(`SELECT COALESCE(NULLIF(i.supplier, ''), 'Supplier not set') AS s, COUNT(*) AS n, COALESCE(SUM(i.est_cost), 0) AS cost, SUM(CASE WHEN i.status = 'received' THEN 1 ELSE 0 END) AS rec, SUM(CASE WHEN i.status != 'received' THEN 1 ELSE 0 END) AS pend,
        SUM(CASE WHEN (i.status = 'received' AND i.expected_at IS NOT NULL AND date(i.received_at) > date(i.expected_at)) OR (i.status != 'received' AND COALESCE(i.expected_at, i.needed_by) < ?) THEN 1 ELSE 0 END) AS late FROM procurement_items i WHERE ${ld('i.created_at')} BETWEEN ? AND ? GROUP BY 1 ORDER BY cost DESC`, [today, c.from, c.to]).map((r): Cell[] => [r.s, r.n, Math.round(r.cost), r.rec, r.pend, r.late]);
      return { columns: [{ header: 'Supplier' }, { header: 'Items', fmt: 'int' }, { header: 'Estimated cost', fmt: 'money' }, { header: 'Received', fmt: 'int' }, { header: 'Not yet received', fmt: 'int' }, { header: 'Late', fmt: 'int' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5)] };
    } },
  { key: 'fin-budget', module: 'finance', title: 'Budget against spend', about: 'This financial year, department by department: the budget, what has been spent, and what is waiting for approval.', filters: [], noRange: true, allowed: (app, u) => atLeast(app.db, u, 'budgets', 'view') && managerOrAbove(app, u),
    run(app) {
      const fy = fiscalYear(new Date()); const rows = budgets(app, fy).map((b): Cell[] => [b.department, Math.round(b.amount), Math.round(b.spent), Math.round(b.committed), Math.round(b.remaining), b.pct]);
      return { columns: [{ header: 'Department' }, { header: 'Budget', fmt: 'money' }, { header: 'Spent', fmt: 'money' }, { header: 'Waiting for approval', fmt: 'money' }, { header: 'Left', fmt: 'money' }, { header: 'Used', fmt: 'pct' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), pct(sum(rows, 2), sum(rows, 1))], note: `Financial year ${fy}.`,
        chart: { title: 'Spent by department', unit: '₹', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[2])) } };
    } },

  // ===== Attendance and leave =====
  { key: 'att-summary', module: 'attendance', title: 'Attendance summary', about: 'For each person in the months covered: days present, on leave, absent without leave, and late. Uses whole months.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const months = monthsBetween(c.from, c.to).slice(-6); const p: Params = []; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const emps = app.db.all<Employee & { dept: string }>(`SELECT e.*, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive'${w} ORDER BY e.full_name LIMIT 1500`, p);
      const rows = emps.map((e): Cell[] => { let present = 0, leave = 0, absent = 0, late = 0, working = 0; for (const m of months) { const s = monthSheet(app, e, m); present += s.present; leave += s.leave; absent += s.absent; late += s.late; working += s.workingDays; } return [link(e.full_name, `/attendance?employee=${e.id}&month=${months[months.length - 1]}`), e.dept, working, r1(present), r1(leave), absent, late, pct(present + leave, working)]; });
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Working days', fmt: 'int' }, { header: 'Present', fmt: 'num' }, { header: 'On leave', fmt: 'num' }, { header: 'Absent without leave', fmt: 'int' }, { header: 'Late arrivals', fmt: 'int' }, { header: 'Attendance', fmt: 'pct' }], rows: rows.sort((a, b) => Number(b[5]) - Number(a[5])),
        totals: ['Total', null, sum(rows, 2), r1(sum(rows, 3)), r1(sum(rows, 4)), sum(rows, 5), sum(rows, 6), pct(sum(rows, 3) + sum(rows, 4), sum(rows, 2))], note: `Months covered: ${months.map(monthLabel).join(', ')}. Working days still to come in the current month count as not yet present.` };
    } },
  { key: 'att-late', module: 'attendance', title: 'Late arrivals', about: 'People who arrived late in the period, how often, by how much, and how many of those days were cut to a half day.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const grace = attendanceRules(app).lateGraceMinutes; const p: Params = [grace, c.from, c.to]; const w = who(c, 'a.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; dept: string; n: number; avg: number; mx: number; half: number }>(`SELECT e.id, e.full_name AS name, d.name AS dept, COUNT(*) AS n, AVG(a.minutes_late) AS avg, MAX(a.minutes_late) AS mx, SUM(CASE WHEN a.penalty = 'late_over_allowance' THEN 1 ELSE 0 END) AS half FROM attendance a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id WHERE a.minutes_late > ? AND a.date BETWEEN ? AND ?${w} GROUP BY e.id ORDER BY n DESC`, p)
        .map((r): Cell[] => [link(r.name, `/attendance?employee=${r.id}`), r.dept, r.n, Math.round(r.avg), r.mx, r.half]);
      const by = new Map<string, number>(); for (const r of rows) by.set(String(r[1]), (by.get(String(r[1])) || 0) + Number(r[2]));
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Late arrivals', fmt: 'int' }, { header: 'Average minutes late', fmt: 'int' }, { header: 'Most minutes late', fmt: 'int' }, { header: 'Cut to a half day', fmt: 'int' }], rows, totals: ['Total', null, sum(rows, 2), null, null, sum(rows, 5)], note: `Late means more than ${grace} minutes after the shift starts.`,
        chart: { title: 'Late arrivals by department', labels: [...by.keys()], values: [...by.values()] } };
    } },
  { key: 'att-leave', module: 'attendance', title: 'Leave taken and balance', about: 'Approved leave that starts in the period, by type, with what each person has left this financial year.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      if (c.to >= leavePolicy(app).startsOn) {
        // Under the leave policy: what was taken in the period by type, and what each person has left today.
        const p2: Params = []; const w2 = who(c, 'e.id', p2, { deptVia: 'e.department_id' }); const from = c.from < leavePolicy(app).startsOn ? leavePolicy(app).startsOn : c.from; const asOf = localDateString(new Date()) < from ? from : localDateString(new Date()) > c.to ? c.to : localDateString(new Date());
        const emps2 = app.db.all<Employee & { dept: string }>(`SELECT e.*, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive'${w2} ORDER BY e.full_name LIMIT 1500`, p2);
        const took = app.db.all<{ employee_id: string; type: string; days: number; lwp: number; flagged: number }>("SELECT employee_id, type, SUM(days - lwp_days) AS days, SUM(lwp_days) AS lwp, SUM(CASE WHEN flags <> '' AND flags <> 'medical' THEN 1 ELSE 0 END) AS flagged FROM leave_requests WHERE status = 'approved' AND from_date BETWEEN ? AND ? GROUP BY employee_id, type", [from, c.to]);
        const g = (id: string, t: string): number => took.find((r) => r.employee_id === id && r.type === t)?.days || 0;
        const rows2 = emps2.map((e): Cell[] => { const b = leaveBalances(app, e, asOf); const mine = took.filter((r) => r.employee_id === e.id); const unpaid = g(e.id, 'LWP') + mine.reduce((n, r) => n + (r.type === 'LWP' ? 0 : r.lwp), 0);
          return [link(e.full_name, `/leave?person=${e.id}&year=${asOf.slice(0, 4)}`), e.dept, g(e.id, 'EL'), g(e.id, 'SLCL'), unpaid, g(e.id, 'ML'), g(e.id, 'WFH'), mine.reduce((n, r) => n + r.flagged, 0), Math.max(0, b.find((x) => x.type === 'EL')!.left), Math.max(0, b.find((x) => x.type === 'SLCL')!.left)]; });
        return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: `${leaveTypeLabel('EL')} taken`, fmt: 'num' }, { header: 'Sick or casual taken', fmt: 'num' }, { header: 'Days without pay', fmt: 'num' }, { header: 'Maternity', fmt: 'num' }, { header: 'Work-from-home days', fmt: 'num' }, { header: 'Requests marked as exceptions', fmt: 'int' }, { header: 'Earned leave left', fmt: 'num' }, { header: 'Sick or casual left', fmt: 'num' }], rows: rows2,
          totals: ['Total', null, sum(rows2, 2), sum(rows2, 3), sum(rows2, 4), sum(rows2, 5), sum(rows2, 6), sum(rows2, 7), sum(rows2, 8), sum(rows2, 9)], note: `Under the leave policy, from ${from}. Balances are as of ${asOf}. Earned leave left at 31 December is paid out (My leave, Year end).` };
      }
      const types = lists.allItems('hr.leaveTypes'); const fyStart = `${new Date().getUTCMonth() >= 3 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() - 1}-04-01`;
      const p: Params = []; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const emps = app.db.all<{ id: string; name: string; dept: string }>(`SELECT e.id, e.full_name AS name, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active'${w} ORDER BY e.full_name LIMIT 1500`, p);
      const taken = app.db.all<{ employee_id: string; type: string; days: number }>("SELECT employee_id, type, SUM(days) AS days FROM leave_requests WHERE status = 'approved' AND from_date BETWEEN ? AND ? GROUP BY employee_id, type", [c.from, c.to]);
      const year = app.db.all<{ employee_id: string; type: string; days: number }>("SELECT employee_id, type, SUM(days) AS days FROM leave_requests WHERE status = 'approved' AND from_date >= ? GROUP BY employee_id, type", [fyStart]);
      const get = (rows: { employee_id: string; type: string; days: number }[], id: string, t: string): number => rows.find((r) => r.employee_id === id && r.type === t)?.days || 0;
      const rows = emps.map((e): Cell[] => { const t = types.map((x) => get(taken, e.id, x.value)); const left = types.filter((x) => x.active).reduce((n, x) => n + Math.max(0, (x.n ?? 0) - get(year, e.id, x.value)), 0); return [link(e.name, `/people/${e.id}`), e.dept, ...t, t.reduce((a, b) => a + b, 0), left]; }).filter((r) => c.personId || c.departmentId || Number(r[2 + types.length]) > 0 || emps.length <= 60);
      const tot = 2 + types.length;
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, ...types.map((t): Column => ({ header: `${t.label} taken`, fmt: 'num' })), { header: 'Total taken', fmt: 'num' }, { header: 'Days left this year', fmt: 'num' }], rows: rows.sort((a, b) => Number(b[tot]) - Number(a[tot])), totals: ['Total', null, ...types.map((_, i) => sum(rows, 2 + i)), sum(rows, tot), null] };
    } },
  { key: 'hr-leaving', module: 'attendance', title: 'Staff leaving rate', about: 'People who joined and left each month, and the leaving rate against the headcount at the start of the month.', filters: ['department'], allowed: (app, u) => can(app.db, u, 'people.admin'),
    run(app, c) {
      const all = app.db.all<{ id: string; join_date: string | null; left_on: string | null; status: string; department_id: string }>('SELECT id, join_date, left_on, status, department_id FROM employees').filter((e) => !c.departmentId || e.department_id === c.departmentId);
      const undated = all.filter((e) => e.status !== 'active' && !e.left_on).length; const known = all.filter((e) => e.status === 'active' || e.left_on);
      const rows = monthsBetween(c.from, c.to).map((m): Cell[] => { const start = `${m}-01`;
        const head = known.filter((e) => (!e.join_date || e.join_date < start) && (!e.left_on || e.left_on >= start)).length;
        const joined = known.filter((e) => (e.join_date || '').slice(0, 7) === m).length; const left = known.filter((e) => (e.left_on || '').slice(0, 7) === m && e.left_on! <= localDateString(new Date())).length;
        return [monthLabel(m), head, joined, left, pct(left, head)]; });
      const firstHead = Number(rows[0]?.[1] || 0);
      return { columns: [{ header: 'Month' }, { header: 'Headcount at start', fmt: 'int' }, { header: 'Joined', fmt: 'int' }, { header: 'Left', fmt: 'int' }, { header: 'Leaving rate', fmt: 'pct' }], rows,
        totals: ['Whole period', firstHead, sum(rows, 2), sum(rows, 3), pct(sum(rows, 3), firstHead)], chart: { title: 'People who left, by month', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[3])) },
        note: undated ? `${undated} ${undated === 1 ? 'person is' : 'people are'} marked inactive with no last working day recorded, so ${undated === 1 ? 'is' : 'are'} not counted here. Open each in People, choose Edit and fill in the last working day.` : 'Counted from the last working day recorded on each person.' };
    } },
  { key: 'att-miss-punch', module: 'attendance', title: 'Miss-punch requests against accepted', about: 'Correction requests raised in the period, person by person: how many were accepted, declined or are still waiting, and the share accepted.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'r.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; dept: string; n: number; ok: number; dec: number; wait: number }>(`SELECT e.id, e.full_name AS name, d.name AS dept, COUNT(*) AS n, SUM(CASE WHEN r.status = 'approved' THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN r.status = 'declined' THEN 1 ELSE 0 END) AS dec, SUM(CASE WHEN r.status IN ('pending','validated') THEN 1 ELSE 0 END) AS wait FROM attendance_regularisations r JOIN employees e ON e.id = r.employee_id JOIN departments d ON d.id = e.department_id WHERE r.date BETWEEN ? AND ?${w} GROUP BY e.id ORDER BY n DESC`, p)
        .map((r): Cell[] => [link(r.name, `/attendance/miss-punch?employee=${r.id}`), r.dept, r.n, r.ok, r.dec, r.wait, pct(r.ok, r.ok + r.dec)]);
      const byDept = new Map<string, number>(); for (const r of rows) byDept.set(String(r[1]), (byDept.get(String(r[1])) || 0) + Number(r[2]));
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Requests', fmt: 'int' }, { header: 'Accepted', fmt: 'int' }, { header: 'Declined', fmt: 'int' }, { header: 'Waiting', fmt: 'int' }, { header: 'Accepted of those decided', fmt: 'pct' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), pct(sum(rows, 3), sum(rows, 3) + sum(rows, 4))], chart: { title: 'Requests by department', labels: [...byDept.keys()], values: [...byDept.values()] }, note: 'Every request with its reason is in "Miss-punch requests: every request".' };
    } },

  // ===== Attendance, leave and pay: reports for management =====
  { key: 'att-onsite-remote', module: 'attendance', title: 'Onsite and remote working', about: 'For each person in the period: days worked in an office, days worked remotely, and how many remote days had work from home approved.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'a.employee_id', p);
      const wfh = new Map<string, Set<string>>(); for (const r of app.db.all<{ employee_id: string; from_date: string; to_date: string }>("SELECT employee_id, from_date, to_date FROM leave_requests WHERE type = 'WFH' AND status = 'approved' AND from_date <= ? AND to_date >= ?", [c.to, c.from])) { const set = wfh.get(r.employee_id) || new Set<string>(); for (let d = r.from_date; d <= r.to_date; d = localDateString(addDays(new Date(`${d}T06:30:00Z`), 1))) set.add(d); wfh.set(r.employee_id, set); }
      const days = app.db.all<{ id: string; name: string; dept: string; date: string; mode: string; source: string }>(`SELECT e.id, e.full_name AS name, d.name AS dept, a.date, a.work_mode AS mode, a.source FROM attendance a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id WHERE a.check_in IS NOT NULL AND a.date BETWEEN ? AND ?${w} ORDER BY e.full_name`, p);
      const by = new Map<string, { name: string; dept: string; all: number; on: number; rem: number; none: number; ok: number }>();
      for (const r of days) { const x = by.get(r.id) || { name: r.name, dept: r.dept, all: 0, on: 0, rem: 0, none: 0, ok: 0 }; x.all++; const m = r.mode || (r.source === 'machine' ? 'onsite' : ''); if (m === 'onsite') x.on++; else if (m === 'remote') { x.rem++; if (wfh.get(r.id)?.has(r.date)) x.ok++; } else x.none++; by.set(r.id, x); }
      const rows = [...by.entries()].map(([id, x]): Cell[] => [link(x.name, `/attendance?employee=${id}`), x.dept, x.all, x.on, x.rem, x.ok, x.rem - x.ok, x.none, pct(x.rem, x.on + x.rem)]).sort((a, b) => Number(b[4]) - Number(a[4]));
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Days punched', fmt: 'int' }, { header: 'Work onsite', fmt: 'int' }, { header: 'Remote', fmt: 'int' }, { header: 'Remote with work from home approved', fmt: 'int' }, { header: 'Remote without it', fmt: 'int' }, { header: 'Place not recorded', fmt: 'int' }, { header: 'Share remote', fmt: 'pct' }], rows,
        totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), pct(sum(rows, 4), sum(rows, 3) + sum(rows, 4))], chart: { title: 'Days onsite and remote', labels: ['Work onsite', 'Remote', 'Not recorded'], values: [sum(rows, 3), sum(rows, 4), sum(rows, 7)] },
        note: 'Onsite means the punch was inside an office fence, or on the office machine. Remote means outside every fence. Field teams are remote on visit days by design. "Not recorded" is a punch from before office locations were set, or one made without a position.' };
    } },
  { key: 'att-remote-days', module: 'attendance', title: 'Remote punches, day by day', about: 'Every punch made outside the office in the period, with how far from the nearest office it was and whether work from home was approved.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'a.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; dept: string; date: string; check_in: string; d: number | null; photo: string; ok: number }>(`SELECT e.id, e.full_name AS name, d.name AS dept, a.date, a.check_in, a.in_dist AS d, a.in_photo AS photo,
        (SELECT COUNT(*) FROM leave_requests l WHERE l.employee_id = a.employee_id AND l.type = 'WFH' AND l.status = 'approved' AND l.from_date <= a.date AND l.to_date >= a.date) AS ok
        FROM attendance a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id WHERE a.work_mode = 'remote' AND a.date BETWEEN ? AND ?${w} ORDER BY a.date DESC, e.full_name LIMIT 3000`, p)
        .map((r): Cell[] => [r.date, link(r.name, `/attendance?employee=${r.id}&month=${r.date.slice(0, 7)}`), r.dept, new Date(r.check_in).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }), r.d == null ? null : Math.round(r.d / 100) / 10, r.ok ? 'Approved' : 'No', r.photo ? 'Yes' : 'No']);
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'In' }, { header: 'Km from nearest office', fmt: 'num' }, { header: 'Work from home' }, { header: 'Photo kept' }], rows, note: 'Open the person to see the photo and the place of each punch.' };
    } },
  { key: 'att-register', module: 'attendance', title: 'Attendance register, day by day', about: 'One line for each person and working day in the period: in, out, hours, status, where they worked and minutes late. Covers up to 62 days.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const from = c.from < localDateString(addDays(new Date(`${c.to}T06:30:00Z`), -61)) ? localDateString(addDays(new Date(`${c.to}T06:30:00Z`), -61)) : c.from; const p: Params = []; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const emps = app.db.all<Employee & { dept: string }>(`SELECT e.*, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive'${w} ORDER BY e.full_name LIMIT 400`, p);
      const rows: Cell[][] = []; const hm = (t: string | null): string | null => (t ? new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) : null);
      for (const e of emps) for (const m of monthsBetween(from, c.to)) for (const r of monthSheet(app, e, m).rows) { if (r.date < from || r.date > c.to || !r.working || !r.status) continue; if (rows.length >= 6000) break;
        rows.push([r.date, link(e.full_name, `/attendance?employee=${e.id}&month=${m}`), e.dept, hm(r.checkIn), hm(r.checkOut), r.checkIn && r.checkOut ? Math.round((new Date(r.checkOut).getTime() - new Date(r.checkIn).getTime()) / 360_000) / 10 : null, r.status === 'present' ? (r.dayValue <= 0 ? 'Not counted' : r.dayValue < 1 ? 'Half day' : 'Present') : r.status.charAt(0).toUpperCase() + r.status.slice(1), r.mode === 'onsite' ? 'Onsite' : r.mode === 'remote' ? 'Remote' : null, r.late || null]); }
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'In' }, { header: 'Out' }, { header: 'Hours', fmt: 'num' }, { header: 'Status' }, { header: 'Where' }, { header: 'Minutes late', fmt: 'int' }], rows: rows.sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String((a[1] as { text: string }).text).localeCompare(String((b[1] as { text: string }).text))),
        note: `${rows.length >= 6000 ? 'Only the first 6,000 lines are shown; choose a department or a shorter period. ' : ''}${from !== c.from ? `Shown from ${from}: this report covers at most 62 days. ` : ''}Download it to work on it in Excel.` };
    } },
  { key: 'att-first-task', module: 'attendance', title: 'From check-in to first task', about: 'One line for each person and day in the period: when they checked in (on the biometric device or in LoyalFlow), when they started their first task, the minutes in between, and how the rest of the day divided into tasks, breaks and time on nothing recorded. Covers up to 62 days.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const from = c.from < localDateString(addDays(new Date(`${c.to}T06:30:00Z`), -61)) ? localDateString(addDays(new Date(`${c.to}T06:30:00Z`), -61)) : c.from; const p: Params = [from, c.to]; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const rows = app.db.all<{ date: string; id: string; name: string; dept: string; check_in: string; check_out: string | null; source: string; first: string | null; work: number; brk: number; items: number }>(`SELECT a.date, e.id, e.full_name AS name, d.name AS dept, a.check_in, a.check_out, a.source, a.break_seconds AS door,
          (SELECT MIN(w.started_at) FROM work_sessions w WHERE w.employee_id = a.employee_id AND w.kind = 'work' AND ${ld('w.started_at')} = a.date) AS first,
          COALESCE((SELECT SUM(w.seconds) FROM work_sessions w WHERE w.employee_id = a.employee_id AND w.kind = 'work' AND ${ld('w.started_at')} = a.date), 0) AS work,
          COALESCE((SELECT SUM(w.seconds) FROM work_sessions w WHERE w.employee_id = a.employee_id AND w.kind = 'break' AND ${ld('w.started_at')} = a.date), 0) + a.break_seconds AS brk,
          (SELECT COUNT(DISTINCT w.entity_type || ':' || w.entity_id) FROM work_sessions w WHERE w.employee_id = a.employee_id AND w.kind = 'work' AND ${ld('w.started_at')} = a.date) AS items
        FROM attendance a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id
        WHERE a.date BETWEEN ? AND ? AND a.check_in IS NOT NULL AND e.functional_role <> 'executive'${w} ORDER BY a.date DESC, e.full_name LIMIT 6000`, p);
      const hm = (t: string | null): string | null => (t ? new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }) : null);
      const gaps: number[] = []; let none = 0;
      const out = rows.map((r): Cell[] => {
        const gap = r.first ? Math.max(0, Math.round((Date.parse(r.first) - Date.parse(r.check_in)) / 60000)) : null; if (gap === null) none++; else gaps.push(gap);
        const atWork = r.check_out ? Math.max(0, (Date.parse(r.check_out) - Date.parse(r.check_in)) / 3600000) : null;
        return [r.date, link(r.name, `/tasks/team?day=${r.date}`), r.dept, hm(r.check_in), r.source === 'machine' ? 'Biometric device' : 'LoyalFlow', r.first ? hm(r.first) : 'No task started', gap, r1(atWork), r1(r.work / 3600), r1(r.brk / 3600), atWork === null ? null : r1(Math.max(0, atWork - r.work / 3600 - r.brk / 3600)), r.items];
      });
      const avg = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null;
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Checked in' }, { header: 'Punched on' }, { header: 'First task started' }, { header: 'Minutes before first task', fmt: 'int' }, { header: 'Hours at work', fmt: 'num' }, { header: 'Hours on tasks', fmt: 'num' }, { header: 'Hours out on breaks', fmt: 'num' }, { header: 'Hours on nothing recorded', fmt: 'num' }, { header: 'Items worked on', fmt: 'int' }], rows: out,
        totals: [`${rows.length} days`, null, null, null, null, none ? `${none} with no task` : null, avg, null, r1(rows.reduce((a, r) => a + r.work, 0) / 3600), r1(rows.reduce((a, r) => a + r.brk, 0) / 3600), null, null],
        note: `${avg === null ? '' : `On average ${avg} minutes pass between checking in and starting the first task. `}"Hours at work" and "Hours on nothing recorded" are shown once the person has checked out. Breaks are the time between going out through the Exit door and coming back in through the Entry door. A task is counted from the moment the person presses Start on it in My work. For how long each task took, open the report "Time spent on each task".${from !== c.from ? ` Shown from ${from}: this report covers at most 62 days.` : ''}` };
    } },
  { key: 'att-breaks', module: 'attendance', title: 'Breaks through the door', about: 'One line for each person and day with at least one break: how many times they went out, the total time out, the longest break, and how far that is over the minutes allowed for lunch. A break is the time between a punch on the Exit door and the next punch on the Entry door. Covers up to 62 days.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const from = c.from < localDateString(addDays(new Date(`${c.to}T06:30:00Z`), -61)) ? localDateString(addDays(new Date(`${c.to}T06:30:00Z`), -61)) : c.from; const p: Params = [from, c.to]; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const lunch = attendanceRules(app).lunchMinutes; const hm = (t: string): string => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
      const days = app.db.all<{ date: string; id: string; name: string; dept: string; n: number; secs: number }>(`SELECT a.date, e.id, e.full_name AS name, d.name AS dept, a.break_count AS n, a.break_seconds AS secs FROM attendance a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id
        WHERE a.date BETWEEN ? AND ? AND a.break_count > 0 AND e.functional_role <> 'executive'${w} ORDER BY a.date DESC, e.full_name LIMIT 6000`, p);
      const rows = days.map((r): Cell[] => { const bs = doorDay(app, r.id, r.date)?.breaks || []; const longest = bs.reduce((n, b) => Math.max(n, b.seconds), 0); const over = lunch ? Math.max(0, Math.round(r.secs / 60) - lunch) : null;
        return [r.date, link(r.name, `/attendance?employee=${r.id}&month=${r.date.slice(0, 7)}`), r.dept, r.n, Math.round(r.secs / 60), Math.round(longest / 60), over || null, bs.map((b) => `${hm(b.out)} to ${hm(b.back)}`).join(', ')]; });
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Times out', fmt: 'int' }, { header: 'Minutes out', fmt: 'int' }, { header: 'Longest break (minutes)', fmt: 'int' }, { header: `Minutes over the ${lunch} allowed`, fmt: 'int' }, { header: 'Out and back' }], rows,
        totals: [`${rows.length} days`, null, null, sum(rows, 3), sum(rows, 4), null, sum(rows, 6), null],
        note: `Breaks are read from the doors: the Exit device and the Entry device, set under Attendance, Punching machine. The ${lunch} minutes allowed is the lunch time in the attendance rules. This report only shows the time; it changes nobody's pay or attendance.${from !== c.from ? ` Shown from ${from}: this report covers at most 62 days.` : ''}` };
    } },
  { key: 'att-absent', module: 'attendance', title: 'Absent without leave', about: 'Working days in the period with no punch and no approved leave, person by person, with the dates.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const p: Params = []; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      const emps = app.db.all<Employee & { dept: string }>(`SELECT e.*, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive'${w} ORDER BY e.full_name LIMIT 1500`, p);
      const rows = emps.map((e): Cell[] => { const dates: string[] = []; for (const m of monthsBetween(c.from, c.to).slice(-6)) for (const r of monthSheet(app, e, m).rows) if (r.status === 'absent' && r.date >= c.from && r.date <= c.to && (!e.join_date || r.date >= e.join_date)) dates.push(r.date); return [link(e.full_name, `/attendance?employee=${e.id}`), e.dept, dates.length, dates.slice(0, 12).map((d) => d.slice(5)).join(', ') + (dates.length > 12 ? ' …' : '')]; }).filter((r) => Number(r[2]) > 0).sort((a, b) => Number(b[2]) - Number(a[2]));
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Days absent', fmt: 'int' }, { header: 'Dates (month-day)' }], rows, totals: ['Total', null, sum(rows, 2), null], note: 'A day with a missed punch shows here until a miss-punch request is approved. Under the leave policy these days are without pay.' };
    } },
  { key: 'att-violations', module: 'attendance', title: 'Late-coming violations and warnings', about: 'Under the attendance policy: late arrivals, how many were excused, violations, half days for being over the limit, and the last warning on record.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'a.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; dept: string; late: number; viol: number; half: number; short: number; last: string | null }>(`SELECT e.id, e.full_name AS name, d.name AS dept, SUM(CASE WHEN a.minutes_late > 0 THEN 1 ELSE 0 END) AS late, SUM(CASE WHEN a.penalty IN ('late_violation', 'very_late') THEN 1 ELSE 0 END) AS viol, SUM(CASE WHEN a.penalty IN ('very_late', 'late_over_allowance') THEN 1 ELSE 0 END) AS half, SUM(CASE WHEN a.penalty IN ('short_day', 'short_hours', 'left_early') THEN 1 ELSE 0 END) AS short,
        (SELECT x.kind || ' on ' || x.issued_on FROM attendance_actions x WHERE x.employee_id = e.id ORDER BY x.issued_on DESC, x.id DESC LIMIT 1) AS last
        FROM attendance a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id WHERE a.date BETWEEN ? AND ?${w} GROUP BY e.id HAVING late > 0 OR short > 0 ORDER BY viol DESC, late DESC`, p)
        .map((r): Cell[] => [link(r.name, `/attendance?employee=${r.id}`), r.dept, r.late, r.late - r.viol, r.viol, r.half, r.short, r.last ? r.last.replace('warning1', 'Warning 1').replace('warning2', 'Warning 2').replace('dap', 'Two-week plan') : null]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Late arrivals', fmt: 'int' }, { header: 'Excused', fmt: 'int' }, { header: 'Violations', fmt: 'int' }, { header: 'Half days for lateness', fmt: 'int' }, { header: 'Short days', fmt: 'int' }, { header: 'Last step on record' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), null], note: 'Violations are counted from the start of the attendance policy. Steps are recorded under Attendance, Late coming and warnings.' };
    } },
  { key: 'att-miss-punch-log', module: 'attendance', title: 'Miss-punch requests: every request', about: 'Each correction request in the period with its reason, who checked it, the decision and how many days it took.', filters: ['department', 'person'], allowed: attendanceAllowed,
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'r.employee_id', p);
      const rows = app.db.all<{ id: string; name: string; dept: string; date: string; kind: string; reason: string; status: string; stage: string; v: string | null; h: string | null; created_at: string; decided_at: string | null }>(`SELECT e.id, e.full_name AS name, d.name AS dept, r.date, r.kind, r.reason, r.status, r.declined_stage AS stage, v.full_name AS v, h.full_name AS h, r.created_at, r.decided_at
        FROM attendance_regularisations r JOIN employees e ON e.id = r.employee_id JOIN departments d ON d.id = e.department_id LEFT JOIN employees v ON v.id = r.validated_by LEFT JOIN employees h ON h.id = r.decided_by WHERE r.date BETWEEN ? AND ?${w} ORDER BY r.date DESC LIMIT 3000`, p)
        .map((r): Cell[] => [r.date, link(r.name, `/attendance/miss-punch?employee=${r.id}`), r.dept, r.kind === 'in' ? 'In' : r.kind === 'out' ? 'Out' : 'In and out', r.reason, r.status === 'approved' ? 'Accepted' : r.status === 'declined' ? (r.stage === 'hr' ? 'Declined by HR' : 'Declined by team lead') : r.status === 'validated' ? 'With HR' : 'With team lead', r.v, r.h, r.decided_at ? Math.max(0, Math.round((new Date(r.decided_at).getTime() - new Date(r.created_at).getTime()) / 8_640_000) / 10) : null]);
      return { columns: [{ header: 'Date missed', fmt: 'date' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Punch' }, { header: 'Reason' }, { header: 'Decision' }, { header: 'Checked by' }, { header: 'Decided by' }, { header: 'Days to decide', fmt: 'num' }], rows };
    } },
  { key: 'hr-headcount', module: 'attendance', title: 'Headcount by department', about: 'People in each department today: how many are on probation, and how many joined or left in the period.', filters: [], allowed: (app, u) => can(app.db, u, 'people.admin') || can(app.db, u, 'attendance.manage'),
    run(app, c) {
      const today = localDateString(new Date()); const months = leavePolicy(app).probationMonths;
      const all = app.db.all<{ dept: string; status: string; join_date: string | null; probation_until: string | null; left_on: string | null }>('SELECT d.name AS dept, e.status, e.join_date, e.probation_until, e.left_on FROM employees e JOIN departments d ON d.id = e.department_id');
      const onProb = (e: { join_date: string | null; probation_until: string | null }): boolean => { if (e.probation_until) return e.probation_until >= today; if (!e.join_date) return false; const d = new Date(`${e.join_date}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10) > today; };
      const depts = [...new Set(all.map((e) => e.dept))].sort();
      const rows = depts.map((d): Cell[] => { const x = all.filter((e) => e.dept === d); const act = x.filter((e) => e.status === 'active'); return [d, act.length, act.filter(onProb).length, x.filter((e) => e.join_date && e.join_date >= c.from && e.join_date <= c.to).length, x.filter((e) => e.left_on && e.left_on >= c.from && e.left_on <= c.to && e.left_on <= today).length]; });
      return { columns: [{ header: 'Department' }, { header: 'People now', fmt: 'int' }, { header: 'On probation', fmt: 'int' }, { header: 'Joined in the period', fmt: 'int' }, { header: 'Left in the period', fmt: 'int' }], rows, totals: ['Company', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4)], chart: { title: 'People by department', labels: depts, values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hr-policy-acks', module: 'attendance', title: 'Policies: who has accepted', about: 'For each published policy, how many people have pressed "I have read and understood" for the version in force, and who has not.', filters: ['department'], noRange: true, allowed: (app, u) => can(app.db, u, 'attendance.manage') || can(app.db, u, 'people.admin'),
    run(app, c) {
      const pols = app.db.all<{ id: string; title: string; version: string }>('SELECT id, title, version FROM policies WHERE active = 1 ORDER BY title'); const rows: Cell[][] = [];
      for (const pol of pols) { const people = app.db.all<{ id: string; name: string; dept: string; did: string; at: string | null; version: string | null }>("SELECT e.id, e.full_name AS name, d.name AS dept, e.department_id AS did, a.at, a.version FROM employees e JOIN departments d ON d.id = e.department_id LEFT JOIN policy_acks a ON a.employee_id = e.id AND a.policy_id = ? WHERE e.status = 'active' ORDER BY d.name, e.full_name", [pol.id]).filter((e) => !c.departmentId || e.did === c.departmentId);
        for (const e of people) { const ok = !!e.at && (e.version || '') === pol.version; rows.push([link(pol.title, `/policies/${pol.id}`), pol.version, e.name, e.dept, ok ? 'Accepted' : e.at ? 'Accepted an older version' : 'Not yet', ok ? e.at!.slice(0, 10) : null]); } }
      const done = rows.filter((r) => r[4] === 'Accepted').length;
      return { columns: [{ header: 'Policy', fmt: 'link' }, { header: 'Version' }, { header: 'Person' }, { header: 'Department' }, { header: 'Status' }, { header: 'Accepted on', fmt: 'date' }], rows: rows.sort((a, b) => String(b[4]).localeCompare(String(a[4]))), note: pols.length ? `${done} of ${rows.length} acceptances are in.` : 'No policy has been published yet. HR adds one under Policies.' };
    } },
  { key: 'perf-summary', module: 'attendance', title: 'Performance summary by person', about: 'For each person in the period: attendance, late arrivals, tasks finished and overdue, checklists done on time, and the latest appraisal rating. A summary to start a conversation, not a score.', filters: ['department', 'person'], allowed: (app, u) => can(app.db, u, 'attendance.manage') || scopeFor(app.db, u).level !== 'self',
    run(app, c) {
      const months = monthsBetween(c.from, c.to).slice(-6); const p: Params = []; const w = who(c, 'e.id', p, { deptVia: 'e.department_id' });
      // Software Development is reported as a team (delivery health), never person by person.
      const emps = app.db.all<Employee & { dept: string }>(`SELECT e.*, d.name AS dept FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active' AND e.functional_role <> 'executive' AND d.code NOT IN ('DEV', 'QA')${w} ORDER BY e.full_name LIMIT 800`, p);
      const one = (sql: string, params: Params): number => app.db.get<{ n: number }>(sql, params)?.n || 0; const nowIso = new Date().toISOString();
      const rows = emps.map((e): Cell[] => { let present = 0, leave = 0, working = 0, late = 0; for (const m of months) { const s = monthSheet(app, e, m); present += s.present; leave += s.leave; working += s.rows.filter((r) => r.working && r.date <= localDateString(new Date())).length; late += s.late; }
        const done = one(`SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ? AND kind = 'task' AND status = 'done' AND ${ld('updated_at')} BETWEEN ? AND ?`, [e.id, c.from, c.to]); const overdue = one("SELECT COUNT(*) AS n FROM tasks WHERE assignee_id = ? AND kind = 'task' AND status IN ('open', 'in_progress') AND due_at IS NOT NULL AND due_at < ?", [e.id, nowIso]);
        const sops = app.db.get<{ n: number; ok: number }>("SELECT COUNT(*) AS n, SUM(CASE WHEN completed_at IS NOT NULL AND completed_at <= due_at THEN 1 ELSE 0 END) AS ok FROM sop_instances WHERE assignee_id = ? AND date BETWEEN ? AND ?", [e.id, c.from, c.to]);
        const rating = app.db.get<{ r: number | null }>("SELECT final_rating AS r FROM appraisals WHERE employee_id = ? AND final_rating IS NOT NULL ORDER BY rowid DESC LIMIT 1", [e.id])?.r ?? null;
        return [link(e.full_name, `/people/${e.id}`), e.dept, pct(present + leave, working), late, done, overdue, sops?.n ? pct(sops.ok || 0, sops.n) : null, rating]; });
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Attendance', fmt: 'pct' }, { header: 'Late arrivals', fmt: 'int' }, { header: 'Tasks finished', fmt: 'int' }, { header: 'Tasks overdue now', fmt: 'int' }, { header: 'Checklists on time', fmt: 'pct' }, { header: 'Latest appraisal rating', fmt: 'num' }], rows,
        note: 'Listed by name, not ranked. Sales, support and production results are in their own reports and on each person\'s targets. Software Development and QA are reported as a team under Development, not person by person. An empty cell means nothing was recorded, not zero.' };
    } },
  { key: 'pay-attendance', module: 'attendance', title: 'Attendance and pay', about: 'From the payroll run of each month in the period: working days, days present, paid leave, days without pay, gross pay, deductions and net pay for each person.', filters: ['department', 'person'], allowed: payAllowed,
    run(app, c) {
      const ms = monthsBetween(c.from, c.to); const p: Params = [ms[0], ms[ms.length - 1]]; const w = who({ ...c, people: null }, 's.employee_id', p);
      const rows = app.db.all<{ id: string; sid: string; name: string; dept: string; month: string; wd: number; pd: number; pl: number; lop: number; gross: number; ded: number; net: number; st: string }>(`SELECT e.id, s.id AS sid, e.full_name AS name, d.name AS dept, s.month, s.working_days AS wd, s.present_days AS pd, s.paid_leave_days AS pl, s.lop_days AS lop, s.gross, s.total_deductions AS ded, s.net, r.status AS st
        FROM payslips s JOIN payroll_runs r ON r.id = s.run_id JOIN employees e ON e.id = s.employee_id JOIN departments d ON d.id = e.department_id WHERE s.month BETWEEN ? AND ?${w} ORDER BY s.month DESC, e.full_name LIMIT 5000`, p)
        .map((r): Cell[] => [monthLabel(r.month), link(r.name, `/payroll/slip/${r.sid}`), r.dept, r.wd, r.pd, r.pl, r.lop, r.gross, r.ded, r.net, r.st === 'paid' ? 'Paid' : r.st === 'approved' ? 'Approved' : 'Draft']);
      const have = new Set(rows.map((r) => String(r[0]))); const missing = ms.map(monthLabel).filter((m) => !have.has(m));
      return { columns: [{ header: 'Month' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Working days', fmt: 'num' }, { header: 'Present', fmt: 'num' }, { header: 'Paid leave', fmt: 'num' }, { header: 'Without pay', fmt: 'num' }, { header: 'Gross', fmt: 'money' }, { header: 'Deductions', fmt: 'money' }, { header: 'Net pay', fmt: 'money' }, { header: 'Run' }], rows,
        totals: ['Total', null, null, null, r1(sum(rows, 4)), r1(sum(rows, 5)), r1(sum(rows, 6)), sum(rows, 7), sum(rows, 8), sum(rows, 9), null], note: missing.length ? `No payroll run exists for ${missing.join(', ')}, so ${missing.length === 1 ? 'that month is' : 'those months are'} not shown. Runs are made under Payroll.` : 'Figures are from the payroll runs as they stand. Click a name to open the salary slip.' };
    } },
  { key: 'pay-pf', module: 'attendance', title: 'Attendance and PF', about: 'From the payroll run of each month: payable days, basic pay for the month, provident fund by employee and employer, pension, ESI and professional tax.', filters: ['department', 'person'], allowed: payAllowed,
    run(app, c) {
      const ms = monthsBetween(c.from, c.to); const p: Params = [ms[0], ms[ms.length - 1]]; const w = who({ ...c, people: null }, 's.employee_id', p); const j = (t: string): Record<string, number> => { try { return JSON.parse(t) as Record<string, number>; } catch { return {}; } };
      const rows = app.db.all<{ sid: string; name: string; dept: string; month: string; wd: number; lop: number; earnings: string; deductions: string; employer: string }>(`SELECT s.id AS sid, e.full_name AS name, d.name AS dept, s.month, s.working_days AS wd, s.lop_days AS lop, s.earnings, s.deductions, s.employer FROM payslips s JOIN employees e ON e.id = s.employee_id JOIN departments d ON d.id = e.department_id WHERE s.month BETWEEN ? AND ?${w} ORDER BY s.month DESC, e.full_name LIMIT 5000`, p)
        .map((r): Cell[] => { const e = j(r.earnings), d = j(r.deductions), m = j(r.employer); return [monthLabel(r.month), link(r.name, `/payroll/slip/${r.sid}`), r.dept, r1(r.wd - r.lop), e.Basic || 0, d['Provident fund'] || 0, m['PF (employer)'] || 0, m['Pension (EPS)'] || 0, d.ESI || 0, m['ESI (employer)'] || 0, d['Professional tax'] || 0]; });
      return { columns: [{ header: 'Month' }, { header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Payable days', fmt: 'num' }, { header: 'Basic for the month', fmt: 'money' }, { header: 'PF: employee', fmt: 'money' }, { header: 'PF: employer', fmt: 'money' }, { header: 'Pension (EPS)', fmt: 'money' }, { header: 'ESI: employee', fmt: 'money' }, { header: 'ESI: employer', fmt: 'money' }, { header: 'Professional tax', fmt: 'money' }], rows,
        totals: ['Total', null, null, null, sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), sum(rows, 8), sum(rows, 9), sum(rows, 10)], note: 'From the payroll runs. The rates behind these figures must be confirmed by your Chartered Accountant before they are used for a filing (Settings, Statutory). UAN and ESI numbers are not kept in LoyalFlow yet, so add them before uploading to the PF or ESI portal.' };
    } },
  { key: 'pay-slips', module: 'attendance', title: 'Salary slips', about: 'Every salary slip in the period, with net pay and whether the run is paid. Click a name to open or print the slip.', filters: ['department', 'person'], allowed: payAllowed,
    run(app, c) {
      const ms = monthsBetween(c.from, c.to); const p: Params = [ms[0], ms[ms.length - 1]]; const w = who({ ...c, people: null }, 's.employee_id', p);
      const rows = app.db.all<{ sid: string; name: string; dept: string; desig: string; month: string; gross: number; net: number; st: string }>(`SELECT s.id AS sid, e.full_name AS name, d.name AS dept, e.designation AS desig, s.month, s.gross, s.net, r.status AS st FROM payslips s JOIN payroll_runs r ON r.id = s.run_id JOIN employees e ON e.id = s.employee_id JOIN departments d ON d.id = e.department_id WHERE s.month BETWEEN ? AND ?${w} ORDER BY s.month DESC, e.full_name LIMIT 5000`, p)
        .map((r): Cell[] => [monthLabel(r.month), link(r.name, `/payroll/slip/${r.sid}`), r.desig, r.dept, r.gross, r.net, r.st === 'paid' ? 'Paid' : r.st === 'approved' ? 'Approved, not paid yet' : 'Draft']);
      return { columns: [{ header: 'Month' }, { header: 'Person', fmt: 'link' }, { header: 'Designation' }, { header: 'Department' }, { header: 'Gross', fmt: 'money' }, { header: 'Net pay', fmt: 'money' }, { header: 'Status' }], rows, totals: ['Total', null, null, null, sum(rows, 4), sum(rows, 5), null], note: 'Each person also sees their own slips under Payroll.' };
    } },

  // ===== Hiring =====
  { key: 'hire-time', module: 'hiring', title: 'Time to hire', about: 'People who accepted an offer or were hired in the period: days from application to offer accepted.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const rows = app.db.all<{ id: string; name: string; role: string; src: string | null; rec: string; acc: string; days: number; joined: string | null }>(`SELECT a.id, cd.full_name AS name, q.title AS role, upper(substr(a.source, 1, 1)) || substr(a.source, 2) AS src, date(a.received_at) AS rec, ${ld('o.responded_at')} AS acc, CAST(julianday(o.responded_at) - julianday(a.received_at) AS INTEGER) AS days, o.joining_date AS joined
        FROM offers o JOIN applications a ON a.id = o.application_id JOIN candidates cd ON cd.id = a.candidate_id JOIN requisitions q ON q.id = a.requisition_id WHERE o.status = 'accepted' AND ${ld('o.responded_at')} BETWEEN ? AND ? ORDER BY o.responded_at DESC`, [c.from, c.to]);
      const avg = rows.length ? Math.round(rows.reduce((n, r) => n + r.days, 0) / rows.length) : null;
      return { columns: [{ header: 'Candidate', fmt: 'link' }, { header: 'Vacancy' }, { header: 'Source' }, { header: 'Applied', fmt: 'date' }, { header: 'Accepted', fmt: 'date' }, { header: 'Days', fmt: 'int' }, { header: 'Joining', fmt: 'date' }], rows: rows.map((r): Cell[] => [link(r.name, `/hire/app/${r.id}`), r.role, r.src, r.rec, r.acc, r.days, r.joined]), totals: ['Average', null, null, null, null, avg, null] };
    } },
  { key: 'hire-sources', module: 'hiring', title: 'Candidates by source', about: 'Applications received in the period by where the candidate came from, and how far they went.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const i = (s: string): number => (HIRE_STAGES as readonly string[]).indexOf(s);
      const apps = app.db.all<{ src: string; stage: string; status: string; outcome: string | null; offer: number }>(`SELECT COALESCE(NULLIF(upper(substr(a.source, 1, 1)) || substr(a.source, 2), ''), 'Not recorded') AS src, a.stage, a.status, a.outcome, (SELECT COUNT(*) FROM offers o WHERE o.application_id = a.id AND o.status IN ('issued','accepted','declined','expired')) AS offer FROM applications a WHERE date(a.received_at) BETWEEN ? AND ?`, [c.from, c.to]);
      const by = new Map<string, typeof apps>(); for (const a of apps) by.set(a.src, [...(by.get(a.src) || []), a]);
      const rows = [...by.entries()].map(([src, l]): Cell[] => { const hired = l.filter((a) => i(a.stage) >= i('onboarding')).length; return [src, l.length, l.filter((a) => i(a.stage) >= i('interview')).length, l.filter((a) => a.offer > 0).length, hired, pct(hired, l.length)]; }).sort((a, b) => Number(b[1]) - Number(a[1]));
      return { columns: [{ header: 'Source' }, { header: 'Applications', fmt: 'int' }, { header: 'Reached interview', fmt: 'int' }, { header: 'Offered', fmt: 'int' }, { header: 'Accepted or hired', fmt: 'int' }, { header: 'Hired of applied', fmt: 'pct' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), pct(sum(rows, 4), sum(rows, 1))],
        chart: { title: 'Applications by source', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hire-funnel', module: 'hiring', title: 'Where candidates drop off', about: 'Applications received in the period: how many reached each stage, and how many were closed at that stage.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const apps = app.db.all<{ stage: string; status: string }>('SELECT stage, status FROM applications WHERE date(received_at) BETWEEN ? AND ?', [c.from, c.to]); let prev = apps.length;
      const rows = HIRE_STAGES.map((s, i): Cell[] => { const n = apps.filter((a) => (HIRE_STAGES as readonly string[]).indexOf(a.stage) >= i).length; const closedHere = apps.filter((a) => a.stage === s && a.status === 'closed').length; const row: Cell[] = [HIRE_LABEL[s], n, i === 0 ? null : pct(n, prev), closedHere, apps.filter((a) => a.stage === s && a.status !== 'closed').length]; prev = n; return row; });
      return { columns: [{ header: 'Stage' }, { header: 'Reached', fmt: 'int' }, { header: 'Of the stage before', fmt: 'pct' }, { header: 'Closed at this stage', fmt: 'int' }, { header: 'Here now', fmt: 'int' }], rows, note: `${apps.length} applications were received in the period.`,
        chart: { title: 'Candidates reaching each stage', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hire-offers', module: 'hiring', title: 'Offers', about: 'Offers issued in the period by vacancy, and what became of them.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const rows = app.db.all<{ role: string; n: number; acc: number; dec: number; exp: number; can: number; open: number }>(`SELECT q.title AS role, COUNT(*) AS n, SUM(CASE WHEN o.status = 'accepted' THEN 1 ELSE 0 END) AS acc, SUM(CASE WHEN o.status = 'declined' THEN 1 ELSE 0 END) AS dec, SUM(CASE WHEN o.status = 'expired' THEN 1 ELSE 0 END) AS exp, SUM(CASE WHEN o.status = 'cancelled' THEN 1 ELSE 0 END) AS can, SUM(CASE WHEN o.status = 'issued' THEN 1 ELSE 0 END) AS open
        FROM offers o JOIN applications a ON a.id = o.application_id JOIN requisitions q ON q.id = a.requisition_id WHERE o.issued_at IS NOT NULL AND ${ld('o.issued_at')} BETWEEN ? AND ? GROUP BY q.id ORDER BY n DESC`, [c.from, c.to]).map((r): Cell[] => [r.role, r.n, r.acc, r.dec, r.exp, r.can, r.open, pct(r.acc, r.acc + r.dec + r.exp)]);
      return { columns: [{ header: 'Vacancy' }, { header: 'Issued', fmt: 'int' }, { header: 'Accepted', fmt: 'int' }, { header: 'Declined', fmt: 'int' }, { header: 'Expired', fmt: 'int' }, { header: 'Cancelled', fmt: 'int' }, { header: 'Waiting', fmt: 'int' }, { header: 'Accepted of answered', fmt: 'pct' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), pct(sum(rows, 2), sum(rows, 2) + sum(rows, 3) + sum(rows, 4))] };
    } },

  { key: 'hire-source-stage', module: 'hiring', title: 'Source by stage', about: 'Applications received in the period: for each source, where those candidates stand today, stage by stage.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const apps = app.db.all<{ src: string; stage: string; status: string; outcome: string | null }>(`SELECT COALESCE(NULLIF(upper(substr(a.source, 1, 1)) || substr(a.source, 2), ''), 'Not recorded') AS src, a.stage, a.status, a.outcome FROM applications a WHERE ${ld('a.received_at')} BETWEEN ? AND ?`, [c.from, c.to]);
      const srcs = [...new Set(apps.map((a) => a.src))];
      const rows = srcs.map((s): Cell[] => { const l = apps.filter((a) => a.src === s); const live = l.filter((a) => a.status !== 'closed');
        return [s, l.length, ...HIRE_STAGES.map((st) => live.filter((a) => a.stage === st).length), l.filter((a) => a.status === 'closed' && a.outcome !== 'hired').length, pct(l.filter((a) => a.stage === 'hired' || a.outcome === 'hired').length, l.length)]; }).sort((a, b) => Number(b[1]) - Number(a[1]));
      const n = HIRE_STAGES.length;
      return { columns: [{ header: 'Source' }, { header: 'Applications', fmt: 'int' }, ...HIRE_STAGES.map((st) => ({ header: HIRE_LABEL[st], fmt: 'int' as const })), { header: 'Closed, not hired', fmt: 'int' }, { header: 'Hired of applied', fmt: 'pct' }], rows,
        totals: ['Total', sum(rows, 1), ...HIRE_STAGES.map((_s, i) => sum(rows, 2 + i)), sum(rows, 2 + n), pct(apps.filter((a) => a.stage === 'hired' || a.outcome === 'hired').length, apps.length)],
        note: 'Stage columns count candidates still in play. A candidate who was closed is counted under “Closed, not hired”.', chart: { title: 'Applications by source', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hire-aging', module: 'hiring', title: 'Waiting time and overdue', about: 'Every candidate in play today: how long they have been in their stage, the time limit for that stage, and how far over it they are.', filters: [], noRange: true, allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app) {
      const limits = new Map(app.db.all<{ stage: string; days: number }>('SELECT stage, days FROM hire_stage_limits').map((r) => [r.stage, r.days]));
      const DEF: Record<string, number> = { applied: 2, screening: 3, assessment: 5, interview: 7, decision: 3, offer: 7, onboarding: 14 };
      const list = app.db.all<{ id: string; name: string; role: string; src: string; stage: string; since: string; days: number; owner: string | null; status: string }>(`SELECT a.id, cd.full_name AS name, q.title AS role, upper(substr(a.source, 1, 1)) || substr(a.source, 2) AS src, a.stage, a.stage_since AS since, CAST(julianday('now') - julianday(a.stage_since) AS INTEGER) AS days, e.full_name AS owner, a.status
        FROM applications a JOIN candidates cd ON cd.id = a.candidate_id JOIN requisitions q ON q.id = a.requisition_id LEFT JOIN employees e ON e.id = a.owner_id WHERE a.status IN ('active','on_hold') AND a.stage <> 'hired'`);
      const rows = list.map((r): Cell[] => { const lim = limits.get(r.stage) ?? DEF[r.stage] ?? 7; const over = r.status === 'active' && lim ? Math.max(0, r.days - lim) : 0; return [link(r.name, `/hire/app/${r.id}`), r.role, HIRE_LABEL[r.stage] || r.stage, r.status === 'on_hold' ? 'On hold' : 'Active', r.since.slice(0, 10), r.days, lim || null, over, r.owner, r.src]; })
        .sort((a, b) => Number(b[7]) - Number(a[7]) || Number(b[5]) - Number(a[5]));
      const overN = rows.filter((r) => Number(r[7]) > 0).length;
      const byStage = HIRE_STAGES.filter((s) => s !== 'hired').map((s) => rows.filter((r) => r[2] === HIRE_LABEL[s] && Number(r[7]) > 0).length);
      return { columns: [{ header: 'Candidate', fmt: 'link' }, { header: 'Vacancy' }, { header: 'Stage' }, { header: 'Status' }, { header: 'In stage since', fmt: 'date' }, { header: 'Days in stage', fmt: 'int' }, { header: 'Limit (days)', fmt: 'int' }, { header: 'Days over', fmt: 'int' }, { header: 'With' }, { header: 'Source' }], rows,
        totals: [`${overN} over the limit`, null, null, null, null, rows.length ? Math.round(sum(rows, 5) / rows.length) : null, null, sum(rows, 7), null, null], note: 'Candidates on hold are listed but never counted as over the limit. Limits are set in Hiring, Overdue.',
        chart: { title: 'Over the limit, by stage', labels: HIRE_STAGES.filter((s) => s !== 'hired').map((s) => HIRE_LABEL[s]), values: byStage } };
    } },
  { key: 'hire-stage-time', module: 'hiring', title: 'Days spent in each stage', about: 'For applications received in the period: how long candidates stayed in each stage before moving on or being closed.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const ev = app.db.all<{ id: string; from_stage: string | null; to_stage: string | null; at: string; received: string; kind: string }>(`SELECT a.id, ev.from_stage, ev.to_stage, ev.at, a.received_at AS received, ev.kind FROM application_events ev JOIN applications a ON a.id = ev.application_id
        WHERE ${ld('a.received_at')} BETWEEN ? AND ? AND (ev.from_stage IS NOT NULL OR ev.to_stage IS NOT NULL) ORDER BY ev.application_id, ev.at, ev.id`, [c.from, c.to]);
      const spent = new Map<string, number[]>(); const enter = new Map<string, { stage: string; at: string }>();
      for (const e of ev) {
        const cur = enter.get(e.id);
        if (cur && e.from_stage && cur.stage === e.from_stage && e.to_stage !== e.from_stage) { const d = (new Date(e.at).getTime() - new Date(cur.at).getTime()) / 86_400_000; spent.set(cur.stage, [...(spent.get(cur.stage) || []), d]); }
        if (e.to_stage) enter.set(e.id, { stage: e.to_stage, at: e.at }); else if (e.kind === 'closed') enter.delete(e.id);
      }
      const med = (l: number[]): number | null => { if (!l.length) return null; const s = [...l].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)] * 10) / 10; };
      const rows = HIRE_STAGES.filter((s) => s !== 'hired').map((s): Cell[] => { const l = spent.get(s) || []; return [HIRE_LABEL[s], l.length, l.length ? Math.round((l.reduce((a, b) => a + b, 0) / l.length) * 10) / 10 : null, med(l), l.length ? Math.round(Math.max(...l) * 10) / 10 : null]; });
      return { columns: [{ header: 'Stage' }, { header: 'Candidates who left it', fmt: 'int' }, { header: 'Average days', fmt: 'num' }, { header: 'Middle value (days)', fmt: 'num' }, { header: 'Longest (days)', fmt: 'num' }], rows,
        note: 'Counts a candidate once for each time they left a stage, forward or by being closed. People still in a stage are in the “Waiting time and overdue” report.', chart: { title: 'Average days in each stage', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[2] || 0)) } };
    } },
  { key: 'hire-vacancies', module: 'hiring', title: 'Vacancy summary', about: 'Each vacancy that was open at some point in the period: applications, interviews, offers, people hired and how long it has been open.', filters: ['department'], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const p: Params = [c.to, c.from]; if (c.departmentId) p.push(c.departmentId);
      const rows = app.db.all<{ id: string; title: string; dept: string | null; status: string; positions: number; opened: string; closed: string | null; apps: number; link: number; live: number; ivs: number; offers: number; hired: number; rec: string | null }>(`SELECT q.id, q.title, d.name AS dept, q.status, q.positions, date(COALESCE(q.approved_at, q.created_at)) AS opened, date(q.closed_at) AS closed, e.full_name AS rec,
          (SELECT COUNT(*) FROM applications a WHERE a.requisition_id = q.id) AS apps, (SELECT COUNT(*) FROM applications a WHERE a.requisition_id = q.id AND a.source = 'Apply link') AS link,
          (SELECT COUNT(*) FROM applications a WHERE a.requisition_id = q.id AND a.status <> 'closed') AS live, (SELECT COUNT(*) FROM interviews i JOIN applications a ON a.id = i.application_id WHERE a.requisition_id = q.id AND i.status = 'completed') AS ivs,
          (SELECT COUNT(*) FROM offers o JOIN applications a ON a.id = o.application_id WHERE a.requisition_id = q.id AND o.issued_at IS NOT NULL) AS offers, (SELECT COUNT(*) FROM applications a WHERE a.requisition_id = q.id AND (a.stage = 'hired' OR a.outcome = 'hired')) AS hired
        FROM requisitions q LEFT JOIN departments d ON d.id = q.department_id LEFT JOIN employees e ON e.id = q.recruiter_id
        WHERE q.status <> 'draft' AND date(COALESCE(q.approved_at, q.created_at)) <= ? AND (q.closed_at IS NULL OR date(q.closed_at) >= ?) ${c.departmentId ? 'AND q.department_id = ?' : ''} ORDER BY opened DESC`, p)
        .map((r): Cell[] => { const end = r.closed || c.to; const open = Math.max(0, Math.round((new Date(end).getTime() - new Date(r.opened).getTime()) / 86_400_000)); return [link(r.title, `/hire/req/${r.id}`), r.dept, r.status.charAt(0).toUpperCase() + r.status.slice(1), r.positions, r.hired, r.apps, r.link, r.live, r.ivs, r.offers, open, r.rec]; });
      return { columns: [{ header: 'Vacancy', fmt: 'link' }, { header: 'Department' }, { header: 'Status' }, { header: 'Positions', fmt: 'int' }, { header: 'Hired', fmt: 'int' }, { header: 'Applications', fmt: 'int' }, { header: 'Through Apply link', fmt: 'int' }, { header: 'In play', fmt: 'int' }, { header: 'Interviews held', fmt: 'int' }, { header: 'Offers', fmt: 'int' }, { header: 'Days open', fmt: 'int' }, { header: 'Recruiter' }], rows,
        totals: ['Total', null, null, sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), sum(rows, 8), sum(rows, 9), rows.length ? Math.round(sum(rows, 10) / rows.length) : null, null],
        chart: { title: 'Applications per vacancy', labels: rows.slice(0, 12).map((r) => (r[0] as { text: string }).text), values: rows.slice(0, 12).map((r) => Number(r[5])) } };
    } },
  { key: 'hire-interviewers', module: 'hiring', title: 'Interviews by interviewer', about: 'Interviews that took place in the period: how many each person sat on, and whether their scorecards came in.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const rows = app.db.all<{ name: string; n: number; done: number; noshow: number; upcoming: number; cards: number; avg: number | null; hrs: number | null; yes: number }>(`SELECT e.full_name AS name, COUNT(*) AS n, SUM(CASE WHEN i.status = 'completed' THEN 1 ELSE 0 END) AS done, SUM(CASE WHEN i.status = 'no_show' THEN 1 ELSE 0 END) AS noshow, SUM(CASE WHEN i.status = 'scheduled' THEN 1 ELSE 0 END) AS upcoming,
          SUM(CASE WHEN s.submitted_at IS NOT NULL THEN 1 ELSE 0 END) AS cards, AVG(CASE WHEN s.submitted_at IS NOT NULL THEN s.overall END) AS avg, AVG(CASE WHEN s.submitted_at IS NOT NULL THEN (julianday(s.submitted_at) - julianday(i.ends_at)) * 24 END) AS hrs,
          SUM(CASE WHEN s.submitted_at IS NOT NULL AND s.recommendation IN ('strong_yes','yes','hire','strong_hire') THEN 1 ELSE 0 END) AS yes
        FROM interview_panel p JOIN interviews i ON i.id = p.interview_id JOIN employees e ON e.id = p.interviewer_id LEFT JOIN scorecards s ON s.interview_id = i.id AND s.interviewer_id = p.interviewer_id
        WHERE i.status <> 'cancelled' AND ${ld('i.starts_at')} BETWEEN ? AND ? GROUP BY p.interviewer_id ORDER BY n DESC`, [c.from, c.to])
        .map((r): Cell[] => [r.name, r.n, r.done, r.noshow, r.upcoming, r.cards, Math.max(0, r.done - r.cards), r.avg === null ? null : Math.round(r.avg * 10) / 10, pct(r.yes, r.cards), r.hrs === null ? null : Math.max(0, Math.round(r.hrs))]);
      return { columns: [{ header: 'Interviewer' }, { header: 'Interviews', fmt: 'int' }, { header: 'Held', fmt: 'int' }, { header: 'Candidate did not come', fmt: 'int' }, { header: 'Still to come', fmt: 'int' }, { header: 'Scorecards in', fmt: 'int' }, { header: 'Scorecards owed', fmt: 'int' }, { header: 'Average score', fmt: 'num' }, { header: 'Said yes', fmt: 'pct' }, { header: 'Hours to write scorecard', fmt: 'int' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), null, null, null], chart: { title: 'Interviews per interviewer', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hire-recruiters', module: 'hiring', title: 'Work by recruiter', about: 'Applications received in the period by the person looking after them: how many are still in play, hired, closed, and over the time limit today.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const limits = new Map(app.db.all<{ stage: string; days: number }>('SELECT stage, days FROM hire_stage_limits').map((r) => [r.stage, r.days])); const DEF: Record<string, number> = { applied: 2, screening: 3, assessment: 5, interview: 7, decision: 3, offer: 7, onboarding: 14 };
      const apps = app.db.all<{ owner: string; stage: string; status: string; outcome: string | null; days: number }>(`SELECT COALESCE(e.full_name, 'Nobody yet') AS owner, a.stage, a.status, a.outcome, CAST(julianday('now') - julianday(a.stage_since) AS INTEGER) AS days FROM applications a LEFT JOIN employees e ON e.id = a.owner_id WHERE ${ld('a.received_at')} BETWEEN ? AND ?`, [c.from, c.to]);
      const rows = [...new Set(apps.map((a) => a.owner))].map((o): Cell[] => { const l = apps.filter((a) => a.owner === o); const hired = l.filter((a) => a.stage === 'hired' || a.outcome === 'hired').length; const live = l.filter((a) => a.status !== 'closed' && a.stage !== 'hired');
        const over = live.filter((a) => a.status === 'active' && (limits.get(a.stage) ?? DEF[a.stage] ?? 7) > 0 && a.days > (limits.get(a.stage) ?? DEF[a.stage] ?? 7)).length;
        return [o, l.length, live.length, over, l.filter((a) => (HIRE_STAGES as readonly string[]).indexOf(a.stage) >= (HIRE_STAGES as readonly string[]).indexOf('interview')).length, hired, l.filter((a) => a.status === 'closed' && a.outcome !== 'hired').length, pct(hired, l.length)]; }).sort((a, b) => Number(b[1]) - Number(a[1]));
      return { columns: [{ header: 'Looked after by' }, { header: 'Applications', fmt: 'int' }, { header: 'In play', fmt: 'int' }, { header: 'Over the limit today', fmt: 'int' }, { header: 'Reached interview', fmt: 'int' }, { header: 'Hired', fmt: 'int' }, { header: 'Closed, not hired', fmt: 'int' }, { header: 'Hired of applied', fmt: 'pct' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), pct(sum(rows, 5), sum(rows, 1))], chart: { title: 'Applications by recruiter', labels: rows.map((r) => String(r[0])), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hire-closed', module: 'hiring', title: 'Why candidates were closed', about: 'Applications closed in the period without a hire: the outcome, the stage they had reached, and the reason written down.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const OUT: Record<string, string> = { rejected: 'Rejected', withdrawn: 'Withdrawn', no_show: 'No show', offer_declined: 'Offer declined', declined_offer: 'Offer declined', offer_expired: 'Offer expired', duplicate: 'Duplicate record' };
      const list = app.db.all<{ id: string; name: string; role: string; src: string; stage: string; outcome: string; reason: string; at: string; by: string | null; days: number }>(`SELECT a.id, cd.full_name AS name, q.title AS role, upper(substr(a.source, 1, 1)) || substr(a.source, 2) AS src, a.stage, a.outcome, a.outcome_reason AS reason, ${ld('a.decision_at')} AS at, e.full_name AS by, CAST(julianday(a.decision_at) - julianday(a.received_at) AS INTEGER) AS days
        FROM applications a JOIN candidates cd ON cd.id = a.candidate_id JOIN requisitions q ON q.id = a.requisition_id LEFT JOIN employees e ON e.id = a.decision_by WHERE a.status = 'closed' AND COALESCE(a.outcome, '') <> 'hired' AND a.decision_at IS NOT NULL AND ${ld('a.decision_at')} BETWEEN ? AND ? ORDER BY a.decision_at DESC`, [c.from, c.to]);
      const rows = list.map((r): Cell[] => [link(r.name, `/hire/app/${r.id}`), r.role, OUT[r.outcome] || r.outcome, HIRE_LABEL[r.stage] || r.stage, r.reason, r.at, r.days, r.by, r.src]);
      const kinds = [...new Set(list.map((r) => OUT[r.outcome] || r.outcome))];
      return { columns: [{ header: 'Candidate', fmt: 'link' }, { header: 'Vacancy' }, { header: 'Outcome' }, { header: 'Stage reached' }, { header: 'Reason' }, { header: 'Closed on', fmt: 'date' }, { header: 'Days after applying', fmt: 'int' }, { header: 'Closed by' }, { header: 'Source' }], rows,
        totals: [`${rows.length} closed`, null, null, null, null, null, rows.length ? Math.round(sum(rows, 6) / rows.length) : null, null, null], chart: { title: 'Closed applications by outcome', labels: kinds, values: kinds.map((k) => rows.filter((r) => r[2] === k).length) } };
    } },
  { key: 'hire-weekly', module: 'hiring', title: 'Applications week by week', about: 'Applications received each week in the period, how many came through the public Apply link, and how far that week’s candidates have gone.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const apps = app.db.all<{ d: string; src: string; stage: string; outcome: string | null }>(`SELECT ${ld('a.received_at')} AS d, upper(substr(a.source, 1, 1)) || substr(a.source, 2) AS src, a.stage, a.outcome FROM applications a WHERE ${ld('a.received_at')} BETWEEN ? AND ? ORDER BY a.received_at`, [c.from, c.to]);
      const monday = (d: string): string => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
      const idx = (s: string): number => (HIRE_STAGES as readonly string[]).indexOf(s);
      const rows = [...new Set(apps.map((a) => monday(a.d)))].map((w): Cell[] => { const l = apps.filter((a) => monday(a.d) === w); const hired = l.filter((a) => a.stage === 'hired' || a.outcome === 'hired').length;
        return [w, l.length, l.filter((a) => a.src === 'Apply link').length, l.filter((a) => /referr/i.test(a.src)).length, l.filter((a) => idx(a.stage) >= idx('interview')).length, l.filter((a) => idx(a.stage) >= idx('offer')).length, hired]; });
      return { columns: [{ header: 'Week starting', fmt: 'date' }, { header: 'Applications', fmt: 'int' }, { header: 'Through Apply link', fmt: 'int' }, { header: 'Referred', fmt: 'int' }, { header: 'Reached interview', fmt: 'int' }, { header: 'Reached offer', fmt: 'int' }, { header: 'Hired', fmt: 'int' }], rows,
        totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6)], chart: { title: 'Applications per week', labels: rows.map((r) => String(r[0]).slice(5)), values: rows.map((r) => Number(r[1])) } };
    } },
  { key: 'hire-messages', module: 'hiring', title: 'Messages to candidates', about: 'Every message sent or prepared for a candidate in the period, by template, with the result.', filters: [], allowed: (app, u) => can(app.db, u, 'hire.manage'),
    run(app, c) {
      const ST: Record<string, string> = { accepted: 'Emailed', manual: 'Sent by HR from own mail', failed: 'Failed', uncertain: 'Not confirmed', not_sent: 'Not sent' };
      const rows = app.db.all<{ id: string; name: string; role: string; kind: string; tname: string | null; subject: string; state: string; at: string; by: string | null }>(`SELECT a.id, cd.full_name AS name, q.title AS role, m.kind, t.name AS tname, m.subject, m.state, ${ld('m.at')} AS at, e.full_name AS by
        FROM hire_messages m JOIN applications a ON a.id = m.application_id JOIN candidates cd ON cd.id = a.candidate_id JOIN requisitions q ON q.id = a.requisition_id LEFT JOIN hire_templates t ON t.key = m.kind LEFT JOIN employees e ON e.id = m.actor_id
        WHERE ${ld('m.at')} BETWEEN ? AND ? ORDER BY m.at DESC`, [c.from, c.to]).map((r): Cell[] => [r.at, link(r.name, `/hire/app/${r.id}`), r.role, r.tname || r.kind.replace(/_/g, ' '), r.subject, ST[r.state] || r.state, r.by]);
      const kinds = [...new Set(rows.map((r) => String(r[3])))];
      return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Candidate', fmt: 'link' }, { header: 'Vacancy' }, { header: 'Message' }, { header: 'Subject' }, { header: 'Result' }, { header: 'Sent by' }], rows, totals: [`${rows.length} messages`, null, null, null, null, `${rows.filter((r) => r[5] === 'Failed').length} failed`, null],
        chart: { title: 'Messages by kind', labels: kinds, values: kinds.map((k) => rows.filter((r) => r[3] === k).length) } };
    } },

  // ===== Appraisals =====
  { key: 'appr-ratings', module: 'appraisals', title: 'Ratings by department', about: 'Final ratings on appraisals whose cycle ends in the period, department by department.', filters: ['department'], allowed: (app, u) => can(app.db, u, 'appraisals.manage'),
    run(app, c) {
      const p: Params = [c.from, c.to]; if (c.departmentId) p.push(c.departmentId);
      const all = app.db.all<{ dept: string; r: number | null }>(`SELECT d.name AS dept, COALESCE(a.final_rating, a.manager_rating) AS r FROM appraisals a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id LEFT JOIN appraisal_cycles cy ON cy.id = a.cycle_id WHERE COALESCE(cy.period_to, a.due_date, date(a.created_at)) BETWEEN ? AND ?${c.departmentId ? ' AND e.department_id = ?' : ''}`, p);
      const depts = [...new Set(all.map((a) => a.dept))].sort();
      const rows = depts.map((d): Cell[] => { const l = all.filter((a) => a.dept === d); const rated = l.filter((a) => a.r != null); return [d, l.length, ...RATINGS.map((r) => rated.filter((a) => a.r === r.value).length), l.length - rated.length, rated.length ? r1(rated.reduce((n, a) => n + (a.r as number), 0) / rated.length) : null]; });
      return { columns: [{ header: 'Department' }, { header: 'Appraisals', fmt: 'int' }, ...RATINGS.map((r): Column => ({ header: `${r.value} · ${r.label}`, fmt: 'int' })), { header: 'Not rated yet', fmt: 'int' }, { header: 'Average', fmt: 'num' }], rows, totals: ['Total', sum(rows, 1), ...RATINGS.map((_, i) => sum(rows, 2 + i)), sum(rows, 2 + RATINGS.length), null] };
    } },
  { key: 'appr-increments', module: 'appraisals', title: 'Increments', about: 'Increments decided in the period, person by person.', filters: ['department', 'person'], allowed: (app, u) => can(app.db, u, 'appraisals.manage'),
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who({ ...c, people: null }, 'a.employee_id', p);
      const rows = app.db.all<{ id: string; eid: string; name: string; dept: string; rating: number | null; pct: number | null; amt: number | null; status: string; at: string | null }>(`SELECT a.id, e.id AS eid, e.full_name AS name, d.name AS dept, a.final_rating AS rating, a.increment_pct AS pct, a.increment_amount AS amt, a.status, ${ld('a.approved_at')} AS at FROM appraisals a JOIN employees e ON e.id = a.employee_id JOIN departments d ON d.id = e.department_id WHERE a.increment_pct IS NOT NULL AND ${ld('COALESCE(a.approved_at, a.updated_at)')} BETWEEN ? AND ?${w} ORDER BY a.increment_amount DESC`, p)
        .map((r): Cell[] => [link(r.name, `/appraisals/${r.id}`), r.dept, r.rating, r.pct, r.amt == null ? null : Math.round(r.amt), r.at ? 'Approved' : 'Waiting for approval', r.at]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Rating', fmt: 'int' }, { header: 'Increment', fmt: 'pct' }, { header: 'Increment a year', fmt: 'money' }, { header: 'Status' }, { header: 'Approved', fmt: 'date' }], rows, totals: ['Total', null, null, null, sum(rows, 4), null, null] };
    } },
  { key: 'appr-probation', module: 'appraisals', title: 'Probation reviews due', about: 'People whose probation ends in the period, and whether their review has been done.', filters: ['department'], allowed: (app, u) => can(app.db, u, 'appraisals.manage'),
    run(app, c) {
      const p: Params = [c.from, c.to]; if (c.departmentId) p.push(c.departmentId);
      const rows = app.db.all<{ id: string; name: string; dept: string; join: string | null; until: string; mgr: string | null; aid: string | null; status: string | null }>(`SELECT e.id, e.full_name AS name, d.name AS dept, e.join_date AS "join", e.probation_until AS until, m.full_name AS mgr, a.id AS aid, a.status FROM employees e JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.reporting_manager_id LEFT JOIN appraisals a ON a.employee_id = e.id AND a.kind = 'probation'
        WHERE e.status = 'active' AND e.probation_until BETWEEN ? AND ?${c.departmentId ? ' AND e.department_id = ?' : ''} ORDER BY e.probation_until`, p).map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.dept, r.join, r.until, r.mgr, r.aid ? (r.status === 'closed' || r.status === 'approved' ? 'Review done' : `Review in progress · ${r.status}`) : 'Review not started']);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Department' }, { header: 'Joined', fmt: 'date' }, { header: 'Probation ends', fmt: 'date' }, { header: 'Manager' }, { header: 'Review' }], rows };
    } },

  // ===== SOPs =====
  { key: 'sop-compliance', module: 'sops', title: 'Checklist compliance', about: 'Checklists due in the period, by SOP: done in time, done late, and not done.', filters: ['department'], allowed: (app, u) => can(app.db, u, 'sops.manage'),
    run(app, c) {
      const p: Params = [new Date().toISOString(), c.from, c.to]; if (c.departmentId) p.push(c.departmentId);
      const rows = app.db.all<{ name: string; dept: string | null; n: number; ok: number; late: number; missed: number }>(`SELECT s.name, d.name AS dept, COUNT(*) AS n, SUM(CASE WHEN i.status = 'complete' AND i.completed_at <= i.due_at THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN i.status = 'complete' AND i.completed_at > i.due_at THEN 1 ELSE 0 END) AS late, SUM(CASE WHEN i.status != 'complete' AND i.due_at < ? THEN 1 ELSE 0 END) AS missed
        FROM sop_instances i JOIN sop_definitions s ON s.id = i.sop_id LEFT JOIN departments d ON d.id = i.department_id WHERE i.date BETWEEN ? AND ?${c.departmentId ? ' AND i.department_id = ?' : ''} GROUP BY s.id ORDER BY missed DESC, late DESC`, p).map((r): Cell[] => [r.name, r.dept, r.n, r.ok, r.late, r.missed, pct(r.ok, r.n)]);
      return { columns: [{ header: 'SOP' }, { header: 'Department' }, { header: 'Checklists due', fmt: 'int' }, { header: 'Done in time', fmt: 'int' }, { header: 'Done late', fmt: 'int' }, { header: 'Not done', fmt: 'int' }, { header: 'In time', fmt: 'pct' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), pct(sum(rows, 3), sum(rows, 2))] };
    } },
  { key: 'sop-by-person', module: 'sops', title: 'Checklists by person', about: 'Checklists due in the period for each person.', filters: ['department', 'person'], allowed: (app, u) => can(app.db, u, 'sops.manage'),
    run(app, c) {
      const p: Params = [new Date().toISOString(), c.from, c.to]; const w = who(c, 'i.assignee_id', p);
      const rows = app.db.all<{ id: string; name: string; n: number; ok: number; late: number; missed: number }>(`SELECT e.id, e.full_name AS name, COUNT(*) AS n, SUM(CASE WHEN i.status = 'complete' AND i.completed_at <= i.due_at THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN i.status = 'complete' AND i.completed_at > i.due_at THEN 1 ELSE 0 END) AS late, SUM(CASE WHEN i.status != 'complete' AND i.due_at < ? THEN 1 ELSE 0 END) AS missed FROM sop_instances i JOIN employees e ON e.id = i.assignee_id WHERE i.date BETWEEN ? AND ?${w} GROUP BY e.id ORDER BY missed DESC, late DESC`, p)
        .map((r): Cell[] => [link(r.name, `/people/${r.id}`), r.n, r.ok, r.late, r.missed, pct(r.ok, r.n)]);
      return { columns: [{ header: 'Person', fmt: 'link' }, { header: 'Checklists due', fmt: 'int' }, { header: 'Done in time', fmt: 'int' }, { header: 'Done late', fmt: 'int' }, { header: 'Not done', fmt: 'int' }, { header: 'In time', fmt: 'pct' }], rows, totals: ['Total', sum(rows, 1), sum(rows, 2), sum(rows, 3), sum(rows, 4), pct(sum(rows, 2), sum(rows, 1))] };
    } },

  // ===== Approvals =====
  { key: 'approvals-waiting', module: 'approvals', title: 'How long approvals wait', about: 'Approval requests raised in the period, by kind and by approver: how many were decided, how long they took, and what is still waiting.', filters: [], allowed: managerOrAbove,
    run(app, c) {
      const rows = app.db.all<{ type: string; name: string | null; n: number; ok: number; dec: number; wait: number; h: number | null; oldest: number | null }>(`SELECT t.type, e.full_name AS name, COUNT(*) AS n, SUM(CASE WHEN t.status = 'approved' THEN 1 ELSE 0 END) AS ok, SUM(CASE WHEN t.status = 'declined' THEN 1 ELSE 0 END) AS dec, SUM(CASE WHEN t.status = 'open' THEN 1 ELSE 0 END) AS wait,
        AVG(CASE WHEN t.decided_at IS NOT NULL THEN (julianday(t.decided_at) - julianday(t.created_at)) * 24 END) AS h, MAX(CASE WHEN t.status = 'open' THEN julianday('now') - julianday(t.created_at) END) AS oldest FROM tasks t LEFT JOIN employees e ON e.id = t.assignee_id WHERE t.kind = 'approval' AND ${ld('t.created_at')} BETWEEN ? AND ? GROUP BY t.type, t.assignee_id ORDER BY wait DESC, n DESC`, [c.from, c.to])
        .map((r): Cell[] => [r.type.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase()), r.name, r.n, r.ok, r.dec, r.wait, r1(r.h), r.oldest == null ? null : r1(r.oldest)]);
      return { columns: [{ header: 'Kind of request' }, { header: 'With' }, { header: 'Requests', fmt: 'int' }, { header: 'Approved', fmt: 'int' }, { header: 'Declined', fmt: 'int' }, { header: 'Waiting now', fmt: 'int' }, { header: 'Average hours to decide', fmt: 'num' }, { header: 'Oldest waiting (days)', fmt: 'num' }], rows, totals: ['Total', null, sum(rows, 2), sum(rows, 3), sum(rows, 4), sum(rows, 5), null, null] };
    } },

  // ===== Daily review =====
  { key: 'dsr-by-day', module: 'dsr', title: 'Daily review by day', about: 'Each team and day: what was planned, how it ended, what moved to the next day, and for sales the amount expected against the amount collected.', filters: ['department'], allowed: (app, u) => managerOrAbove(app, u) || scopeFor(app.db, u).level !== 'self',
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'i.employee_id', p, { deptVia: 'i.department_id' });
      const rows = app.db.all<{ day: string; team: string; n: number; done: number; part: number; nd: number; wait: number; carried: number; exp: number; got: number; closed: number }>(`SELECT i.day, d.name AS team, COUNT(*) AS n, SUM(i.status = 'done') AS done, SUM(i.status = 'partial') AS part, SUM(i.status IN ('not_done', 'blocked')) AS nd, SUM(i.status = 'planned') AS wait,
        SUM(i.carried_to IS NOT NULL) AS carried, COALESCE(SUM(i.amount_expected), 0) AS exp, COALESCE(SUM(i.amount_actual), 0) AS got, MAX(COALESCE((SELECT y.status = 'closed' FROM dsr_days y WHERE y.department_id = i.department_id AND y.day = i.day), 0)) AS closed
        FROM dsr_items i JOIN departments d ON d.id = i.department_id WHERE i.day BETWEEN ? AND ?${w} GROUP BY i.day, i.department_id ORDER BY i.day DESC, d.name`, p)
        .map((r): Cell[] => [r.day, r.team, r.closed ? 'Closed' : 'Open', r.n, r.done, r.part, r.nd, r.wait, r.carried, Math.round(r.exp), Math.round(r.got), pct(r.done, r.n)]);
      const byDay = new Map<string, [number, number]>(); for (const r of rows) { const v = byDay.get(String(r[0])) || [0, 0]; v[0] += Number(r[4]); v[1] += Number(r[3]); byDay.set(String(r[0]), v); }
      const days = [...byDay.keys()].sort().slice(-14);
      return { columns: [{ header: 'Day', fmt: 'date' }, { header: 'Team' }, { header: 'Sheet' }, { header: 'Planned', fmt: 'int' }, { header: 'Done', fmt: 'int' }, { header: 'Partly done', fmt: 'int' }, { header: 'Not done or blocked', fmt: 'int' }, { header: 'Not reviewed', fmt: 'int' }, { header: 'Moved to next day', fmt: 'int' }, { header: 'Expected', fmt: 'money' }, { header: 'Collected', fmt: 'money' }, { header: 'Done rate', fmt: 'pct' }], rows,
        totals: ['Total', null, null, sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), sum(rows, 8), sum(rows, 9), sum(rows, 10), pct(sum(rows, 4), sum(rows, 3))],
        chart: { title: 'Lines done each day', labels: days.map((x) => x.slice(8) + '/' + x.slice(5, 7)), values: days.map((x) => byDay.get(x)![0]) } };
    } },
  { key: 'dsr-by-person', module: 'dsr', title: 'Daily review by person', about: 'For each person in the period: lines planned, done, partly done and not done, how often work moved to the next day, planned hours, and collections expected and received.', filters: ['department', 'person'], allowed: (app, u) => managerOrAbove(app, u) || scopeFor(app.db, u).level !== 'self',
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'i.employee_id', p, { deptVia: 'i.department_id' });
      const rows = app.db.all<{ id: string; name: string; team: string; days: number; n: number; done: number; part: number; nd: number; carried: number; h: number; exp: number; got: number }>(`SELECT e.id, e.full_name AS name, d.name AS team, COUNT(DISTINCT i.day) AS days, COUNT(*) AS n, SUM(i.status = 'done') AS done, SUM(i.status = 'partial') AS part, SUM(i.status IN ('not_done', 'blocked')) AS nd,
        SUM(i.carried_to IS NOT NULL) AS carried, COALESCE(SUM(i.planned_hours), 0) AS h, COALESCE(SUM(i.amount_expected), 0) AS exp, COALESCE(SUM(i.amount_actual), 0) AS got
        FROM dsr_items i JOIN employees e ON e.id = i.employee_id JOIN departments d ON d.id = i.department_id WHERE i.day BETWEEN ? AND ?${w} GROUP BY e.id, i.department_id ORDER BY done DESC, e.full_name`, p)
        .map((r): Cell[] => [{ text: r.name, href: `/people/${r.id}` }, r.team, r.days, r.n, r.done, r.part, r.nd, r.carried, r1(r.h), Math.round(r.exp), Math.round(r.got), pct(r.done, r.n)]);
      return { columns: [{ header: 'Person' }, { header: 'Team' }, { header: 'Days', fmt: 'int' }, { header: 'Planned', fmt: 'int' }, { header: 'Done', fmt: 'int' }, { header: 'Partly done', fmt: 'int' }, { header: 'Not done or blocked', fmt: 'int' }, { header: 'Moved to next day', fmt: 'int' }, { header: 'Planned hours', fmt: 'num' }, { header: 'Expected', fmt: 'money' }, { header: 'Collected', fmt: 'money' }, { header: 'Done rate', fmt: 'pct' }], rows,
        totals: ['Total', null, null, sum(rows, 3), sum(rows, 4), sum(rows, 5), sum(rows, 6), sum(rows, 7), r1(sum(rows, 8)), sum(rows, 9), sum(rows, 10), pct(sum(rows, 4), sum(rows, 3))],
        chart: { title: 'Lines done by person', labels: rows.slice(0, 15).map((r) => (r[0] as { text: string }).text), values: rows.slice(0, 15).map((r) => Number(r[4])) } };
    } },

  // ===== One person's work, across every module =====
  { key: 'emp-activity', module: 'dsr', title: 'What each person did', about: 'One line per person for the period: days at work, daily-review lines, hours logged, tickets closed, deals won, money collected, customer contacts, development items released and checklists completed. Choose a person to see everything they did, entry by entry.', filters: ['department', 'person'], allowed: (app, u) => managerOrAbove(app, u) || scopeFor(app.db, u).level !== 'self',
    run(app, c) {
      const slot = "((CAST(substr(i.slot_to, 1, 2) AS INTEGER) * 60 + CAST(substr(i.slot_to, 4, 2) AS INTEGER)) - (CAST(substr(i.slot_from, 1, 2) AS INTEGER) * 60 + CAST(substr(i.slot_from, 4, 2) AS INTEGER))) / 60.0";
      const hm = (col: string): string => `strftime('%H:%M', ${col}, ${TZ})`;
      if (c.personId) {
        // Everything one person did, newest first.
        const allowed = !c.people || c.people.has(c.personId); const id = c.personId; const rg: Params = [id, c.from, c.to];
        type E = { day: string; time: string | null; kind: string; what: string; result: string | null; href: string | null };
        const q = (sql: string): E[] => (allowed ? app.db.all<E>(sql, rg) : []);
        const all: E[] = [
          ...q(`SELECT date AS day, ${hm('check_in')} AS time, 'Attendance' AS kind, 'Came in' || CASE WHEN check_out IS NOT NULL THEN ', left at ' || ${hm('check_out')} ELSE '' END AS what, CASE WHEN minutes_late > 0 THEN minutes_late || ' min late' ELSE status END AS result, NULL AS href FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ? AND check_in IS NOT NULL`),
          ...q(`SELECT i.day, NULLIF(i.slot_from, '') AS time, CASE WHEN i.kind = 'collection' THEN 'Collection' WHEN COALESCE(i.slot_from, '') <> '' THEN 'Work log' ELSE 'Daily review' END AS kind,
            CASE WHEN i.kind = 'collection' THEN COALESCE(NULLIF(i.customer, ''), i.title) ELSE i.title END || CASE WHEN COALESCE(i.slot_from, '') <> '' THEN ' (until ' || i.slot_to || ')' ELSE '' END AS what,
            CASE WHEN i.kind = 'collection' THEN 'Received ₹' || CAST(ROUND(COALESCE(i.amount_actual, i.self_amount, 0)) AS INTEGER) || ' of ₹' || CAST(ROUND(COALESCE(i.amount_expected, 0)) AS INTEGER) ELSE replace(CASE WHEN i.status = 'planned' THEN COALESCE(i.self_status, 'planned') ELSE i.status END, '_', ' ') END AS result, '/dsr?team=' || i.department_id || '&day=' || i.day AS href
            FROM dsr_items i WHERE i.employee_id = ? AND i.day BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('t.resolved_at')} AS day, ${hm('t.resolved_at')} AS time, 'Ticket closed' AS kind, t.subject AS what, CASE t.within_sla WHEN 1 THEN 'In promised time' WHEN 0 THEN 'Past promised time' ELSE NULL END AS result, '/tickets/' || t.id AS href FROM tickets t WHERE t.assignee_id = ? AND t.resolved_at IS NOT NULL AND ${ld('t.resolved_at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('d.won_at')} AS day, ${hm('d.won_at')} AS time, 'Deal won' AS kind, d.title AS what, '₹' || CAST(ROUND(${netValue}) AS INTEGER) AS result, '/deals/' || d.id AS href FROM deals d WHERE d.owner_id = ? AND d.stage = 'won' AND ${ld('d.won_at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('a.at')} AS day, ${hm('a.at')} AS time, 'Customer ' || a.kind AS kind, COALESCE((SELECT name FROM customers WHERE id = a.customer_id), '') || CASE WHEN a.notes <> '' THEN ': ' || a.notes ELSE '' END AS what, NULLIF(a.outcome, '') AS result, CASE WHEN a.deal_id IS NOT NULL THEN '/deals/' || a.deal_id ELSE NULL END AS href FROM activities a WHERE a.actor_id = ? AND ${ld('a.at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('x.released_at')} AS day, ${hm('x.released_at')} AS time, 'Development released' AS kind, x.title AS what, x.type AS result, '/dev/' || x.id AS href FROM dev_issues x WHERE x.assignee_id = ? AND x.released_at IS NOT NULL AND ${ld('x.released_at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('s.completed_at')} AS day, ${hm('s.completed_at')} AS time, 'Checklist completed' AS kind, COALESCE((SELECT name FROM sop_definitions WHERE id = s.sop_id), 'Checklist') AS what, NULL AS result, NULL AS href FROM sop_instances s WHERE s.assignee_id = ? AND s.completed_at IS NOT NULL AND ${ld('s.completed_at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('k.decided_at')} AS day, ${hm('k.decided_at')} AS time, 'Approval decided' AS kind, k.title AS what, k.status AS result, NULL AS href FROM tasks k WHERE k.decided_by = ? AND k.decided_at IS NOT NULL AND ${ld('k.decided_at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('w.started_at')} AS day, ${hm('w.started_at')} AS time, CASE w.kind WHEN 'break' THEN 'Break' ELSE 'Worked on' END AS kind, CASE WHEN w.kind = 'break' THEN COALESCE(NULLIF(w.note, ''), 'Break') ELSE w.title END || CASE WHEN w.ended_at IS NOT NULL THEN ' (until ' || ${hm('w.ended_at')} || ')' ELSE ' (still running)' END AS what, CASE WHEN w.seconds < 60 THEN w.seconds || ' sec' ELSE CAST(ROUND(w.seconds / 60.0) AS INTEGER) || ' min' END AS result, NULL AS href FROM work_sessions w WHERE w.employee_id = ? AND ${ld('w.started_at')} BETWEEN ? AND ?`),
          ...q(`SELECT ${ld('l.started_at')} AS day, ${hm('l.started_at')} AS time, 'Timed work' AS kind, COALESCE(NULLIF(l.note, ''), replace(l.entity_type, '_', ' ') || ' ' || l.entity_id) AS what, ROUND(COALESCE(l.minutes, 0) / 60.0, 1) || ' h' AS result, NULL AS href FROM time_logs l WHERE l.employee_id = ? AND ${ld('l.started_at')} BETWEEN ? AND ?`)
        ].sort((a, b) => (a.day === b.day ? (b.time || '').localeCompare(a.time || '') : b.day.localeCompare(a.day)));
        const by = new Map<string, number>(); for (const e of all) by.set(e.kind, (by.get(e.kind) || 0) + 1);
        const top = [...by.entries()].sort((a, b) => b[1] - a[1]);
        const shown = all.slice(0, 3000);
        return { columns: [{ header: 'Date', fmt: 'date' }, { header: 'Time' }, { header: 'Kind' }, { header: 'What', width: 60 }, { header: 'Result', width: 26 }],
          rows: shown.map((e): Cell[] => [e.day, e.time, e.kind, e.href ? { text: e.what, href: e.href } : e.what, e.result ? e.result.charAt(0).toUpperCase() + e.result.slice(1) : null]),
          chart: top.length ? { title: 'Entries by kind', labels: top.map((t) => t[0]), values: top.map((t) => t[1]) } : undefined,
          note: `${all.length} entr${all.length === 1 ? 'y' : 'ies'} in the period${all.length > shown.length ? `; the first ${shown.length} are shown` : ''}. Clear the person to go back to one line per person.` };
      }
      const p0: Params = []; const w0 = who(c, 'e.id', p0, { deptVia: 'e.department_id' });
      const people = app.db.all<{ id: string; name: string; team: string }>(`SELECT e.id, e.full_name AS name, d.name AS team FROM employees e JOIN departments d ON d.id = e.department_id WHERE e.status = 'active'${w0} ORDER BY d.name, e.full_name`, p0);
      const agg = <T extends { id: string }>(sql: string): Map<string, T> => new Map(app.db.all<T>(sql, [c.from, c.to]).map((r) => [r.id, r]));
      const att = agg<{ id: string; days: number; late: number; h: number | null }>(`SELECT employee_id AS id, COALESCE(SUM(day_value), 0) AS days, SUM(minutes_late > 0) AS late, SUM((julianday(check_out) - julianday(check_in)) * 24) AS h FROM attendance WHERE date BETWEEN ? AND ? AND check_in IS NOT NULL GROUP BY employee_id`);
      const dsr = agg<{ id: string; n: number; done: number; h: number | null; got: number }>(`SELECT i.employee_id AS id, SUM(COALESCE(i.slot_from, '') = '') AS n, SUM(COALESCE(i.slot_from, '') = '' AND (i.status = 'done' OR (i.status = 'planned' AND i.self_status = 'done'))) AS done, SUM(CASE WHEN COALESCE(i.slot_from, '') <> '' AND COALESCE(i.slot_to, '') <> '' THEN ${slot} ELSE 0 END) AS h, COALESCE(SUM(CASE WHEN i.kind = 'collection' THEN COALESCE(i.amount_actual, i.self_amount, 0) ELSE 0 END), 0) AS got FROM dsr_items i WHERE i.day BETWEEN ? AND ? GROUP BY i.employee_id`);
      const tk = agg<{ id: string; n: number }>(`SELECT assignee_id AS id, COUNT(*) AS n FROM tickets WHERE resolved_at IS NOT NULL AND assignee_id IS NOT NULL AND ${ld('resolved_at')} BETWEEN ? AND ? GROUP BY assignee_id`);
      const dl = agg<{ id: string; n: number; v: number }>(`SELECT d.owner_id AS id, COUNT(*) AS n, COALESCE(SUM(${netValue}), 0) AS v FROM deals d WHERE d.stage = 'won' AND ${ld('d.won_at')} BETWEEN ? AND ? GROUP BY d.owner_id`);
      const ac = agg<{ id: string; n: number }>(`SELECT actor_id AS id, COUNT(*) AS n FROM activities WHERE kind IN ('call', 'visit', 'demo') AND ${ld('at')} BETWEEN ? AND ? GROUP BY actor_id`);
      const dv = agg<{ id: string; n: number }>(`SELECT assignee_id AS id, COUNT(*) AS n FROM dev_issues WHERE released_at IS NOT NULL AND assignee_id IS NOT NULL AND ${ld('released_at')} BETWEEN ? AND ? GROUP BY assignee_id`);
      const sp = agg<{ id: string; n: number }>(`SELECT assignee_id AS id, COUNT(*) AS n FROM sop_instances WHERE completed_at IS NOT NULL AND assignee_id IS NOT NULL AND ${ld('completed_at')} BETWEEN ? AND ? GROUP BY assignee_id`);
      const tl = agg<{ id: string; h: number }>(`SELECT employee_id AS id, COALESCE(SUM(minutes), 0) / 60.0 AS h FROM time_logs WHERE ${ld('started_at')} BETWEEN ? AND ? GROUP BY employee_id`);
      const ws = agg<{ id: string; h: number; b: number }>(`SELECT employee_id AS id, COALESCE(SUM(CASE WHEN kind = 'work' THEN seconds ELSE 0 END), 0) / 3600.0 AS h, COALESCE(SUM(CASE WHEN kind = 'break' THEN seconds ELSE 0 END), 0) / 3600.0 AS b FROM work_sessions WHERE ${ld('started_at')} BETWEEN ? AND ? GROUP BY employee_id`);
      const rows = people.map((e): Cell[] => { const a = att.get(e.id), d = dsr.get(e.id), x = dl.get(e.id);
        return [{ text: e.name, href: `/reports/emp-activity?person=${e.id}&from=${c.from}&to=${c.to}` }, e.team, r1(a?.days || 0), a?.late || 0, r1(a?.h || 0), d?.n || 0, d?.done || 0, r1((d?.h || 0) + (tl.get(e.id)?.h || 0)), r1(ws.get(e.id)?.h || 0), r1(ws.get(e.id)?.b || 0), tk.get(e.id)?.n || 0, x?.n || 0, Math.round(x?.v || 0), Math.round(d?.got || 0), ac.get(e.id)?.n || 0, dv.get(e.id)?.n || 0, sp.get(e.id)?.n || 0]; });
      const count = (r: Cell[]): number => Number(r[6]) + Number(r[10]) + Number(r[11]) + Number(r[14]) + Number(r[15]) + Number(r[16]);
      const busiest = [...rows].sort((a, b) => count(b) - count(a)).slice(0, 15);
      return { columns: [{ header: 'Person' }, { header: 'Team' }, { header: 'Days at work', fmt: 'num' }, { header: 'Days late', fmt: 'int' }, { header: 'Hours at work', fmt: 'num' }, { header: 'Review lines planned', fmt: 'int' }, { header: 'Review lines done', fmt: 'int' }, { header: 'Hours logged', fmt: 'num' }, { header: 'Hours timed on tasks', fmt: 'num' }, { header: 'Break hours', fmt: 'num' }, { header: 'Tickets closed', fmt: 'int' }, { header: 'Deals won', fmt: 'int' }, { header: 'Won value', fmt: 'money' }, { header: 'Collected', fmt: 'money' }, { header: 'Customer contacts', fmt: 'int' }, { header: 'Development released', fmt: 'int' }, { header: 'Checklists completed', fmt: 'int' }], rows,
        totals: ['Total', null, r1(sum(rows, 2)), sum(rows, 3), r1(sum(rows, 4)), sum(rows, 5), sum(rows, 6), r1(sum(rows, 7)), r1(sum(rows, 8)), r1(sum(rows, 9)), sum(rows, 10), sum(rows, 11), sum(rows, 12), sum(rows, 13), sum(rows, 14), sum(rows, 15), sum(rows, 16)],
        chart: busiest.some((r) => count(r) > 0) ? { title: 'Pieces of work finished, by person', labels: busiest.map((r) => (r[0] as { text: string }).text), values: busiest.map(count) } : undefined,
        note: 'Click a name to see everything that person did in the period, entry by entry. "Pieces of work finished" adds review lines done, tickets closed, deals won, customer contacts, development items released and checklists completed.' };
    } },

  { key: 'time-by-task', module: 'dsr', title: 'Time spent on each task', about: 'For every task, daily-review line, ticket and board item that someone timed in the period: who worked on it, how many times they sat down to it, the first and last time, hours worked, break time taken during it, and whether it is finished.', filters: ['department', 'person'], allowed: (app, u) => managerOrAbove(app, u) || scopeFor(app.db, u).level !== 'self',
    run(app, c) {
      const p: Params = [c.from, c.to]; const w = who(c, 'w.employee_id', p);
      const KIND: Record<string, string> = { task: 'Task', dsr: 'Daily review', ticket: 'Ticket', issue: 'Development' };
      const rows = app.db.all<{ emp: string; name: string; team: string; type: string; id: string; title: string; n: number; first: string; last: string; work: number; brk: number; breaks: number; state: string | null }>(`SELECT e.id AS emp, e.full_name AS name, d.name AS team, w.entity_type AS type, w.entity_id AS id, MAX(w.title) AS title,
          SUM(w.kind = 'work') AS n, MIN(w.started_at) AS first, MAX(COALESCE(w.ended_at, w.started_at)) AS last,
          CAST(ROUND(COALESCE(SUM(CASE WHEN w.kind = 'work' THEN w.seconds ELSE 0 END), 0) / 60.0) AS INTEGER) AS work, CAST(ROUND(COALESCE(SUM(CASE WHEN w.kind = 'break' THEN w.seconds ELSE 0 END), 0) / 60.0) AS INTEGER) AS brk, SUM(w.kind = 'break') AS breaks,
          CASE w.entity_type WHEN 'task' THEN (SELECT status FROM tasks WHERE id = w.entity_id) WHEN 'ticket' THEN (SELECT status FROM tickets WHERE id = w.entity_id) WHEN 'issue' THEN (SELECT status FROM dev_issues WHERE id = w.entity_id)
            ELSE (SELECT CASE WHEN status = 'planned' THEN COALESCE(NULLIF(self_status, ''), 'planned') ELSE status END FROM dsr_items WHERE id = w.entity_id) END AS state
        FROM work_sessions w JOIN employees e ON e.id = w.employee_id JOIN departments d ON d.id = e.department_id
        WHERE ${ld('w.started_at')} BETWEEN ? AND ?${w} GROUP BY w.employee_id, w.entity_type, w.entity_id ORDER BY work DESC, e.full_name LIMIT 3000`, p);
      const local = (iso: string): string => { const t = new Date(new Date(iso).getTime() + 330 * 60_000).toISOString(); return `${t.slice(8, 10)} ${MONTHS[Number(t.slice(5, 7)) - 1]}, ${t.slice(11, 16)}`; };
      const href = (r: { type: string; id: string }): string | null => (r.type === 'ticket' ? `/tickets/${r.id}` : r.type === 'issue' ? `/dev/${r.id}` : null);
      const nice = (x: string | null): string | null => (x ? (x.charAt(0).toUpperCase() + x.slice(1)).replace(/_/g, ' ') : null);
      const out = rows.map((r): Cell[] => [{ text: r.name, href: `/reports/emp-activity?person=${r.emp}&from=${c.from}&to=${c.to}` }, r.team, KIND[r.type] || r.type, href(r) ? { text: r.title, href: href(r)! } : r.title, r.n, local(r.first), local(r.last), r1(r.work / 60), r1(r.brk / 60), r.breaks, nice(r.state)]);
      const byTask = new Map<string, number>(); for (const r of rows) byTask.set(r.title, (byTask.get(r.title) || 0) + r.work / 60);
      const top = [...byTask.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
      return { columns: [{ header: 'Person' }, { header: 'Team' }, { header: 'Kind' }, { header: 'Task', width: 50 }, { header: 'Times worked on', fmt: 'int' }, { header: 'First started' }, { header: 'Last worked' }, { header: 'Hours worked', fmt: 'num' }, { header: 'Break hours', fmt: 'num' }, { header: 'Breaks', fmt: 'int' }, { header: 'Status now' }], rows: out,
        totals: ['Total', null, null, null, sum(out, 4), null, null, r1(rows.reduce((n, r) => n + r.work, 0) / 60), r1(rows.reduce((n, r) => n + r.brk, 0) / 60), sum(out, 9), null],
        chart: top.length ? { title: 'Hours by task', unit: 'h', labels: top.map((t) => t[0].length > 38 ? t[0].slice(0, 37) + '…' : t[0]), values: top.map((t) => Math.round(t[1] * 10) / 10) } : undefined,
        note: rows.length ? 'Time counts only while the person had pressed Start on the item. Click a name to see their day entry by entry.' : 'Nothing was timed in this period. Time is recorded when a person presses Start on an item under My work.' };
    } },

  // ===== Administration =====
  { key: 'admin-audit', module: 'admin', title: 'Who changed what', about: 'Every recorded change in the period, newest first: settings, roles, salaries, records. Shows up to 1,000 lines.', filters: ['person'], allowed: (app, u) => can(app.db, u, 'settings.admin'),
    run(app, c) {
      const p: Params = [c.from, c.to]; if (c.personId) p.push(c.personId);
      const rows = app.db.all<{ at: string; name: string | null; entity: string; entity_id: string; action: string }>(`SELECT a.at, e.full_name AS name, a.entity, a.entity_id, a.action FROM audit_log a LEFT JOIN employees e ON e.id = a.actor_id WHERE ${ld('a.at')} BETWEEN ? AND ?${c.personId ? ' AND a.actor_id = ?' : ''} ORDER BY a.id DESC LIMIT 1000`, p)
        .map((r): Cell[] => [r.at.slice(0, 16).replace('T', ' ') + ' UTC', r.name || 'System or customer', r.entity.replace(/_/g, ' '), r.entity_id, r.action.replace(/_/g, ' ')]);
      const by = new Map<string, number>(); for (const r of rows) by.set(String(r[2]), (by.get(String(r[2])) || 0) + 1);
      const top = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
      return { columns: [{ header: 'When' }, { header: 'Who' }, { header: 'What' }, { header: 'Which one' }, { header: 'Change' }], rows, chart: { title: 'Changes by kind of record', labels: top.map((t) => t[0]), values: top.map((t) => t[1]) } };
    } }
];

export function reportsFor(app: App, user: Employee): ReportDef[] { return REPORTS.filter((r) => r.allowed(app, user)); }
export function getReport(key: string): ReportDef | undefined { return REPORTS.find((r) => r.key === key); }

/** Default period: the last three whole months plus this month so far. */
export function defaultRange(now = new Date()): { from: string; to: string } {
  const today = localDateString(now); const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)); const sm = m - 3;
  const from = sm >= 1 ? `${y}-${String(sm).padStart(2, '0')}-01` : `${y - 1}-${String(sm + 12).padStart(2, '0')}-01`;
  return { from, to: today };
}
export function runReport(app: App, user: Employee, def: ReportDef, q: { from?: string; to?: string; departmentId?: string; personId?: string }): { result: ReportResult; ctx: RunCtx } {
  const d = defaultRange(); const ok = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  let from = ok(q.from) ? q.from : d.from; let to = ok(q.to) ? q.to : d.to; if (from > to) [from, to] = [to, from];
  const scope = scopeFor(app.db, user);
  // Managers see their team; everyone-scope and the module's managers see all. Reports that list individuals honour this.
  const wide = scope.level === 'company' || (def.module === 'sales' && can(app.db, user, 'sales.manage')) || (def.module === 'attendance' && can(app.db, user, 'attendance.manage')) || (def.module === 'support' && can(app.db, user, 'desk.manage'));
  const ctx: RunCtx = { from, to, departmentId: def.filters.includes('department') ? q.departmentId || '' : '', personId: def.filters.includes('person') ? q.personId || '' : '', people: wide ? null : scope.people, viewer: user };
  return { result: def.run(app, ctx), ctx };
}
void addDays;
