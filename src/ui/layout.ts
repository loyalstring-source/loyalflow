import { toAccept as policiesToAccept } from '../modules/hr/policies.ts';
import { atLeast, type ModuleKey } from '../lib/roles.ts';
import { canSeeOrders } from '../modules/orders/service.ts';
import { canSeeSupply } from '../modules/orders/supply.ts';
import { reportsFor, MENU_OF } from '../modules/reports/engine.ts';
import { html, raw, when, jsonScript, type Raw, type HtmlValue } from '../lib/html.ts';
import type { App } from '../app.ts';
import type { Employee } from '../modules/people/model.ts';
import { can, hrRestricted, isExecutive, type Action } from '../lib/scope.ts';
import { hasPhoto, icon, avatar, brand } from './components.ts';
import { fmtDateFull, fmtDate, localDateString } from '../lib/time.ts';
import { buildWall } from '../modules/wins/service.ts';
import { winsStrip } from './wins-strip.ts';
import { canWork as canWorkLeads } from '../modules/presales/service.ts';
import { onCallTeam, numberOf as smartfloNumber, watches as watchesCalls } from '../modules/telephony/service.ts';
import { isTracked, hasAcked, watchable, canUseNear } from '../modules/geo/service.ts';

/** Per-request view context handed to every page renderer. */
export interface View {
  app: App;
  user: Employee;
  csrf: string;
  lang: 'en' | 'hi';
  path: string;
  unread: number;
  approvalsPending: number;
  deptCode: string;
  isManager: boolean;
}

export interface NavItem { key: string; label: string; href: string; icon: string; need?: Action; badge?: number; mobile?: boolean }

export function navFor(v: View): NavItem[] {
  const db = v.app.db, u = v.user;
  const items: NavItem[] = [
    { key: 'today', label: 'Today', href: '/', icon: 'sun', mobile: true },
    { key: 'company', label: 'Company', href: '/company', icon: 'grid' },
    { key: 'analytics', label: 'Analytics', href: '/analytics', icon: 'chart' },
    { key: 'desk', label: 'Service desk', href: '/desk', icon: 'ticket' },
    { key: 'dev', label: 'Development', href: '/dev', icon: 'code' },
    { key: 'pipeline', label: 'Pipeline', href: '/pipeline', icon: 'funnel' },
    // People on the production floor get one simple screen of their own jobs instead of the board.
    floorStaff(v) ? { key: 'production', label: 'My jobs', href: '/my-jobs', icon: 'factory' } : { key: 'production', label: 'Production', href: '/production', icon: 'factory' },
    { key: 'procurement', label: 'Forecast', href: '/procurement', icon: 'truck' },
    { key: 'sops', label: 'SOPs', href: '/sops', icon: 'checklist', mobile: true },
    { key: 'approvals', label: 'Approvals', href: '/approvals', icon: 'approval', badge: v.approvalsPending, mobile: true },
    { key: 'tasks', label: 'Tasks', href: '/tasks', icon: 'check' },
    { key: 'people', label: 'People', href: '/people', icon: 'people', mobile: true },
    { key: 'attendance', label: 'Attendance', href: '/attendance', icon: 'calendar' },
    { key: 'appraisals', label: 'Appraisals', href: '/appraisals', icon: 'star' },
    { key: 'hire', label: 'Hiring', href: '/hire', icon: 'user' },
    { key: 'payroll', label: 'Payroll', href: '/payroll', icon: 'rupee' },
    { key: 'budgets', label: 'Budgets', href: '/budgets', icon: 'rupee' },
    { key: 'settings', label: 'Settings', href: '/settings', icon: 'settings' }
  ];
  const primary = v.deptCode === 'SAL' || v.deptCode === 'PRE' ? 'pipeline' : v.deptCode === 'PRD' ? 'production' : v.deptCode === 'DEV' || v.deptCode === 'QA' ? 'dev' : 'desk';
  // The menu follows the person's role: a module is listed when the role gives at least "View" in it (Settings → Roles and permissions).
  const moduleOf: Record<string, ModuleKey> = { company: 'company', analytics: 'analytics', desk: 'desk', dev: 'dev', pipeline: 'sales', production: 'production', procurement: 'procurement', sops: 'sops', tasks: 'tasks', people: 'people', attendance: 'attendance', appraisals: 'appraisals', hire: 'hire', payroll: 'payroll', budgets: 'budgets', settings: 'settings' };
  return items.filter((i) => !moduleOf[i.key] || atLeast(db, u, moduleOf[i.key], 'view')).map((i) => i.key === primary ? { ...i, mobile: true } : i);
}

/** Production floor staff: in the Production team, not a lead, head or administrator. */
export const floorStaff = (v: { deptCode: string; user: { functional_role: string; is_admin: number } }): boolean => v.deptCode === 'PRD' && v.user.functional_role === 'ic' && !v.user.is_admin;

export function activeKey(path: string): string {
  if (path === '/' || path.startsWith('/today') || path.startsWith('/my-day')) return 'today';
  if (path.startsWith('/waiting')) return 'waiting';
  const seg = path.split('/')[1] || '';
  const map: Record<string, string> = { attendance: 'attendance', appraisals: 'appraisals', hire: 'hire', payroll: 'payroll', procurement: 'procurement', budgets: 'budgets', imports: 'settings', hours: 'analytics', company: 'company', kpi: 'company', analytics: 'analytics', desk: 'desk', tickets: 'desk', customers: 'pipeline', vendors: 'purchases', assets: 'assets', office: 'assets', dev: 'dev', pipeline: 'pipeline', deals: 'pipeline', estimates: 'pipeline', products: 'pipeline', production: 'production', 'my-jobs': 'production', 'work-orders': 'production', sops: 'sops', 'sop-runs': 'sops', approvals: 'approvals', tasks: 'tasks', people: 'people', settings: 'settings', lists: 'settings', roles: 'settings', reports: 'company', me: 'people', notifications: 'today' };
  return map[seg] || seg;
}

export interface PageOpts {
  title: string;
  subtitle?: HtmlValue;
  actions?: HtmlValue;
  body: HtmlValue;
  wide?: boolean;
  noSearch?: boolean;
  headExtra?: HtmlValue;
  docTitle?: string;
  /** The tab to mark as active when the address alone does not say (reports). */
  navTab?: string;
  /** Reload the page every N seconds while nothing is open or focused (boards). */
  autoRefresh?: number;
  /** Leave out the panel on the right (pages that need the whole width). Wide pages never have it. */
  noRail?: boolean;
  /** Leave out the standard title card: the page draws its own heading (the reporting pages). */
  bare?: boolean;
}

const HEAD = (title: string) => html`<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${title}</title>
<meta name="theme-color" content="#FFFFFF"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/static/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/static/icon-192.png">
<link rel="stylesheet" href="/static/app.css?v=${ASSET_V}"><link rel="stylesheet" href="/static/motion.css?v=${ASSET_V}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600&family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/static/theme.css?v=${ASSET_V}"><link rel="stylesheet" href="/static/glass.css?v=${ASSET_V}">
<script>try{var k=localStorage.getItem('lf-look')||'glass',d=document.documentElement;if(k!=='classic')d.classList.add('look-glass');}catch(e){document.documentElement.classList.add('look-glass')}</script>`;

export const ASSET_V = '67';

/** The modules of the app, each with its own tabs. A person sees a module when their role lets them into at least one of its tabs. */
interface ModuleDef { key: string; name: string; icon: string; tone: string; tabs: string[] }
const MODULES: ModuleDef[] = [
  { key: 'home', name: 'Home', icon: 'home', tone: 'blue', tabs: ['home', 'overview', 'today', 'near', 'track', 'trips', 'wins', 'dsr', 'approvals', 'tasks', 'waiting', 'leave', 'policies', 'kb', 'calls', 'sales-docs', 'money', 'orders', 'stock', 'purchases', 'assets', 'notifications'] },
  { key: 'sales', name: 'Sales', icon: 'star', tone: 'orange', tabs: ['pipeline', 'orders', 'presales', 'estimates', 'products', 'customers', 'sales-docs', 'reports:sales'] },
  { key: 'support', name: 'Support', icon: 'ticket', tone: 'blue', tabs: ['desk', 'calls', 'kb', 'orders', 'reports:support'] },
  { key: 'dev', name: 'Development', icon: 'code', tone: 'violet', tabs: ['dev', 'reports:dev'] },
  { key: 'production', name: 'Production', icon: 'factory', tone: 'grey', tabs: ['production', 'orders', 'procurement', 'reports:production'] },
  { key: 'people', name: 'People', icon: 'people', tone: 'green', tabs: ['people', 'attendance', 'appraisals', 'hire', 'payroll', 'reports:people'] },
  { key: 'company', name: 'Company', icon: 'chart', tone: 'navy', tabs: ['company', 'analytics', 'budgets', 'sops', 'reports:company'] },
  { key: 'admin', name: 'Settings', icon: 'settings', tone: 'grey', tabs: ['settings', 'targets', 'admins', 'lists', 'roles', 'reports:admin'] }
];
export interface ModuleNav { key: string; name: string; icon: string; tone: string; tabs: NavItem[] }
/** The modules and tabs this person can open, in menu order. */
export function modulesFor(v: View): ModuleNav[] {
  const nav = navFor(v); const byKey = new Map(nav.map((n) => [n.key, n]));
  // Tabs that live under a menu entry and follow its access.
  if (byKey.has('pipeline')) { if (canWorkLeads(v.app, v.user)) byKey.set('presales', { key: 'presales', label: 'Pre-sales leads', href: '/presales', icon: 'phone' }); byKey.set('estimates', { key: 'estimates', label: 'Estimates', href: '/estimates', icon: 'file' }); byKey.set('products', { key: 'products', label: 'Products', href: '/products', icon: 'grid' }); byKey.set('customers', { key: 'customers', label: 'Customers', href: '/customers', icon: 'people' }); }
  if (canSeeSupply(v.app, v.user)) { byKey.set('stock', { key: 'stock', label: 'Stock and BOM', href: '/stock', icon: 'grid' }); byKey.set('purchases', { key: 'purchases', label: 'Purchases', href: '/purchases', icon: 'rupee' }); }
  byKey.set('waiting', { key: 'waiting', label: isExecutive(v.user) ? 'What is stuck' : 'Waiting on me', href: '/waiting', icon: 'clock' });
  byKey.set('assets', { key: 'assets', label: 'Assets', href: '/assets', icon: 'laptop' });
  byKey.set('leave', { key: 'leave', label: 'My leave', href: '/leave', icon: 'calendar' });
  byKey.set('policies', { key: 'policies', label: 'Policies', href: '/policies', icon: 'file' });
  byKey.set('kb', { key: 'kb', label: 'Knowledge base', href: '/kb', icon: 'search' });
  if (onCallTeam(v.app, v.user) || smartfloNumber(v.app, v.user.id)) byKey.set('calls', { key: 'calls', label: 'Phone calls', href: '/calls', icon: 'phone' });
  byKey.set('sales-docs', { key: 'sales-docs', label: 'Sales documents', href: '/sales-docs', icon: 'file' });
  if (canSeeOrders(v.app, v.user)) byKey.set('orders', { key: 'orders', label: 'Orders', href: '/orders', icon: 'checklist' });
  if (byKey.has('settings')) { byKey.set('lists', { key: 'lists', label: 'Lists and options', href: '/lists', icon: 'checklist' }); byKey.set('roles', { key: 'roles', label: 'Roles', href: '/roles', icon: 'user' }); }
  // A Reports tab in each module that has reports this person may run.
  const mine = reportsFor(v.app, v.user); const menus = new Set(mine.map((r) => MENU_OF[r.module]));
  for (const m of menus) byKey.set(`reports:${m}`, { key: `reports:${m}`, label: m === 'admin' ? 'Change history' : 'Reports', href: m === 'company' ? '/reports' : m === 'admin' ? '/reports/admin-audit' : `/reports?module=${m}`, icon: 'chart' });
  if (byKey.has('tasks')) byKey.set('dsr', { key: 'dsr', label: 'Daily review', href: '/dsr', icon: 'checklist' });
  // The overview: the whole company for executives and administrators, their own teams for team managers.
  const companyLevel = !!v.user.is_admin || v.user.functional_role === 'executive';
  const leads = companyLevel || v.user.functional_role === 'hod' || v.user.functional_role === 'team_lead' || !!v.app.db.get('SELECT 1 AS x FROM departments WHERE hod_id = ?', [v.user.id]);
  if (leads) byKey.set('overview', { key: 'overview', label: companyLevel ? 'Company overview' : 'Team overview', href: '/overview', icon: 'chart' });
  if (companyLevel) byKey.set('home', { key: 'home', label: 'Home', href: '/', icon: 'home' });
  if (companyLevel && byKey.has('today')) byKey.set('today', { ...byKey.get('today')!, href: '/my-day' });
  if (leads || v.app.db.get('SELECT 1 AS x FROM target_setters WHERE employee_id = ?', [v.user.id])) byKey.set('targets', { key: 'targets', label: 'Targets', href: '/targets', icon: 'target' });
  if (companyLevel) byKey.set('admins', { key: 'admins', label: 'Administrators', href: '/admins', icon: 'user' });
  byKey.set('wins', { key: 'wins', label: 'Wins', href: '/wins', icon: 'star' });
  if (canUseNear(v.app, v.user)) { byKey.set('near', { key: 'near', label: 'Near me', href: '/near', icon: 'pin' }); byKey.set('trips', { key: 'trips', label: 'Travel plans', href: '/trips', icon: 'calendar' }); }
  { const tracked = isTracked(v.app, v.user); const team = watchable(v.app, v.user).some((p) => p.id !== v.user.id); if (team) byKey.set('track', { key: 'track', label: 'Field team', href: '/track', icon: 'pin' }); else if (tracked) byKey.set('track', { key: 'track', label: 'My trail', href: `/track/${v.user.id}`, icon: 'pin' }); }
  byKey.set('money', { key: 'money', label: 'Expenses', href: '/money', icon: 'rupee' });
  byKey.set('notifications', { key: 'notifications', label: 'Notifications', href: '/notifications', icon: 'bell', badge: v.unread });
  const rename: Record<string, string> = { today: companyLevel ? 'My day' : 'Today', pipeline: 'Deals', desk: 'Tickets', dev: 'Board', production: floorStaff(v) ? 'My jobs' : 'Work orders', people: 'Directory', company: 'Weekly KPI review', settings: 'General' };
  // A module is listed only when the person has its own main page. Orders and Reports are shared pages: on their own they do not make a module
  // (a salesperson would otherwise see "Support" and "Production" holding nothing but a second and third copy of Orders).
  const shared = (k: string): boolean => k === 'orders' || k.startsWith('reports:');
  return MODULES.map((m) => ({ key: m.key, name: m.name, icon: m.icon, tone: m.tone, tabs: m.tabs.map((k) => byKey.get(k)).filter((x): x is NavItem => !!x).map((t) => ({ ...t, label: rename[t.key] || t.label })) })).filter((m) => m.tabs.length && (m.key === 'home' || m.tabs.some((t) => !shared(t.key))));
}
/** The order of the menu cards and the pinned pages, as the person left them. */
export function menuPrefs(v: View): { order: string[]; pins: string[] } {
  try { const row = v.app.db.get<{ value: string }>("SELECT value FROM user_prefs WHERE employee_id = ? AND key = 'menu'", [v.user.id]); const p = row ? JSON.parse(row.value) as { order?: unknown; pins?: unknown } : {};
    const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string').slice(0, 40) : []); return { order: list(p.order), pins: list(p.pins) }; } catch { return { order: [], pins: [] }; }
}
/** Which tab a page belongs to. */
export function tabKey(path: string): string {
  const seg = path.split('/')[1] || '';
  if (['estimates', 'products', 'customers', 'lists', 'roles', 'notifications', 'dsr', 'overview', 'targets', 'admins', 'money', 'wins', 'presales', 'near', 'track', 'trips'].includes(seg)) return seg;
  return activeKey(path);
}

/** The panel on the right of narrower pages (large screens only): what is waiting for this person. */
function rail(v: View): Raw | null {
  const db = v.app.db; const me = v.user.id; const today = localDateString(new Date()); const blocks: Raw[] = [];
  if (!v.path.startsWith('/approvals')) {
    const rows = db.all<{ id: string; title: string; created_at: string }>("SELECT id, title, created_at FROM tasks WHERE kind = 'approval' AND status = 'open' AND assignee_id = ? ORDER BY created_at LIMIT 5", [me]);
    if (rows.length) blocks.push(html`<section class="card rail-card"><div class="card-head"><h2>Waiting for your approval</h2><a class="small" href="/approvals">${v.approvalsPending > rows.length ? `All ${v.approvalsPending}` : 'Open'}</a></div><ul class="rail-list">${rows.map((t) => html`<li><a href="/approvals#${t.id}"><b>${t.title}</b><span class="xs muted">Asked ${fmtDate(t.created_at)}</span></a></li>`)}</ul></section>`);
  }
  if (!v.path.startsWith('/tasks')) {
    const rows = db.all<{ id: string; title: string; due_at: string | null }>("SELECT id, title, due_at FROM tasks WHERE kind = 'task' AND status IN ('open', 'in_progress') AND assignee_id = ? ORDER BY CASE WHEN due_at IS NULL THEN 1 ELSE 0 END, due_at LIMIT 5", [me]);
    if (rows.length) blocks.push(html`<section class="card rail-card"><div class="card-head"><h2>Your open tasks</h2><a class="small" href="/tasks">Open</a></div><ul class="rail-list">${rows.map((t) => { const late = !!t.due_at && t.due_at.slice(0, 10) < today; return html`<li><a href="/tasks#${t.id}"><b>${t.title}</b><span class="xs ${late ? 'rail-late' : 'muted'}">${t.due_at ? `${late ? 'Was due' : 'Due'} ${fmtDate(t.due_at)}` : 'No due date'}</span></a></li>`; })}</ul></section>`);
  }
  if (!v.path.startsWith('/notifications')) {
    const rows = db.all<{ id: number; title: string; link: string; created_at: string }>('SELECT id, title, link, created_at FROM notifications WHERE employee_id = ? AND read_at IS NULL ORDER BY id DESC LIMIT 5', [me]);
    if (rows.length) blocks.push(html`<section class="card rail-card"><div class="card-head"><h2>New for you</h2><a class="small" href="/notifications">${v.unread > rows.length ? `All ${v.unread}` : 'Open'}</a></div><ul class="rail-list">${rows.map((n) => html`<li><a href="${n.link || '/notifications'}"><b>${n.title}</b><span class="xs muted">${fmtDate(n.created_at)}</span></a></li>`)}</ul></section>`);
  }
  {
    const w = db.get<{ check_in: string | null; check_out: string | null }>('SELECT check_in, check_out FROM attendance WHERE employee_id = ? AND date = ?', [me, today]);
    const d = db.get<{ n: number; ok: number }>("SELECT COUNT(*) AS n, SUM(CASE WHEN (CASE WHEN status <> 'planned' THEN status ELSE self_status END) = 'done' THEN 1 ELSE 0 END) AS ok FROM dsr_items WHERE employee_id = ? AND day = ?", [me, today]);
    blocks.push(html`<section class="card rail-card"><div class="card-head"><h2>Your day</h2><a class="small" href="/my-day">Open</a></div><dl class="rail-dl"><div><dt>Attendance</dt><dd>${w?.check_out ? 'Checked out' : w?.check_in ? 'Checked in' : 'Not checked in'}</dd></div><div><dt>Today's plan</dt><dd>${d?.n ? `${d.ok || 0} of ${d.n} done` : 'Nothing planned'}</dd></div></dl></section>`);
  }
  return blocks.length ? html`<aside class="rail" aria-label="For you">${blocks}</aside>` : null;
}

export function page(v: View, o: PageOpts): Raw {
  const nav = navFor(v);
  const active = activeKey(v.path); const tab = o.navTab || tabKey(v.path);
  const modules = modulesFor(v);
  const current = modules.find((m) => m.tabs.some((t) => t.key === tab)) || modules.find((m) => m.tabs.some((t) => t.key === active)) || null;
  // On a phone the bottom bar holds the five things a person opens all day: today, their team's main page, tasks, what is waiting on them, approvals.
  const pick = (k: string): NavItem | undefined => nav.find((n) => n.key === k); const primaryNav = nav.find((n) => n.mobile && !['today', 'sops', 'approvals', 'people'].includes(n.key));
  // People who mark attendance get it in the middle of the bar: Check in, then Check out, then the day's times.
  const punchToday = v.user.functional_role === 'executive' ? null : v.app.db.get<{ check_in: string | null; check_out: string | null }>('SELECT check_in, check_out FROM attendance WHERE employee_id = ? AND date = ?', [v.user.id, localDateString(new Date())]) || { check_in: null, check_out: null };
  const mobile = (punchToday ? [pick('today'), primaryNav, pick('tasks'), { key: 'waiting', label: 'Waiting', href: '/waiting', icon: 'clock' } as NavItem] : [pick('today'), primaryNav, pick('tasks'), { key: 'waiting', label: 'Waiting', href: '/waiting', icon: 'clock' } as NavItem, pick('approvals')]).filter((n): n is NavItem => !!n).slice(0, punchToday ? 4 : 5);
  const mobileLink = (n: NavItem): Raw => html`<a href="${n.href}" class="${n.key === active ? 'active' : ''}">${icon(n.icon)}<span>${n.label}</span>${when(n.badge, () => html`<span class="badge" style="position:absolute;margin-left:28px;margin-top:-2px">${n.badge}</span>`)}</a>`;
  const hhmm = (t: string): string => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
  const mobilePunch: Raw = !punchToday ? html`` : !punchToday.check_in ? html`<button type="button" class="mn-punch mn-in" data-modal="/attendance/punch?kind=in">${icon('pin')}<span>Check in</span></button>`
    : !punchToday.check_out ? html`<button type="button" class="mn-punch mn-out" data-modal="/attendance/punch?kind=out">${icon('check')}<span>Check out</span></button>`
    : html`<a href="/attendance" class="mn-punch mn-done">${icon('check')}<span>${hhmm(punchToday.check_in)} to ${hhmm(punchToday.check_out)}</span></a>`;
  // Each person's own order for the menu cards, and the pages they pinned.
  const pref = menuPrefs(v); const pins = pref.pins;
  const ordered = [...modules].sort((a, b) => { const i = pref.order.indexOf(a.key), j = pref.order.indexOf(b.key); return (i < 0 ? 999 : i) - (j < 0 ? 999 : j); });
  const pinned = pins.map((k) => { for (const m of modules) { const t = m.tabs.find((x) => x.key === k); if (t) return { ...t, tone: m.tone }; } return null; }).filter((x): x is NavItem & { tone: string } => !!x);
  const tracked = isTracked(v.app, v.user); const acked = tracked && hasAcked(v.app, v.user.id);
  // The left menu (computers only): the Home pages, always in view. The row of tabs above stays for the team areas.
  const homeMod = modules.find((m) => m.key === 'home'); const FIELD = new Set(['near', 'track', 'trips']);
  // Grouped under short headings, so a long menu reads as four small ones.
  const GROUPS: [string, string[]][] = [['', ['home', 'overview', 'today', 'wins']], ['My work', ['waiting', 'tasks', 'dsr', 'approvals', 'leave', 'kb', 'calls', 'sales-docs', 'notifications']], ['Money, orders and assets', ['money', 'orders', 'stock', 'purchases', 'assets']], ['Field', [...FIELD]]];
  const homeTabs = homeMod?.tabs || []; const placed = new Set(GROUPS.flatMap((g) => g[1]));
  const sideGroups = [...GROUPS.map(([name, keys]) => ({ name, items: keys.map((k) => homeTabs.find((t) => t.key === k)).filter((t): t is NavItem => !!t) })), { name: 'More', items: homeTabs.filter((t) => !placed.has(t.key)) }].filter((g) => g.items.length);
  const sideLink = (t: NavItem): Raw => html`<a class="side-link ${t.key === tab ? 'on' : ''}" href="${t.href}" title="${t.label}"${when(t.key === tab, () => html` aria-current="page"`)}><span class="side-ico">${icon(t.icon, 18)}</span><span class="side-label">${t.label}</span>${when(t.badge, () => html`<span class="side-badge">${t.badge}</span>`)}</a>`;
  // The panel on the right is for the Home pages, which are short lists. Team pages (boards, tables) keep the whole width.
  const side = (o.wide || o.noRail || current?.key !== 'home') ? null : rail(v);
  const cfg = { user: { id: v.user.id, name: v.user.full_name, lang: v.lang, dept: v.deptCode }, csrf: v.csrf, track: acked };
  return html`<!doctype html><html lang="${v.lang}"><head>${HEAD(`${o.docTitle || o.title} · LoyalFlow`)}${o.headExtra}</head>
<body data-path="${v.path}"${when(watchesCalls(v.app, v.user), () => html` data-calls="1"`)}${when(o.autoRefresh, () => html` data-autorefresh="${o.autoRefresh}"`)}>
<script>try{if(localStorage.getItem('lf-side')==='1')document.documentElement.classList.add('side-min')}catch(e){}</script>
<div class="app">
  <header class="shellbar">
    <div class="shellbar-top">
      ${brand({ onDark: false, href: '/', width: 50 })}
      ${when(!o.noSearch, () => html`<form class="search" action="/search" method="get" role="search">${icon('search', 16)}<input type="search" name="q" id="global-search" placeholder="Search people, deals, tickets, orders" aria-label="Search"><kbd>/</kbd></form>`)}
      <div class="shellbar-tools">
        <details class="quick-add"><summary class="btn btn-primary btn-sm" aria-label="Add something new" title="Add something new">${icon('plus', 16)}<span class="qa-word">New</span></summary>
          <div class="quick-add-menu">
            <button type="button" data-modal="/tasks/new">${icon('check', 16)} Task</button>
            <button type="button" data-modal="/approvals/leave/new">${icon('calendar', 16)} Leave request</button>
            <button type="button" data-modal="/money/new">${icon('rupee', 16)} Expense claim</button>
            ${when(v.user.functional_role !== 'executive', () => html`<button type="button" data-modal="/attendance/regularise">${icon('clock', 16)} Miss-punch request</button>`)}
            ${when(can(v.app.db, v.user, 'desk.write'), () => html`<button type="button" data-modal="/desk/new">${icon('ticket', 16)} Ticket</button>`)}
          </div></details>
        <a class="shellbar-icon" href="/notifications" aria-label="Notifications${v.unread ? `, ${v.unread} new` : ''}">${icon('bell', 20)}${when(v.unread, () => html`<span class="badge">${v.unread}</span>`)}</a>
        <a class="shellbar-user" href="/me">${avatar(v.user.full_name, v.user.id)}<span class="shellbar-user-name"><b>${v.user.full_name}</b><span class="xs muted">${v.user.designation}</span></span></a>
      </div>
    </div>
    <nav class="shellbar-nav" aria-label="Main">
      <details class="launcher">
        <summary aria-label="All pages" title="All pages">${icon('grid', 20)}</summary>
        <div class="launcher-menu" role="dialog" aria-label="All pages" data-launcher>
          <div class="lm-top"><label class="lm-search">${icon('search', 16)}<input type="search" placeholder="Find a page, for example Payroll" aria-label="Find a page" data-lm-search autocomplete="off"></label>
            <span class="lm-hint small muted">${icon('grip', 14)} Drag a card by its handle to rearrange. Your order is remembered.</span><button class="btn btn-sm" type="button" data-lm-reset>Reset order</button><button class="btn btn-ghost btn-sm" type="button" data-lm-close aria-label="Close">${icon('x', 16)}</button></div>
          <div class="lm-pins" data-lm-pins><span class="small muted lm-pins-label">${icon('star', 14)} Pinned</span>${pinned.map((t) => html`<a class="lm-pin" href="${t.href}" data-pin="${t.key}"><span class="lm-ico sq-${t.tone}">${icon(t.icon, 13)}</span>${t.label}</a>`)}<span class="small muted" data-lm-pinhint ${when(pinned.length, 'hidden')}>Press the star beside any page to keep it here.</span></div>
          <div class="lm-grid" data-lm-grid>${ordered.map((m) => html`<section class="lm-card" data-mod="${m.key}">
            <div class="lm-head lm-${m.tone}"><a class="lm-title" href="${m.tabs[0].href}"><span class="sq sq-${m.tone}">${icon(m.icon, 18)}</span><b>${m.name}</b></a><span class="lm-move"><button type="button" data-lm-up aria-label="Move ${m.name} earlier" title="Move earlier">${icon('arrow', 14)}</button><button type="button" data-lm-down aria-label="Move ${m.name} later" title="Move later">${icon('arrow', 14)}</button></span><span class="lm-grip" draggable="true" title="Drag to move" aria-hidden="true">${icon('grip', 18)}</span></div>
            <div class="lm-links">${m.tabs.map((t) => html`<div class="lm-row" data-key="${t.key}" data-label="${t.label} ${m.name}"><a class="lm-link ${t.key === tab ? 'on' : ''}" href="${t.href}"><span class="lm-ico lm-${m.tone}">${icon(t.icon, 15)}</span><span class="lm-label">${t.label}</span>${when(t.badge, () => html`<span class="lm-count">${t.badge}</span>`)}</a><button class="lm-star ${pins.includes(t.key) ? 'on' : ''}" type="button" data-lm-star data-tone="${m.tone}" data-icon-html aria-pressed="${pins.includes(t.key) ? 'true' : 'false'}" aria-label="Pin ${t.label}" title="Pin to the top">${icon('star', 14)}</button></div>`)}</div></section>`)}</div>
          <p class="small muted lm-none" data-lm-none hidden>No page matches that.</p>
        </div>
      </details>
      <span class="shellbar-module">${current ? current.name : 'Loyal Flow'}</span>
      <div class="shellbar-tabs ${current?.key === 'home' ? 'is-home' : ''}">${(current ? current.tabs : []).map((t) => html`<a href="${t.href}" class="${t.key === tab || (t.key === active && !current!.tabs.some((x) => x.key === tab)) ? 'active' : ''}">${t.label}${when(t.badge, () => html`<span class="badge">${t.badge}</span>`)}</a>`)}</div>
    </nav>
  </header>
  <div class="main">
    <nav class="side" aria-label="Main pages">
      ${sideGroups.map((g, i) => html`${when(i > 0, () => html`<span class="side-sep" aria-hidden="true"></span>`)}${when(g.name, () => html`<span class="side-head">${g.name}</span>`)}${g.items.map(sideLink)}`)}
      <button class="side-toggle" type="button" data-side-toggle aria-label="Shrink or widen the menu" title="Shrink or widen the menu"><span class="side-ico">${icon('arrow', 18)}</span><span class="side-label">Shrink menu</span></button>
    </nav>
    <main class="content ${o.wide ? 'content-wide' : ''} ${side ? 'has-rail' : ''}">
${when(!o.bare, () => html`      <section class="card page-head">
        <div class="page-head-id">${when(current, () => html`<span class="sq sq-${current!.tone}">${icon(current!.icon, 20)}</span>`)}<div class="title"><h1>${o.title}</h1>${when(o.subtitle, () => html`<div class="sub">${o.subtitle}</div>`)}</div></div>
        ${when(o.actions, () => html`<div class="row page-head-actions">${o.actions}</div>`)}
      </section>`)}
      ${when(v.path === '/' || v.path === '/my-day', () => policiesToAccept(v.app, v.user).slice(0, 2).map((p) => html`<section class="card photo-nudge"><span class="small" style="flex:1;min-width:200px"><b>Please read and accept: ${p.title}</b> (version ${p.version}).${p.accepted_at ? ' It has changed since you accepted it.' : ''}</span><a class="btn btn-sm btn-primary" href="/policies/${p.id}">Read it</a></section>`))}
      ${when(!hasPhoto(v.user.id) && (v.path === '/' || v.path === '/my-day'), () => html`<section class="card photo-nudge">${avatar(v.user.full_name, v.user.id)}<span class="small" style="flex:1;min-width:200px"><b>Add your photo.</b> It shows beside your name everywhere, so colleagues can see who did what.</span><label class="btn btn-sm btn-primary" style="cursor:pointer">Add my photo<input type="file" accept="image/jpeg,image/png,image/webp" data-photo-upload="/people/${v.user.id}/photo" hidden></label></section>`)}
      ${when(tracked && !acked && (v.path === '/' || v.path === '/my-day' || v.path === '/near' || v.path.startsWith('/presales')), () => html`<section class="card track-note"><h2>Your position during working hours</h2><p class="small" style="margin:6px 0 10px">LoyalFlow records where you are when you check in, each time you save a visit, when you check out, and every few minutes while LoyalFlow is open on your phone between check-in and check-out. Nothing is recorded after you check out. Your manager can see it, and you can see exactly the same under <b>My trail</b>.</p><button class="btn btn-primary btn-sm" data-post="/track/ack">I have read this</button></section>`)}${when(v.path === '/' || v.path === '/my-day', () => winsStrip(buildWall(v.app, v.user)))}${o.body}
    </main>
    ${side}
    <nav class="mobile-nav" aria-label="Mobile">${mobile.slice(0, 2).map(mobileLink)}${mobilePunch}${mobile.slice(2).map(mobileLink)}</nav>
  </div>
</div>
<div class="drawer-root" id="drawer-root" aria-hidden="true"><button class="drawer-scrim" data-close-drawer aria-label="Close panel"></button><div class="drawer" id="drawer" role="dialog"></div></div>
<div class="modal-root" id="modal-root" aria-hidden="true"><div class="modal" id="modal" role="dialog"></div></div>
<div id="toast-root"></div>
<script id="lf-config" type="application/json">${jsonScript(cfg)}</script>
<script src="/static/app.js?v=${ASSET_V}" defer></script>
</body></html>`;
}

/** Shell for signed-out pages (login, reset, rating). */
export function publicPage(o: { title: string; body: HtmlValue; narrow?: boolean }): Raw {
  return html`<!doctype html><html lang="en"><head>${HEAD(`${o.title} · LoyalFlow`)}</head>
<body style="background:var(--ground)">${o.body}<div id="toast-root"></div><script id="lf-config" type="application/json">${jsonScript({ user: null, csrf: '' })}</script><script src="/static/app.js?v=${ASSET_V}" defer></script></body></html>`;
}

/** A drawer/modal partial: the HTML fragment that app.js injects into the side panel. */
export function drawer(o: { title: HtmlValue; meta?: HtmlValue; body: HtmlValue; foot?: HtmlValue; href?: string }): Raw {
  return html`<div class="drawer-head">
    <div class="row between"><div class="row" style="gap:8px;min-width:0;flex:1">${when(o.href, () => html`<a class="pill pill-ink" href="${o.href}" style="text-decoration:none">${icon('arrow', 12)} Open page</a>`)}</div><button class="btn btn-ghost btn-icon" data-close-drawer aria-label="Close">${icon('x', 18)}</button></div>
    <h2 style="font-size:18px">${o.title}</h2>${when(o.meta, () => html`<div class="row small muted">${o.meta}</div>`)}
  </div>
  <div class="drawer-body">${o.body}</div>
  ${when(o.foot, () => html`<div class="drawer-foot">${o.foot}</div>`)}`;
}

export function modal(o: { title: HtmlValue; body: HtmlValue }): Raw {
  return html`<div class="row between"><h2 style="font-size:18px">${o.title}</h2><button class="btn btn-ghost btn-icon" data-close-modal aria-label="Close">${icon('x', 18)}</button></div>${o.body}`;
}

export function greeting(now: Date, name: string): string {
  const h = (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) / 60 % 24;
  const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `${part}, ${name}`;
}

export function todayLine(now: Date): string { return fmtDateFull(now); }

export function csrfField(v: View): Raw { return html`<input type="hidden" name="_csrf" value="${v.csrf}">`; }

export function errorPage(status: number, message: string, v?: View): Raw {
  const body = html`<div class="card" style="max-width:560px;margin:40px auto;text-align:center;display:flex;flex-direction:column;gap:12px;align-items:center">
    <span style="font-size:40px">${status === 404 ? '🧭' : status === 403 ? '🔒' : '🛠️'}</span>
    <h2>${status === 404 ? 'That page does not exist' : status === 403 ? 'Not allowed' : 'Something went wrong'}</h2>
    <p class="muted">${message}</p>
    <a class="btn btn-primary" href="/">Back to Today</a>
  </div>`;
  return v ? page(v, { title: status === 404 ? 'Not found' : status === 403 ? 'Not allowed' : 'Error', body, noSearch: true }) : publicPage({ title: 'Error', body });
}

export { raw };
