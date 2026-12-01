// Handing over a person's open work in one step: for someone who has left, moved team, or is away for long.
// Only open work moves. Closed deals, closed tickets and finished tasks stay under the name of the person who did them.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { can } from '../../lib/scope.ts';
import type { Employee } from './model.ts';
import { getEmployee } from './model.ts';

export interface HandoverKind { key: string; label: string; one: string; table: string; column: string; open: string; title: string; href: (id: string) => string; hint: string }
/** Every place LoyalFlow records "this is that person's to do". */
export const KINDS: HandoverKind[] = [
  { key: 'deals', label: 'Open deals', one: 'deal', table: 'deals', column: 'owner_id', open: "stage NOT IN ('won','lost')", title: 'title', href: (id) => `/deals/${id}`, hint: 'Deals not yet won or lost, with their follow-ups' },
  { key: 'customers', label: 'Customer accounts', one: 'customer', table: 'customers', column: 'owner_id', open: '1 = 1', title: 'name', href: (id) => `/customers/${id}`, hint: 'Customers this person looks after' },
  { key: 'tickets', label: 'Open tickets', one: 'ticket', table: 'tickets', column: 'assignee_id', open: "status IN ('new','assigned','in_progress','waiting_customer','waiting_dev')", title: 'subject', href: (id) => `/tickets/${id}`, hint: 'Support tickets not yet closed' },
  { key: 'issues', label: 'Development issues', one: 'issue', table: 'dev_issues', column: 'assignee_id', open: "status NOT IN ('released','cancelled')", title: 'title', href: (id) => `/dev/${id}`, hint: 'Issues not yet released' },
  { key: 'orders', label: 'Work orders', one: 'work order', table: 'work_orders', column: 'assignee_id', open: "stage NOT IN ('dispatched','delivered')", title: 'id', href: (id) => `/work-orders/${id}`, hint: 'Orders not yet dispatched' },
  { key: 'tasks', label: 'Tasks and approvals', one: 'task', table: 'tasks', column: 'assignee_id', open: "status IN ('open','in_progress')", title: 'title', href: () => '/tasks', hint: 'Open tasks, and approvals waiting for this person' },
  { key: 'projects', label: 'Projects', one: 'project', table: 'projects', column: 'owner_id', open: "status = 'active'", title: 'name', href: () => '/dev', hint: 'Active projects this person owns' },
  { key: 'applications', label: 'Hiring: candidates', one: 'candidate', table: 'applications', column: 'owner_id', open: "status IN ('active','on_hold')", title: 'id', href: (id) => `/hire/app/${id}`, hint: 'Candidates this person is looking after' },
  { key: 'recruiting', label: 'Hiring: vacancies as recruiter', one: 'vacancy', table: 'requisitions', column: 'recruiter_id', open: "status NOT IN ('closed','cancelled','filled','rejected')", title: 'title', href: (id) => `/hire/req/${id}`, hint: 'Vacancies where this person is the recruiter' },
  { key: 'hiring', label: 'Hiring: vacancies as hiring manager', one: 'vacancy', table: 'requisitions', column: 'hiring_manager_id', open: "status NOT IN ('closed','cancelled','filled','rejected')", title: 'title', href: (id) => `/hire/req/${id}`, hint: 'Vacancies where this person is the hiring manager' },
  { key: 'onboarding', label: 'Onboarding steps', one: 'step', table: 'onboarding_items', column: 'owner_id', open: 'done_at IS NULL', title: 'label', href: () => '/hire', hint: 'Joining steps still to be done' },
  { key: 'reports', label: 'People who report to them', one: 'person', table: 'employees', column: 'reporting_manager_id', open: "status = 'active'", title: 'full_name', href: (id) => `/people/${id}`, hint: 'Their manager becomes the new owner' },
  { key: 'departments', label: 'Departments they head', one: 'department', table: 'departments', column: 'hod_id', open: '1 = 1', title: 'name', href: () => '/people', hint: 'The new owner becomes head of department' }
];
export interface HandoverLine { kind: HandoverKind; count: number; sample: { id: string; title: string }[] }

export function canHandOver(app: App, actor: Employee): boolean { return can(app.db, actor, 'people.admin'); }

/** What a person still has open, by kind. Kinds with nothing are left out. */
export function openWorkOf(app: App, employeeId: string): HandoverLine[] {
  return KINDS.map((k) => {
    const count = app.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${k.table} WHERE ${k.column} = ? AND ${k.open}`, [employeeId])?.n || 0;
    const sample = count ? app.db.all<{ id: string; title: string }>(`SELECT id, ${k.title} AS title FROM ${k.table} WHERE ${k.column} = ? AND ${k.open} ORDER BY rowid DESC LIMIT 4`, [employeeId]) : [];
    return { kind: k, count, sample };
  }).filter((l) => l.count > 0);
}

/**
 * Move the chosen kinds of open work from one person to others. `to` maps a kind's key to the new owner's id; a kind left
 * out (or blank) stays where it is. Returns how many records moved for each kind. One audit entry records the whole handover.
 */
export function handOver(app: App, actor: Employee, fromId: string, to: Record<string, string>, note = ''): { moved: Record<string, number>; total: number } {
  if (!canHandOver(app, actor)) throw new HttpError(403, 'Handing over someone’s work is for People administrators.');
  const from = getEmployee(app.db, fromId); if (!from) throw new HttpError(404, 'That person is not on record.');
  const moved: Record<string, number> = {}; const perOwner = new Map<string, string[]>(); const at = new Date().toISOString();
  const plan = KINDS.filter((k) => to[k.key]).map((k) => {
    const target = getEmployee(app.db, to[k.key]);
    if (!target) throw new HttpError(400, `The new owner chosen for ${k.label.toLowerCase()} is not on record.`);
    if (target.status !== 'active') throw new HttpError(400, `${target.full_name} is not active, so cannot take over ${k.label.toLowerCase()}.`);
    if (target.id === from.id) throw new HttpError(400, `Choose someone other than ${from.full_name} for ${k.label.toLowerCase()}.`);
    return { k, target };
  });
  if (!plan.length) throw new HttpError(400, 'Choose a new owner for at least one kind of work.');
  app.db.transaction(() => {
    for (const { k, target } of plan) {
      const hasUpdated = !['onboarding_items', 'departments', 'customers'].includes(k.table);
      const res = app.db.run(`UPDATE ${k.table} SET ${k.column} = ?${hasUpdated ? ', updated_at = ?' : ''} WHERE ${k.column} = ? AND ${k.open}`, hasUpdated ? [target.id, at, from.id] : [target.id, from.id]);
      const n = Number(res.changes || 0); moved[k.key] = n;
      if (n) perOwner.set(target.id, [...(perOwner.get(target.id) || []), `${n} ${n === 1 ? k.one : k.label.toLowerCase()}`]);
    }
    audit(app.db, { actorId: actor.id, entity: 'employee', entityId: from.id, action: 'work.handed_over', after: { moved, to: Object.fromEntries(plan.map((p) => [p.k.key, p.target.id])), note: String(note).slice(0, 300) } });
  });
  for (const [id, parts] of perOwner) app.notify.send({ employeeId: id, title: `${from.full_name}'s work is now yours`, body: `${parts.join(', ')}. Handed over by ${actor.full_name}.${note ? ` Note: ${String(note).slice(0, 200)}` : ''}`, link: '/today', kind: 'info' });
  return { moved, total: Object.values(moved).reduce((a, b) => a + b, 0) };
}
