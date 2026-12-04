// Company policies that every employee must read and accept, such as the Attendance and Leave Policy.
// HR adds the policy as text, a PDF, or both. Each person presses "I have read and understood" once per version.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { isExecutive } from '../../lib/scope.ts';
import type { Employee } from '../people/model.ts';
import { canManageLeave } from './leave.ts';

export interface Policy { id: string; title: string; version: string; body: string; file_path: string; file_name: string; active: number; created_at: string; updated_at: string; accepted_at?: string | null; accepted_version?: string | null }
export const canManage = (app: App, u: Employee): boolean => canManageLeave(app, u) || isExecutive(u);
const folder = (app: App): string => join(app.cfg.dataDir, 'vault', 'policies');
export const listPolicies = (app: App, u: Employee): Policy[] => app.db.all<Policy>('SELECT p.*, a.at AS accepted_at, a.version AS accepted_version FROM policies p LEFT JOIN policy_acks a ON a.policy_id = p.id AND a.employee_id = ? WHERE p.active = 1 ORDER BY p.title', [u.id]);
export const getPolicy = (app: App, u: Employee, id: string): Policy | undefined => app.db.get<Policy>('SELECT p.*, a.at AS accepted_at, a.version AS accepted_version FROM policies p LEFT JOIN policy_acks a ON a.policy_id = p.id AND a.employee_id = ? WHERE p.id = ?', [u.id, id]);
/** A policy is accepted when the person pressed the button for the version now in force. */
export const accepted = (p: Policy): boolean => !!p.accepted_at && (p.accepted_version || '') === p.version;
export const toAccept = (app: App, u: Employee): Policy[] => listPolicies(app, u).filter((p) => !accepted(p));
export function savePolicy(app: App, actor: Employee, input: { id?: string; title: string; version: string; body: string; file?: { base64: string; name: string } | null }): Policy {
  if (!canManage(app, actor)) throw new HttpError(403, 'Policies are added by HR or an executive.');
  const title = input.title.trim().slice(0, 120); const version = input.version.trim().slice(0, 30); const body = input.body.replace(/\r\n/g, '\n').trim().slice(0, 60_000);
  if (title.length < 4) throw new HttpError(400, 'Give the policy its name.'); if (!version) throw new HttpError(400, 'Give the version, for example 1.0. When the version changes, everyone is asked to accept again.');
  const existing = input.id ? app.db.get<Policy>('SELECT * FROM policies WHERE id = ?', [input.id]) : undefined; if (input.id && !existing) throw new HttpError(404, 'That policy is not on record.');
  let file: { path: string; name: string } | null = null;
  if (input.file) { const buf = Buffer.from(input.file.base64.replace(/^data:[^;]+;base64,/, ''), 'base64'); if (!input.file.name.toLowerCase().endsWith('.pdf')) throw new HttpError(400, 'Attach the policy as a PDF.'); if (!buf.length || buf.length > 10 * 1024 * 1024) throw new HttpError(400, 'The PDF must be under 10 MB.');
    mkdirSync(folder(app), { recursive: true }); const stored = `policy-${Date.now()}.pdf`; writeFileSync(join(folder(app), stored), buf); file = { path: stored, name: input.file.name.replace(/[^\w.\- ()]/g, '_').slice(-100) }; }
  if (!body && !file && !existing?.file_path) throw new HttpError(400, 'Paste the text of the policy, attach its PDF, or both.');
  const at = new Date().toISOString(); let id = existing?.id || '';
  if (existing) app.db.run(`UPDATE policies SET title = ?, version = ?, body = ?, updated_at = ?${file ? ', file_path = ?, file_name = ?' : ''} WHERE id = ?`, [title, version, body, at, ...(file ? [file.path, file.name] : []), id]);
  else { id = app.db.nextId('POL'); app.db.run('INSERT INTO policies (id, title, version, body, file_path, file_name, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, title, version, body, file?.path || '', file?.name || '', actor.id, at, at]); }
  audit(app.db, { entity: 'policy', entityId: id, action: existing ? 'updated' : 'created', actorId: actor.id, after: { title, version } });
  return app.db.get<Policy>('SELECT * FROM policies WHERE id = ?', [id])!;
}
export function retire(app: App, actor: Employee, id: string): void { if (!canManage(app, actor)) throw new HttpError(403, 'Policies are withdrawn by HR or an executive.'); app.db.run('UPDATE policies SET active = 0, updated_at = ? WHERE id = ?', [new Date().toISOString(), id]); audit(app.db, { entity: 'policy', entityId: id, action: 'withdrawn', actorId: actor.id }); }
export function accept(app: App, u: Employee, id: string): void {
  const p = app.db.get<Policy>('SELECT * FROM policies WHERE id = ? AND active = 1', [id]); if (!p) throw new HttpError(404, 'That policy is not on record.');
  app.db.run('INSERT INTO policy_acks (policy_id, employee_id, version, at) VALUES (?, ?, ?, ?) ON CONFLICT(policy_id, employee_id) DO UPDATE SET version = excluded.version, at = excluded.at', [id, u.id, p.version, new Date().toISOString()]);
  audit(app.db, { entity: 'policy', entityId: id, action: 'accepted', actorId: u.id, after: { version: p.version } });
}
export function policyFile(app: App, id: string): { buf: Buffer; name: string } { const p = app.db.get<Policy>('SELECT * FROM policies WHERE id = ? AND active = 1', [id]); const path = p?.file_path ? join(folder(app), p.file_path) : ''; if (!path || !existsSync(path)) throw new HttpError(404, 'This policy has no PDF.'); return { buf: readFileSync(path), name: p!.file_name || 'policy.pdf' }; }
export interface AckRow { id: string; name: string; department: string; at: string | null; current: boolean }
/** Who has accepted the version in force, and who has not. */
export function acks(app: App, id: string): AckRow[] {
  const p = app.db.get<Policy>('SELECT * FROM policies WHERE id = ?', [id]); if (!p) return [];
  return app.db.all<{ id: string; name: string; department: string; at: string | null; version: string | null }>("SELECT e.id, e.full_name AS name, d.name AS department, a.at, a.version FROM employees e JOIN departments d ON d.id = e.department_id LEFT JOIN policy_acks a ON a.employee_id = e.id AND a.policy_id = ? WHERE e.status = 'active' ORDER BY (a.at IS NOT NULL AND a.version = ?) , d.name, e.full_name", [id, p.version])
    .map((r) => ({ id: r.id, name: r.name, department: r.department, at: r.at, current: !!r.at && (r.version || '') === p.version }));
}
