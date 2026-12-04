import { punch } from '../modules/hr/punch.ts';
import { getEmployee } from '../modules/people/model.ts';
import { balances as leaveBalances, policyOn } from '../modules/hr/leave.ts';
import * as lists from '../lib/lists.ts';
import { myTargets, personTeams } from '../modules/brief/people-targets.ts';
import { monthName } from '../modules/brief/service.ts';
import { buildHome } from '../modules/brief/home.ts';
import { homePage } from '../ui/pages/home.ts';
import { isCompanyLevel } from '../modules/brief/service.ts';
import { overviewResponse } from './brief.ts';
import { myItems, styleOf, today as dsrToday } from '../modules/dsr/service.ts';
import { pendingFor, openSession } from '../modules/work/service.ts';
import type { App } from '../app.ts';
import { recordPing } from '../modules/geo/service.ts';
import { buildWall, cheer } from '../modules/wins/service.ts';
import { winsPage } from '../ui/pages/wins.ts';
import { Router, htmlResponse, json, HttpError } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { listInstances, instanceSteps } from '../modules/sops/service.ts';
import { listTickets, slaState, listDevIssues } from '../modules/desk/service.ts';
import { listDeals } from '../modules/sales/service.ts';
import { listWorkOrders } from '../modules/production/service.ts';
import { listTasks } from '../modules/tasks/service.ts';
import { unreadNotifications, unreadCount, markAllRead } from '../lib/notify.ts';
import { companyPage, tilesFor, redStreak, type Tile } from '../modules/kpi/engine.ts';
import { personKpis, managerTiles, EXEC_TODAY_TILES } from '../modules/kpi/views.ts';
import { getSetting } from '../lib/settings.ts';
import { localDateString, addDays, toLocal, fmtDate } from '../lib/time.ts';
import { scopeFor } from '../lib/scope.ts';
import { todayPage, type TodayData } from '../ui/pages/today.ts';
import { page } from '../ui/layout.ts';
import { html, when } from '../lib/html.ts';
import { empty, icon } from '../ui/components.ts';
import { relativeAge } from '../lib/time.ts';
import { done, fail, view, str, user, type RCtx } from './helpers.ts';
import { audit } from '../lib/audit.ts';
import { dayValue } from '../modules/hr/attendance.ts';
import { recomputeMonth } from '../modules/hr/attendance-rules.ts';

/** Consecutive working days (ending yesterday or today) on which every SOP step was done on time. */
export function onTimeStreak(app: App, employeeId: string, now = new Date()): number {
  const rows = listInstances(app, { assigneeId: employeeId, from: localDateString(addDays(now, -60)), to: localDateString(now), limit: 1000 });
  const byDate = new Map<string, boolean>();
  for (const r of rows) {
    const steps = instanceSteps(r);
    const allOnTime = steps.length > 0 && steps.every((s) => s.done && s.onTime);
    byDate.set(r.date, (byDate.get(r.date) ?? true) && allOnTime);
  }
  let streak = 0;
  const today = localDateString(now);
  for (let i = 0; i <= 60; i++) {
    const d = localDateString(addDays(now, -i));
    if (!byDate.has(d)) { if (d === today) continue; else if (i < 3) continue; else break; }
    if (byDate.get(d)) streak++; else if (d === today) continue; else break;
  }
  return streak;
}

export function leaveBalance(app: App, employeeId: string, now = new Date()): TodayData['leave'] {
  // From the start of the leave policy the balance is what has been credited so far this calendar year.
  const day = localDateString(now); const me = policyOn(app, day) ? getEmployee(app.db, employeeId) : undefined;
  if (me) return leaveBalances(app, me, day).map((b) => ({ code: b.type, label: b.label, quota: b.credited + b.adjusted, used: b.used, active: true }));
  const lp = toLocal(now);
  const fyStart = `${lp.m >= 4 ? lp.y : lp.y - 1}-04-01`;
  const used = app.db.all<{ type: string; days: number }>("SELECT type, SUM(days) AS days FROM leave_requests WHERE employee_id = ? AND status = 'approved' AND from_date >= ? GROUP BY type", [employeeId, fyStart]);
  const u = (t: string) => used.find((r) => r.type === t)?.days || 0;
  // Types that are switched off still show while someone has used days against them this year.
  return lists.allItems('hr.leaveTypes').filter((t) => t.active || u(t.value) > 0).map((t) => ({ code: t.value, label: t.label, quota: t.n ?? 0, used: u(t.value), active: t.active }));
}

export function buildToday(app: App, me: Employee, deptCode: string, now = new Date()): TodayData {
  const today = localDateString(now);
  const scope = scopeFor(app.db, me);
  const isManager = scope.level !== 'self';
  const runs = listInstances(app, { assigneeId: me.id, date: today, limit: 20 });
  const tickets = ['SUP', 'DEV', 'QA'].includes(deptCode) || isManager ? listTickets(app, { status: 'open', assigneeId: me.id, limit: 20 }).sort((a, b) => (a.resolve_due_at || '9').localeCompare(b.resolve_due_at || '9')) : [];
  const issues = ['DEV', 'QA'].includes(deptCode) ? listDevIssues(app, { assigneeId: me.id }).filter((i) => i.status !== 'released') : [];
  const deals = ['SAL', 'PRE'].includes(deptCode) || me.id === getSetting(app.db, 'company').salesHeadId ? listDeals(app, { ownerIds: [me.id], open: true, limit: 50 }) : [];
  const overdueFollowups = deals.filter((d) => d.next_step_due && d.next_step_due < today).length;
  // Jobs still on the floor only: a job already dispatched is no longer this person's to do.
  const orders = deptCode === 'PRD' ? listWorkOrders(app, { open: true, limit: 200 }).filter((w) => w.stage !== 'dispatched' && (w.assignee_id === me.id || me.functional_role !== 'ic')) : [];
  const tasks = listTasks(app, { assigneeId: me.id, kind: 'task', status: ['open', 'in_progress'], limit: 20 });
  const approvals = listTasks(app, { assigneeId: me.id, kind: 'approval', status: ['open'], limit: 20 });
  const myRequests = listTasks(app, { requesterId: me.id, kind: 'approval', limit: 5 }).filter((t) => t.created_at >= addDays(now, -30).toISOString());
  // Support: one place on Home for tickets and tasks. A lead sees the team's and anything nobody owns yet; everyone else sees their own.
  let desk: TodayData['desk'];
  if (deptCode === 'SUP') {
    const team = isManager; const ids = new Set(scope.people);
    const rank = (t: ReturnType<typeof listTickets>[number]): number => ({ breach: 0, warn: 1, ok: 2, none: 3, met: 4, missed: 4 }[slaState(t, now).state]);
    const all = (team ? listTickets(app, { status: 'open', limit: 500 }).filter((t) => t.type !== 'implementation' && (!t.assignee_id || ids.has(t.assignee_id))) : tickets).slice().sort((a, b) => rank(a) - rank(b) || (a.resolve_due_at || '9').localeCompare(b.resolve_due_at || '9'));
    const allTasks = team ? listTasks(app, { kind: 'task', status: ['open', 'in_progress'], limit: 500 }).filter((t) => t.assignee_id && ids.has(t.assignee_id)) : tasks;
    desk = { team, tickets: all.slice(0, 8), ticketTotal: all.length, unowned: all.filter((t) => !t.assignee_id).length, tasks: allTasks.slice(0, 8), taskTotal: allTasks.length };
  }
  const notifications = unreadNotifications(app.db, me.id, 8).filter((n) => !n.read_at).slice(0, 5);
  const attendance = app.db.get<{ check_in: string | null; check_out: string | null; work_mode: string; break_seconds: number; break_count: number }>('SELECT check_in, check_out, work_mode, break_seconds, break_count FROM attendance WHERE employee_id = ? AND date = ?', [me.id, today]) || null;
  const myTiles = isManager ? [] : tilesFor(app, personKpis(deptCode), { type: 'employee', id: me.id }, now);

  let teamTiles: Tile[] = [];
  const alerts: TodayData['alerts'] = [];
  if (scope.level === 'company') {
    teamTiles = tilesFor(app, EXEC_TODAY_TILES, { type: 'company', id: 'company' }, now);
    for (const band of companyPage(app, { type: 'company', id: 'company' }, now)) for (const t of band.tiles) {
      if (t.rag === 'crit') {
        const streak = redStreak(app, t.key, { type: 'company', id: 'company' }, now);
        alerts.push({ text: `${t.name} is red at ${t.display}${streak >= 2 ? ` (${streak} weeks running)` : ''}`, href: `/kpi/${t.key}`, tone: 'crit' });
      }
    }
  } else if (scope.level === 'team') {
    teamTiles = tilesFor(app, managerTiles(deptCode), { type: 'department', id: me.department_id }, now);
    for (const t of teamTiles) if (t.rag === 'crit') alerts.push({ text: `${t.name} is red at ${t.display}`, href: `/kpi/${t.key}?scope=department&id=${me.department_id}`, tone: 'crit' });
  }
  if (isManager) {
    const ids = [...scope.people];
    const breached = listTickets(app, { status: 'open', assigneeIds: ids, limit: 500 }).filter((t) => t.type !== 'implementation' && slaState(t, now).state === 'breach');
    if (breached.length) alerts.push({ text: `${breached.length} ticket${breached.length === 1 ? '' : 's'} past SLA${scope.level === 'company' ? ' across the company' : ' in your team'}`, href: '/desk?sla=breach', tone: 'crit' });
    const stale = listDeals(app, { ownerIds: ids, open: true, limit: 500 }).filter((d) => (d.days_in_stage || 0) > 14 && d.stage !== 'new');
    if (stale.length) alerts.push({ text: `${stale.length} deal${stale.length === 1 ? '' : 's'} stuck over 14 days in a stage`, href: '/pipeline?stale=1', tone: 'warn' });
    if (scope.level === 'company' || deptCode === 'PRD') {
      const late = listWorkOrders(app, { open: true, limit: 500 }).filter((w) => w.promised_date && w.promised_date < today && !['dispatched', 'delivered'].includes(w.stage));
      if (late.length) alerts.push({ text: `${late.length} work order${late.length === 1 ? '' : 's'} past the promised date`, href: '/production?late=1', tone: 'warn' });
    }
    const overdueSops = listInstances(app, { assigneeIds: ids, status: 'open', from: localDateString(addDays(now, -7)), to: today, limit: 500 }).filter((i) => i.due_at < now.toISOString());
    if (overdueSops.length) alerts.push({ text: `${overdueSops.length} SOP checklist${overdueSops.length === 1 ? '' : 's'} overdue${scope.level === 'company' ? '' : ' in your team'}`, href: '/sops?filter=overdue', tone: 'warn' });
  }
  const oldApprovals = approvals.filter((t) => t.created_at < addDays(now, -2).toISOString());
  if (oldApprovals.length) alerts.push({ text: `${oldApprovals.length} approval${oldApprovals.length === 1 ? '' : 's'} waiting on you for more than 2 days`, href: '/approvals', tone: 'warn' });

  return { now, runs, streak: onTimeStreak(app, me.id, now), tickets, issues, deals, overdueFollowups, orders, tasks, approvals, myRequests, notifications, attendance, desk, myTiles, alerts, teamTiles, leave: leaveBalance(app, me.id, now), pwChanged: false };
}

export function register(r: Router<Employee>, app: App): void {
  const myDay = (ctx: Parameters<Parameters<typeof r.get>[1]>[0]) => {
    const v = view(ctx);
    const d = buildToday(app, v.user, v.deptCode);
    d.pwChanged = ctx.query.get('pw') === '1';
    d.dsr = myItems(app, v.user.id, dsrToday());
    d.dsrHourly = styleOf(app, v.user.department_id) === 'hourly';
    d.targets = myTargets(app, v.user); d.targetMonth = monthName(dsrToday().slice(0, 7), true);
    d.work = { pending: pendingFor(app, v.user.id, dsrToday()), current: openSession(app, v.user.id) || null };
    return htmlResponse(todayPage(v, d));
  };
  // The people who run the company land on the company overview; their own day is one tab along.
  // The people who run the company land on Home: today across every team. Older links to the overview at this address (with a month or a view) still open it.
  r.get('/', (ctx) => {
    if (!isCompanyLevel(user(ctx)) || ctx.query.get('pw') === '1') return myDay(ctx);
    if (ctx.query.get('view') || ctx.query.get('month') || ctx.query.get('compare') || ctx.query.get('range')) return overviewResponse(app, view(ctx), ctx.query.get('view'), ctx.query);
    const now = new Date(); return htmlResponse(homePage(view(ctx), buildHome(app, now), now, personTeams(app, user(ctx), dsrToday().slice(0, 7)).filter((t) => t.totals.some((x) => x.set > 0))));
  });
  r.get('/my-day', myDay);

  // The Wins wall: open to everyone.
  r.get('/wins', (ctx) => { const v = view(ctx); return htmlResponse(winsPage(v, buildWall(app, v.user))); });
  r.post('/wins/cheer', async (ctx) => {
    const b = await ctx.body();
    try { const w = cheer(app, user(ctx), str(b, 'key')); return json({ ok: true, cheers: w.cheers, by: w.cheers === 1 ? 'You congratulated' : `You and ${w.cheers - 1} more congratulated` }); }
    catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; }
  });

  r.post('/attendance/check-in', async (ctx) => attendance(ctx, app, 'in'));
  r.post('/attendance/check-out', async (ctx) => attendance(ctx, app, 'out'));

  // The person's own order for the app menu and their pinned pages.
  r.post('/me/menu', async (ctx) => {
    const me = user(ctx); const b = await ctx.body(); const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && /^[\w:.-]{1,40}$/.test(s)).slice(0, 40) : []);
    const value = JSON.stringify({ order: list(b.order), pins: [...new Set(list(b.pins))].slice(0, 12) });
    app.db.run("INSERT INTO user_prefs (employee_id, key, value, updated_at) VALUES (?, 'menu', ?, ?) ON CONFLICT(employee_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [me.id, value, new Date().toISOString()]);
    return done(ctx, {});
  });
  r.post('/me/lang', async (ctx) => {
    const body = await ctx.body();
    const lang = str(body, 'lang') === 'hi' ? 'hi' : 'en';
    app.db.run('UPDATE employees SET lang = ? WHERE id = ?', [lang, user(ctx).id]);
    return done(ctx, { reload: true });
  });

  // ----- Notifications on this phone or browser (web push) -----
  r.get('/push/key', () => htmlResponse(JSON.stringify({ ok: true, key: app.push.publicKey }), 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }));
  r.post('/push/subscribe', async (ctx) => {
    const me = user(ctx); const b = await ctx.body();
    try { app.push.subscribe(me.id, b as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }, String(ctx.req.headers['user-agent'] || '')); } catch (e) { return fail(ctx, 400, (e as Error).message); }
    return done(ctx, { toast: { title: 'Notifications are on for this device', kind: 'success' } });
  });
  r.post('/push/unsubscribe', async (ctx) => { const me = user(ctx); const b = await ctx.body(); app.push.unsubscribe(me.id, str(b, 'endpoint')); return done(ctx, { toast: { title: 'Notifications are off for this device', kind: 'info' } }); });
  r.post('/push/test', async (ctx) => {
    const me = user(ctx); const n = await app.push.toEmployee(me.id, { title: 'LoyalFlow notifications are working', body: 'This is a test sent by you.', link: '/notifications' });
    return n ? done(ctx, { toast: { title: `Test sent to ${n} device${n === 1 ? '' : 's'}`, body: 'It should appear within a few seconds.', kind: 'success' } }) : fail(ctx, 400, app.push.devices(me.id).length ? 'The test could not be delivered. Turn notifications off and on again on this device.' : 'Turn notifications on for this device first.');
  });
  r.get('/notifications', (ctx) => {
    const v = view(ctx);
    const rows = unreadNotifications(app.db, v.user.id, 60); const devices = app.push.devices(v.user.id);
    markAllRead(app.db, v.user.id);
    return htmlResponse(page(v, { title: 'Notifications', subtitle: 'Everything that was sent to you, newest first. Opening this page marks them read.', body: html`<section class="card push-card" data-push-card><div class="card-head"><h2>On this device</h2><span class="small muted" data-push-state>Checking…</span></div><p class="small muted" data-push-help style="margin:4px 0 10px">Get a notification on this phone or computer when something needs you, even when LoyalFlow is closed.</p><div class="row" style="gap:8px"><button class="btn btn-primary" type="button" data-push-on hidden>Turn on notifications</button><button class="btn" type="button" data-push-off hidden>Turn off on this device</button><button class="btn" type="button" data-post="/push/test" data-push-test hidden>Send a test</button></div>
      <div class="row" style="gap:8px;margin-top:12px;align-items:center"><button class="btn" type="button" data-sound-toggle>Sound</button><button class="btn" type="button" data-sound-test>Play the tone</button><span class="small muted">A short tone when a new alert arrives while LoyalFlow is open. Saved on this device only.</span></div>${when(devices.length, () => html`<p class="small muted" style="margin:10px 0 0">On for: ${devices.map((d) => d.label).join(', ')}</p>`)}</section>
      <section class="card">${rows.length ? html`<ul class="list">${rows.map((n) => html`<li><span class="dot dot-${n.kind === 'critical' ? 'crit' : n.kind === 'warn' ? 'warn' : n.kind === 'success' ? 'good' : 'accent'}"></span><a href="${n.link || '#'}" style="flex:1;min-width:0;text-decoration:none;color:inherit"><b style="display:block;font-size:13px;${n.read_at ? 'font-weight:500' : ''}">${n.title}</b><span class="small muted">${n.body}</span></a><span class="xs faint">${relativeAge(n.created_at)}</span>${icon('arrow', 16, 'faint')}</li>`)}</ul>` : empty('No notifications yet.', '🔔')}</section>` }));
  });

  // Asked every few seconds by the open page: the unread count, and anything newer than the last notification it has seen.
  r.get('/api/pulse', (ctx) => {
    const me = user(ctx); const after = Number(ctx.query.get('after'));
    const max = app.db.get<{ m: number | null }>('SELECT MAX(id) AS m FROM notifications WHERE employee_id = ?', [me.id])?.m || 0;
    const items = Number.isFinite(after) && ctx.query.get('after') !== null && ctx.query.get('after') !== ''
      ? app.db.all<{ id: number; title: string; body: string; link: string; kind: string }>('SELECT id, title, body, link, kind FROM notifications WHERE employee_id = ? AND id > ? ORDER BY id ASC LIMIT 5', [me.id, after]) : [];
    return htmlResponse(JSON.stringify({ ok: true, max, unread: unreadCount(app.db, me.id), items }), 200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  });
  r.get('/api/notifications', (ctx) => json({ ok: true, items: unreadNotifications(app.db, user(ctx).id, 50) }));
}

async function attendance(ctx: RCtx, app: App, kind: 'in' | 'out') {
  const me = user(ctx); const body = await ctx.body();
  try {
    // A punch from LoyalFlow carries a photo and the position; the position decides "Work onsite" or "Remote".
    const r = punch(app, me, kind, { lat: body.lat, lng: body.lng, accuracy: body.accuracy, photo: body.photo || body.photoFile });
    if (r.already) return done(ctx, { toast: { title: kind === 'in' ? 'Already punched in' : 'Already punched out', kind: 'info' } });
    recordPing(app, me, { lat: body.lat ? Number(body.lat) : null, lng: body.lng ? Number(body.lng) : null, accuracy: body.accuracy, source: kind === 'in' ? 'checkin' : 'checkout', at: r.at });
    const where = r.place.mode === 'onsite' ? `Work onsite: ${r.place.siteName}.` : r.place.mode === 'remote' ? 'Remote: outside the office.' : '';
    if (kind === 'in') return done(ctx, { reload: true, toast: { title: 'Checked in', body: `${where} ${r.late ? `${r.late} minutes after your start time.` : `Have a good day, ${me.full_name.split(' ')[0]}!`}`.trim(), kind: r.late ? 'warn' : 'success' } });
    return done(ctx, { reload: true, toast: { title: 'Checked out', body: `${where} See you tomorrow.`.trim(), kind: 'success' } });
  } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; }
}
