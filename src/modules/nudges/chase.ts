// What is waiting, and on whom. One list worked out from the orders, payments, purchases and assets as they stand, so nobody
// has to chase by hand: each person gets their own list every morning, and the COO and CEO get one summary of what is stuck.
import { missedOpen as missedCalls, supportLeads as callLeads } from '../telephony/service.ts';
import { dueCount as lateDue } from '../hr/discipline.ts';
import { approvers as kbApprovers, waitingCount as kbWaiting, openFlags as kbOpenFlags } from '../kb/service.ts';
import type { App } from '../../app.ts';
import { getSetting, shiftByCode, holidaySet } from '../../lib/settings.ts';
import { isWorkingDay, localDateString, inr } from '../../lib/time.ts';
import { deptCode, isExecutive } from '../../lib/scope.ts';
import { listEmployees, type Employee } from '../people/model.ts';
import { listOrders, listPayments, STAGE_NAME } from '../orders/service.ts';
import { shipping, payCleared, canVerify } from '../orders/dispatch.ts';
import { making } from '../orders/making.ts';
import { owedToVendors, listPurchases } from '../orders/supply.ts';
import { listAssets, listTransfers, assetsOf, canManage as canManageAssets, heldByLeavers, hrPeople } from '../assets/service.ts';
import { isAccounts } from '../money/service.ts';
import { openChecklists } from '../people/checklists.ts';
import { claim } from './service.ts';

export interface Waiting { key: string; text: string; link: string; tone: 'warn' | 'crit' | 'accent'; n: number; who: string }
const days = (iso: string | null | undefined, now: Date): number => (iso ? Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000) : 0);
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Everything in the company that is waiting on somebody, with the team or person it is waiting on. */
export function allWaiting(app: App, now = new Date()): (Waiting & { owners: string[]; team: string })[] {
  const out: (Waiting & { owners: string[]; team: string })[] = []; const today = localDateString(now); const soon = localDateString(new Date(now.getTime() + 7 * 86_400_000)); const month = localDateString(new Date(now.getTime() + 30 * 86_400_000));
  const coo = app.db.get<Employee>('SELECT * FROM employees WHERE id = ?', [getSetting(app.db, 'company').cooId]); if (!coo) return out;
  const dept = (code: string): string[] => app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = ? AND e.status = 'active'", [code]).map((r) => r.id);
  const add = (team: string, owners: string[], key: string, n: number, text: string, link: string, tone: Waiting['tone'] = 'warn'): void => { if (n > 0 && owners.length) out.push({ key, n, text, link, tone, who: team, team, owners: [...new Set(owners)] }); };
  const name = (id: string): string => app.db.get<{ n: string }>('SELECT full_name AS n FROM employees WHERE id = ?', [id])?.n || id;

  // ----- payments and orders -----
  const unclaimed = listPayments(app, { status: 'open' }).filter((p) => days(`${p.paid_on}T00:00:00+05:30`, now) >= 2);
  add('Sales', [...dept('SAL'), ...dept('PRE')], 'unclaimed', unclaimed.length, `${plural(unclaimed.length, 'payment')} in the bank for 2 days or more with nobody claiming ${unclaimed.length === 1 ? 'it' : 'them'}: ${inr(unclaimed.reduce((n, p) => n + p.left, 0))}`, '/orders/payments', unclaimed.some((p) => days(`${p.paid_on}T00:00:00+05:30`, now) >= 5) ? 'crit' : 'warn');
  const orders = listOrders(app, coo).filter((o) => o.stage !== 'closed'); const prd = dept('PRD'); const acc = dept('ACC'); const verifiers = listEmployees(app.db, { status: 'active' }).filter((e) => canVerify(app, e) && deptCode(app.db, e) === 'ACC').map((e) => e.id);
  const byOwner = new Map<string, { call: string[]; pay: string[]; plan: string[] }>(); const own = (id: string) => { if (!byOwner.has(id)) byOwner.set(id, { call: [], pay: [], plan: [] }); return byOwner.get(id)!; };
  const notTaken: string[] = [], design: string[] = [], making_: string[] = [], toGo: string[] = [], late: string[] = [], verify: string[] = [], blocked: string[] = [];
  for (const o of orders) {
    const s = shipping(app, o.id); const m = making(app, o.id); const tag = `${o.customer} (${o.id})`;
    if (!o.welcome_call_at && days(o.created_at, now) >= 1) own(o.owner_id).call.push(tag);
    if (!s.pay_confirmed_at && !s.pay_verified_at && (o.balance <= 0.5 || o.stage === 'ready' || !!s.dispatched_at)) own(o.owner_id).pay.push(tag);
    if (s.pay_confirmed_at && !s.pay_verified_at) verify.push(tag);
    if (s.dispatched_at && !s.impl_planned_at && days(s.dispatched_at, now) >= 2) own(o.owner_id).plan.push(tag);
    if (s.dispatched_at) { if (!s.delivered_at && ((s.expected_on && s.expected_on < today) || days(s.dispatched_at, now) >= 7)) late.push(tag); continue; }
    if (!m.started_at) { if (days(o.created_at, now) >= 2 && o.stage === 'placed') notTaken.push(tag); }
    else if (m.design_status === 'sent' && days(m.design_sent_at, now) >= 3) design.push(tag);
    else if (m.making_at && !m.binding_at && days(m.making_at, now) >= 5) making_.push(tag);
    if (o.stage === 'ready' || (m.binding_at && !s.dispatched_at)) { if (payCleared(s)) toGo.push(tag); else blocked.push(tag); }
  }
  const list = (a: string[]): string => (a.length <= 3 ? a.join(', ') : `${a.slice(0, 3).join(', ')} and ${a.length - 3} more`);
  for (const [id, w] of byOwner) {
    add(name(id), [id], `call:${id}`, w.call.length, `${plural(w.call.length, 'welcome call')} not made: ${list(w.call)}`, '/orders');
    add(name(id), [id], `pay:${id}`, w.pay.length, `Full payment to confirm on ${plural(w.pay.length, 'order')}: ${list(w.pay)}`, '/orders');
    add(name(id), [id], `plan:${id}`, w.plan.length, `Implementation not planned, 2 days or more after dispatch: ${list(w.plan)}`, '/orders');
  }
  add('Accounts', verifiers.length ? verifiers : acc, 'verify', verify.length, `Full payment waiting to be verified on ${plural(verify.length, 'order')}: ${list(verify)}`, '/orders');
  add('Production', prd, 'nottaken', notTaken.length, `${plural(notTaken.length, 'order')} placed 2 days or more ago and not taken up: ${list(notTaken)}`, '/orders');
  add('Production', prd, 'design', design.length, `Design sent 3 days or more ago, no answer from the customer: ${list(design)}. Call them.`, '/orders');
  add('Production', prd, 'making', making_.length, `In manufacturing for 5 days or more: ${list(making_)}`, '/orders');
  add('Production', prd, 'togo', toGo.length, `Ready and paid, waiting to be dispatched: ${list(toGo)}`, '/orders', 'crit');
  add('Production', prd, 'late', late.length, `Dispatched and not confirmed delivered in time: ${list(late)}`, '/orders', 'crit');
  add('COO', [coo.id], 'blocked', blocked.length, `Ready but full payment is not verified: ${list(blocked)}`, '/orders');

  // ----- buying -----
  const pur = listPurchases(app, true); const asked = pur.filter((p) => p.status === 'draft'); const toOrder = pur.filter((p) => p.status === 'approved' && !p.category); const toReceive = pur.filter((p) => p.status === 'approved' && !!p.category);
  const toApprove = pur.filter((p) => p.status === 'requested' && days(p.requested_at, now) >= 1);
  add('COO or CEO', [coo.id, getSetting(app.db, 'company').ceoId].filter(Boolean), 'approve', toApprove.length, `${plural(toApprove.length, 'purchase')} waiting a day or more for approval: ${inr(toApprove.reduce((n, p) => n + p.total, 0))}`, '/approvals');
  add('Accounts', acc, 'asked', asked.length, `${plural(asked.length, 'request')} from Production to buy materials: add the vendor and rates`, '/purchases');
  add('Accounts', acc, 'toorder', toOrder.length, `${plural(toOrder.length, 'approved purchase')} to be ordered from the vendor`, '/purchases');
  for (const id of new Set(toReceive.map((p) => p.requested_by || ''))) { const mine = toReceive.filter((p) => p.requested_by === id); if (id) add(name(id), [id], `receive:${id}`, mine.length, `${plural(mine.length, 'approved office purchase')} to buy and record as received`, '/office'); }
  const owed = owedToVendors(app); const due = owed.filter((o) => o.next_due && o.next_due <= soon); const overdue = owed.reduce((n, o) => n + o.overdue, 0);
  add('Accounts', acc, 'owed', owed.length, `${inr(owed.reduce((n, o) => n + o.amount, 0))} owed to ${plural(owed.length, 'vendor')}${overdue ? `, ${inr(overdue)} past the date agreed` : due.length ? `, ${plural(due.length, 'bill')} due within 7 days` : ''}`, '/office', overdue ? 'crit' : 'warn');

  // ----- assets -----
  const hr = hrPeople(app); const transfers = listTransfers(app, { pending: true }); const unconfirmed = listAssets(app, { state: 'unconfirmed' }); const gone = heldByLeavers(app); const all = listAssets(app);
  add('HR', hr, 'handover', transfers.length, `${plural(transfers.length, 'asset handover')} waiting for approval`, '/assets/transfers');
  add('HR', hr, 'declared', unconfirmed.length, `${plural(unconfirmed.length, 'asset')} entered by employees, to confirm`, '/assets/all?state=unconfirmed');
  add('HR', hr, 'leavers', gone.size, `${plural(gone.size, 'asset')} still in the name of people who have left`, '/assets/all?state=left', 'crit');
  const warranty = all.filter((a) => a.warranty_until && a.warranty_until >= today && a.warranty_until <= month); const renew = all.filter((a) => a.renews_on && a.renews_on <= localDateString(new Date(now.getTime() + 14 * 86_400_000)));
  add('HR', hr, 'warranty', warranty.length, `Warranty ends within 30 days: ${list(warranty.map((a) => `${a.name} (${a.tag})`))}`, '/assets/all', 'accent');
  add('HR', hr, 'renew', renew.length, `Renewal due within 14 days: ${list(renew.map((a) => a.name))}`, '/assets/all?kind=digital', 'accent');
  const unused = all.filter((a) => a.kind === 'digital' && a.monthly_cost > 0 && a.used < a.seats);
  add('HR', hr, 'seats', unused.length, `Paid seats nobody is using: ${list(unused.map((a) => `${a.name} (${a.seats - a.used})`))}`, '/reports/assets-subscriptions', 'accent');
  for (const r of app.db.all<{ id: string; n: number }>("SELECT h.employee_id AS id, COUNT(*) AS n FROM asset_holders h JOIN assets a ON a.id = h.asset_id JOIN employees e ON e.id = h.employee_id WHERE h.returned_at IS NULL AND h.ack_at IS NULL AND a.status = 'active' AND a.confirmed = 1 AND e.status = 'active' AND h.given_at < ? GROUP BY h.employee_id", [new Date(now.getTime() - 86_400_000).toISOString()]))
    add(name(r.id), [r.id], `ack:${r.id}`, r.n, `${plural(r.n, 'asset')} given to you and not confirmed: press "I have received this"`, '/assets', 'accent');

  { const kbWait = kbWaiting(app); add('Support lead', kbApprovers(app), 'kb', kbWait, `${plural(kbWait, 'knowledge base entry', 'knowledge base entries')} waiting to be checked`, '/kb'); const kbWrong = kbOpenFlags(app).length; add('Support lead', kbApprovers(app), 'kb-wrong', kbWrong, `${plural(kbWrong, 'knowledge base answer')} reported as wrong`, '/kb'); }
  { const missed = missedCalls(app); add('Support lead', callLeads(app), 'calls-missed', missed, `${plural(missed, 'missed call')} nobody has rung back`, '/calls?show=missed', 'crit'); }
  { const due = lateDue(app); add('HR', hrPeople(app), 'late-due', due, `${plural(due, 'person', 'people')} due a late-coming warning or plan`, '/attendance/late'); }
  // ----- approvals and tasks, so this one page is the whole list of what a person has to do -----
  for (const r of app.db.all<{ id: string; n: number; amount: number; oldest: string }>("SELECT assignee_id AS id, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount, MIN(created_at) AS oldest FROM tasks WHERE kind = 'approval' AND status = 'open' AND assignee_id IS NOT NULL AND type NOT IN ('purchase') GROUP BY assignee_id"))
    add(name(r.id), [r.id], `approvals:${r.id}`, r.n, `${plural(r.n, 'request')} waiting for your decision${days(r.oldest, now) >= 2 ? `, the oldest for ${days(r.oldest, now)} days` : ''}`, '/approvals', days(r.oldest, now) >= 2 ? 'crit' : 'warn');
  for (const r of app.db.all<{ id: string; n: number; oldest: string }>("SELECT assignee_id AS id, COUNT(*) AS n, MIN(due_at) AS oldest FROM tasks WHERE kind = 'task' AND status = 'open' AND assignee_id IS NOT NULL AND due_at IS NOT NULL AND due_at < ? GROUP BY assignee_id", [new Date(now.getTime() - 86_400_000).toISOString()]))
    add(name(r.id), [r.id], `tasks:${r.id}`, r.n, `${plural(r.n, 'task')} past the due date`, '/tasks', 'warn');

  // ----- joining and leaving checklists -----
  for (const c of openChecklists(app)) { const old = days(c.created_at, now) >= (c.kind === 'leaving' ? 1 : 3); if (old && c.left > 0) add('HR', hr, `check:${c.id}`, c.left, `${c.kind === 'leaving' ? 'Leaving' : 'Joining'} checklist for ${c.name}: ${plural(c.left, 'step')} left`, `/people/checklists/${c.id}`, c.kind === 'leaving' ? 'crit' : 'warn'); }
  return out;
}
/** What is waiting on this one person. */
export function waitingFor(app: App, u: Employee, now = new Date()): Waiting[] { return allWaiting(app, now).filter((w) => w.owners.includes(u.id)).map(({ owners: _o, team: _t, ...w }) => w); }
/** For the people who run the company: everything that is stuck, grouped by the team it is stuck with. */
export function stuckByTeam(app: App, now = new Date()): { team: string; items: Waiting[] }[] {
  const order = ['COO', 'COO or CEO', 'Sales', 'Accounts', 'Production', 'HR', 'With one person'];
  // Things waiting on one named person are gathered under one heading, each line starting with the name, so the page stays short.
  const m = new Map<string, Waiting[]>(); for (const { owners: _o, team, ...w } of allWaiting(app, now)) { const t = order.includes(team) ? team : 'With one person'; if (!m.has(t)) m.set(t, []); m.get(t)!.push(t === team ? w : { ...w, text: `${team}: ${w.text.replace(/waiting for your decision/, 'waiting for a decision').replace(/given to you and not confirmed.*$/, 'given and not confirmed by them')}` }); } return [...m.entries()].map(([team, items]) => ({ team, items })).sort((a, b) => (order.indexOf(a.team) < 0 ? 99 : order.indexOf(a.team)) - (order.indexOf(b.team) < 0 ? 99 : order.indexOf(b.team)) || a.team.localeCompare(b.team));
}
export const seesAllWaiting = (app: App, u: Employee): boolean => isExecutive(u);

/** Once each working morning: each person gets their own list, and the COO and CEO get the summary of what is stuck and with whom. */
export function chaseDigest(app: App, now = new Date()): number {
  const day = localDateString(now); const holidays = holidaySet(app.db); const all = allWaiting(app, now); let sent = 0; const company = getSetting(app.db, 'company');
  const people = listEmployees(app.db, { status: 'active' }); const exec = new Set([company.cooId, company.ceoId].filter(Boolean));
  for (const e of people) {
    if (!isWorkingDay(now, shiftByCode(app.db, e.shift_code), holidays)) continue; const mine = all.filter((w) => w.owners.includes(e.id));
    if (exec.has(e.id)) {
      if (!all.length || !claim(app, `chase:${day}:${e.id}`)) continue; const teams = stuckByTeam(app, now);
      app.notify.send({ employeeId: e.id, title: `${plural(all.length, 'thing')} stuck today, with ${teams.map((t) => t.team).slice(0, 4).join(', ')}${teams.length > 4 ? ' and others' : ''}`, body: teams.map((t) => `${t.team}: ${t.items.map((i) => i.text).join(' | ')}`).join('\n').slice(0, 1400), link: '/waiting', kind: all.some((w) => w.tone === 'crit') ? 'warn' : 'info', email: false }); sent++; continue;
    }
    if (!mine.length || !claim(app, `chase:${day}:${e.id}`)) continue;
    app.notify.send({ employeeId: e.id, title: `${plural(mine.length, 'thing')} waiting on you today`, body: mine.map((w) => `• ${w.text}`).join('\n').slice(0, 1200), link: '/waiting', kind: mine.some((w) => w.tone === 'crit') ? 'warn' : 'info', email: false }); sent++;
  }
  return sent;
}
