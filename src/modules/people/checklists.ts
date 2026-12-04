// Joining and leaving checklists. One list per person, started by itself when someone is added or marked as leaving.
// A leaving checklist cannot be closed while the person still holds company assets, paid logins, petty cash or an advance.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { isExecutive } from '../../lib/scope.ts';
import { inr } from '../../lib/time.ts';
import * as lists from '../../lib/lists.ts';
import { getEmployee, type Employee } from './model.ts';
import { assetsOf, canManage as isHr, hrPeople } from '../assets/service.ts';
import { isAccounts, balanceOf, holderBalance } from '../money/service.ts';

export type Kind = 'joining' | 'leaving';
interface Step { key: string; label: string; owner: 'HR' | 'Accounts' | 'Manager'; hint?: string }
const JOINING: Step[] = [
  { key: 'record', label: 'Employee record complete', owner: 'HR', hint: 'Designation, team, reporting manager, mobile number, date of birth, joining date.' },
  { key: 'documents', label: 'Joining documents taken', owner: 'HR', hint: 'ID proof, address proof, signed offer letter, photo.' },
  { key: 'device', label: 'Laptop or other device given and entered in Assets', owner: 'HR', hint: 'Give it from the asset register so it shows in their name, and ask them to confirm receipt.' },
  { key: 'sim', label: 'SIM card or phone given, if the role needs one', owner: 'HR', hint: 'Mark "Not needed" for roles without a company number.' },
  { key: 'timing', label: 'Work timing and probation end date set on the record', owner: 'HR', hint: 'On the person\'s record choose their timing, for example 9 to 6 or 10 to 7, and check the probation end date. Leave and late coming are counted from these.' },
  { key: 'email', label: 'Company email and Teams account created', owner: 'HR' },
  { key: 'logins', label: 'Logins and paid seats given', owner: 'HR', hint: 'LoyalFlow, Microsoft 365, Zoho, Claude or others the role uses. Give paid seats from Assets so the cost is tracked.' },
  { key: 'payroll', label: 'Bank and statutory details taken for payroll', owner: 'Accounts', hint: 'Bank account, PAN, PF and ESI numbers where they apply.' },
  { key: 'policies', label: 'Policies explained and accepted', owner: 'HR', hint: 'Attendance and leave, expenses, and the location notice for field teams. The person presses "I have read and understood" under Policies.' },
  { key: 'induction', label: 'Induction done', owner: 'HR', hint: 'The company, the products, who does what, working hours, leave and how to use LoyalFlow.' },
  { key: 'training', label: 'Training plan given and started', owner: 'Manager', hint: 'What they will learn in the first month, and from whom. The knowledge base is a good place to start.' },
  { key: 'intro', label: 'Introduced to the team, with a plan for the first week', owner: 'Manager' }
];
const LEAVING: Step[] = [
  { key: 'lastday', label: 'Last working day and reason recorded', owner: 'HR', hint: 'On the person\'s record.' },
  { key: 'work', label: 'Open work handed over', owner: 'Manager', hint: 'Deals, tickets, tasks and customers moved to someone else, from "Hand over work" on the person\'s page.' },
  { key: 'assets', label: 'Every company asset returned or passed on', owner: 'HR', hint: 'This can be ticked only when nothing physical is left in their name.' },
  { key: 'seats', label: 'Paid logins and seats taken back', owner: 'HR', hint: 'This can be ticked only when no subscription or licence is left in their name.' },
  { key: 'email', label: 'Company email closed or forwarded', owner: 'HR' },
  { key: 'access', label: 'LoyalFlow and other logins closed', owner: 'HR', hint: 'Marking the person inactive closes LoyalFlow. Close the others by hand.' },
  { key: 'money', label: 'Advances and petty cash settled', owner: 'Accounts', hint: 'This can be ticked only when they owe nothing and hold no petty cash.' },
  { key: 'settlement', label: 'Final settlement worked out and paid', owner: 'Accounts' },
  { key: 'letters', label: 'Relieving and experience letters given', owner: 'HR' }
];
export interface Checklist { id: string; employee_id: string; kind: Kind; status: 'open' | 'done'; created_at: string; closed_at: string | null; name: string; team: string; emp_status: string; total: number; left: number; closer: string | null }
export interface Item { id: number; position: number; key: string; label: string; owner: string; hint: string; na: number; done_at: string | null; who: string | null; note: string }
const SEL = `SELECT c.*, e.full_name AS name, d.name AS team, e.status AS emp_status, k.full_name AS closer, (SELECT COUNT(*) FROM people_checklist_items i WHERE i.checklist_id = c.id) AS total, (SELECT COUNT(*) FROM people_checklist_items i WHERE i.checklist_id = c.id AND i.done_at IS NULL) AS "left"
  FROM people_checklists c JOIN employees e ON e.id = c.employee_id JOIN departments d ON d.id = e.department_id LEFT JOIN employees k ON k.id = c.closed_by`;
export const getChecklist = (app: App, id: string): Checklist | undefined => app.db.get<Checklist>(`${SEL} WHERE c.id = ?`, [id]);
export const openChecklists = (app: App): Checklist[] => app.db.all<Checklist>(`${SEL} WHERE c.status = 'open' ORDER BY c.kind DESC, c.created_at`);
export const recentChecklists = (app: App): Checklist[] => app.db.all<Checklist>(`${SEL} WHERE c.status = 'done' ORDER BY c.closed_at DESC LIMIT 30`);
export const checklistOf = (app: App, employeeId: string, kind: Kind): Checklist | undefined => app.db.get<Checklist>(`${SEL} WHERE c.employee_id = ? AND c.kind = ? ORDER BY c.created_at DESC LIMIT 1`, [employeeId, kind]);
export const items = (app: App, id: string): Item[] => app.db.all<Item>('SELECT i.id, i.position, i.key, i.label, i.owner, i.hint, i.na, i.done_at, e.full_name AS who, i.note FROM people_checklist_items i LEFT JOIN employees e ON e.id = i.done_by WHERE i.checklist_id = ? ORDER BY i.position', [id]);

/** HR, Accounts, executives and the person's own manager can work a checklist. */
export function canWork(app: App, u: Employee, employeeId: string): boolean { return isHr(app, u) || isAccounts(app, u) || isExecutive(u) || getEmployee(app.db, employeeId)?.reporting_manager_id === u.id; }
export const canSeeChecklists = (app: App, u: Employee): boolean => isHr(app, u) || isAccounts(app, u) || isExecutive(u) || !!app.db.get("SELECT 1 AS x FROM people_checklists c JOIN employees e ON e.id = c.employee_id WHERE e.reporting_manager_id = ? AND c.status = 'open'", [u.id]);
/** Start a checklist for a person. If one of that kind is already open, that one is returned. */
export function startChecklist(app: App, actor: Employee | null, employeeId: string, kind: Kind): Checklist {
  const e = getEmployee(app.db, employeeId); if (!e) throw new HttpError(404, 'That person is not on record.'); if (actor && !isHr(app, actor)) throw new HttpError(403, 'Joining and leaving checklists are started by HR.');
  const open = app.db.get<{ id: string }>("SELECT id FROM people_checklists WHERE employee_id = ? AND kind = ? AND status = 'open'", [employeeId, kind]); if (open) return getChecklist(app, open.id)!;
  const id = app.db.nextId('CL'); const at = new Date().toISOString(); app.db.run('INSERT INTO people_checklists (id, employee_id, kind, created_by, created_at) VALUES (?, ?, ?, ?, ?)', [id, employeeId, kind, actor?.id || null, at]);
  // The steps come from Settings, Lists and options, so HR can add or switch off steps. Who does a step and its hint come from the built-in set; a step HR added is HR's.
  const built = new Map((kind === 'joining' ? JOINING : LEAVING).map((s) => [s.key, s]));
  lists.items(kind === 'joining' ? 'people.joining' : 'people.leaving').forEach((s, i) => { const b = built.get(s.value); app.db.run('INSERT INTO people_checklist_items (checklist_id, position, key, label, owner, hint) VALUES (?, ?, ?, ?, ?, ?)', [id, i + 1, s.value, s.label, b?.owner || 'HR', b?.hint || '']); });
  audit(app.db, { entity: 'checklist', entityId: id, action: 'started', after: { employee: employeeId, kind }, actorId: actor?.id || null });
  const link = `/people/checklists/${id}`; const title = kind === 'joining' ? `Joining checklist started: ${e.full_name}` : `Leaving checklist started: ${e.full_name}`;
  const tell = new Set([...hrPeople(app), ...(e.reporting_manager_id ? [e.reporting_manager_id] : []), ...app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'ACC' AND e.status = 'active'").map((r) => r.id)]);
  for (const who of tell) if (who !== actor?.id && who !== employeeId) app.notify.send({ employeeId: who, title, body: kind === 'leaving' ? 'Assets, logins, handover of work and final settlement are on the list.' : 'Device, email, logins, payroll details and the first-week plan are on the list.', link, kind: 'info', email: false });
  return getChecklist(app, id)!;
}
/** What still stops a step from being ticked, worked out from the records, or '' when nothing does. */
export function blocker(app: App, c: Checklist, key: string): string {
  if (c.kind !== 'leaving') return ''; const held = assetsOf(app, c.employee_id);
  if (key === 'assets') { const p = held.filter((a) => a.kind === 'physical'); return p.length ? `Still in their name: ${p.map((a) => `${a.name} (${a.tag})`).join(', ')}` : ''; }
  if (key === 'seats') { const d = held.filter((a) => a.kind === 'digital'); return d.length ? `Still in their name: ${d.map((a) => a.name).join(', ')}` : ''; }
  if (key === 'money') { const owes = balanceOf(app, c.employee_id); const petty = holderBalance(app, c.employee_id); return [owes > 0.5 ? `${inr(owes)} of advance not settled` : '', petty > 0.5 ? `${inr(petty)} of petty cash still with them` : ''].filter(Boolean).join('; '); }
  if (key === 'access') return c.emp_status === 'active' ? 'They are still active in LoyalFlow. Mark them inactive on their record on the last day.' : '';
  return '';
}
export function tick(app: App, actor: Employee, itemId: number, input: { done: boolean; na?: boolean; note?: string }): Checklist {
  const it = app.db.get<{ id: number; checklist_id: string; key: string; label: string }>('SELECT id, checklist_id, key, label FROM people_checklist_items WHERE id = ?', [itemId]); const c = it ? getChecklist(app, it.checklist_id) : undefined; if (!it || !c) throw new HttpError(404, 'That step is not on record.');
  if (!canWork(app, actor, c.employee_id)) throw new HttpError(403, 'This checklist is worked by HR, Accounts and the person\'s manager.'); if (c.status !== 'open') throw new HttpError(409, 'This checklist is closed.');
  if (input.done) { const why = blocker(app, c, it.key); if (why) throw new HttpError(409, `${it.label}: not yet. ${why}`); if (input.na && (input.note || '').trim().length < 3) throw new HttpError(400, 'Say why this step is not needed.'); }
  app.db.run('UPDATE people_checklist_items SET done_at = ?, done_by = ?, na = ?, note = ? WHERE id = ?', [input.done ? new Date().toISOString() : null, input.done ? actor.id : null, input.done && input.na ? 1 : 0, (input.note || '').trim().slice(0, 300), itemId]);
  audit(app.db, { entity: 'checklist', entityId: c.id, action: input.done ? 'step_done' : 'step_undone', after: { step: it.key, na: !!input.na }, actorId: actor.id }); return getChecklist(app, c.id)!;
}
/** Close the checklist. Every step must be done, and for a leaver nothing may be left in their name. */
export function closeChecklist(app: App, actor: Employee, id: string): Checklist {
  const c = getChecklist(app, id); if (!c) throw new HttpError(404, 'That checklist is not on record.'); if (!isHr(app, actor)) throw new HttpError(403, 'A checklist is closed by HR.'); if (c.status !== 'open') return c;
  if (c.left > 0) throw new HttpError(409, `${c.left} step${c.left === 1 ? ' is' : 's are'} still open.`);
  for (const k of ['assets', 'seats', 'money']) { const why = blocker(app, c, k); if (why) throw new HttpError(409, why); }
  app.db.run("UPDATE people_checklists SET status = 'done', closed_at = ?, closed_by = ? WHERE id = ?", [new Date().toISOString(), actor.id, id]); audit(app.db, { entity: 'checklist', entityId: id, action: 'closed', actorId: actor.id }); return getChecklist(app, id)!;
}
