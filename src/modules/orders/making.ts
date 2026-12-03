// Steps 8 to 10 on an order: Production picks the order and starts it, the customer approves the tag design from a link,
// manufacturing runs through laser marking and data binding, and the customer is kept informed (unless told not to be).
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { isExecutive } from '../../lib/scope.ts';
import type { Employee } from '../people/model.ts';
import { getOrder, sendOrderMessage, type Order } from './service.ts';
import { isProduction, issueForOrder } from './supply.ts';

export interface Making { notify_customer: number; bom_at: string | null; started_at: string | null; design_status: 'none' | 'sent' | 'approved' | 'changes'; design_file: string; design_name: string; design_token: string | null; design_sent_at: string | null; design_decided_at: string | null; design_by: string; design_note: string; making_at: string | null; laser_at: string | null; binding_at: string | null; starter: string | null; laser_who: string | null; binding_who: string | null }
export const making = (app: App, id: string): Making => app.db.get<Making>('SELECT o.notify_customer, o.bom_at, o.started_at, o.design_status, o.design_file, o.design_name, o.design_token, o.design_sent_at, o.design_decided_at, o.design_by, o.design_note, o.making_at, o.laser_at, o.binding_at, s.full_name AS starter, l.full_name AS laser_who, b.full_name AS binding_who FROM orders o LEFT JOIN employees s ON s.id = o.started_by LEFT JOIN employees l ON l.id = o.laser_by LEFT JOIN employees b ON b.id = o.binding_by WHERE o.id = ?', [id])!;
export const canMake = (app: App, u: Employee): boolean => isExecutive(u) || isProduction(app, u);
const must = (app: App, u: Employee): void => { if (!canMake(app, u)) throw new HttpError(403, 'This step is done by Production.'); };
const now = (): string => new Date().toISOString();
const first = (s: string): string => (s || '').trim().split(/\s+/)[0] || 'Customer';
const set = (app: App, id: string, sql: string, p: (string | number | null)[]): void => { app.db.run(`UPDATE orders SET ${sql}, updated_at = ? WHERE id = ?`, [...p, now(), id]); };
/** Tell the customer by email and WhatsApp, unless the order is set not to notify. */
export async function tell(app: App, o: Order, kind: string, subject: string, text: string, params: string[]): Promise<void> {
  if (!making(app, o.id).notify_customer) return;
  await sendOrderMessage(app, o, kind, 'email', subject, text); await sendOrderMessage(app, o, kind, 'whatsapp', '', text, { name: process.env[`WHATSAPP_TPL_${kind.toUpperCase()}`] || kind, params });
}
export const staff = (app: App, o: Order, title: string, body: string): void => { const ids = new Set([o.owner_id, ...app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'PRD' AND e.status = 'active'").map((e) => e.id)]); for (const id of ids) app.notify.send({ employeeId: id, title, body, link: `/orders/${o.id}`, kind: 'info', email: false }); };

export function setNotify(app: App, actor: Employee, o: Order, on: boolean): void { if (!canMake(app, actor) && actor.id !== o.owner_id) throw new HttpError(403, 'This is set by Production or the salesperson.'); set(app, o.id, 'notify_customer = ?', [on ? 1 : 0]); audit(app.db, { entity: 'order', entityId: o.id, action: on ? 'notify_on' : 'notify_off', actorId: actor.id }); }

/** Step 8: Production picks this order and starts work on it. The design comes first. */
export function startOrder(app: App, actor: Employee, o: Order): void {
  must(app, actor); const m = making(app, o.id); if (m.started_at) return;
  set(app, o.id, "started_at = ?, started_by = ?, stage = CASE WHEN stage = 'placed' THEN 'design' ELSE stage END", [now(), actor.id]); audit(app.db, { entity: 'order', entityId: o.id, action: 'production_started', actorId: actor.id });
  app.notify.send({ employeeId: o.owner_id, title: `Production has taken up order ${o.id}`, body: `${o.customer}. The tag design goes to the customer next.`, link: `/orders/${o.id}`, kind: 'info', email: false });
}
const folder = (app: App): string => join(app.cfg.dataDir, 'vault', 'designs'); const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
/** Step 9: upload the tag design and send the customer a link to approve it or ask for changes. Sending again replaces the earlier design. */
export async function sendDesign(app: App, actor: Employee, o: Order, file: { base64: string; name: string } | null, baseUrl: string): Promise<void> {
  must(app, actor); const m = making(app, o.id); if (!m.started_at) throw new HttpError(409, 'Start the order first.'); if (m.making_at) throw new HttpError(409, 'Manufacturing has already started.');
  let path = m.design_file, name = m.design_name;
  if (file?.base64) {
    const ext = (file.name.split('.').pop() || '').toLowerCase(); if (!TYPES[ext]) throw new HttpError(400, 'Attach the design as a picture (JPG, PNG, WebP) or a PDF.');
    const buf = Buffer.from(file.base64.includes(',') ? file.base64.slice(file.base64.indexOf(',') + 1) : file.base64, 'base64'); if (!buf.length) throw new HttpError(400, 'The file is empty.'); if (buf.length > 8 * 1024 * 1024) throw new HttpError(413, 'The file is larger than 8 MB.');
    mkdirSync(folder(app), { recursive: true }); path = `${o.id}-${Date.now()}.${ext}`; writeFileSync(join(folder(app), path), buf); name = file.name.replace(/[^\w.\- ]+/g, '_').slice(-80);
  }
  if (!path) throw new HttpError(400, 'Attach the design to send.');
  const token = randomBytes(18).toString('base64url'); set(app, o.id, "design_status = 'sent', design_file = ?, design_name = ?, design_token = ?, design_sent_at = ?, design_decided_at = NULL, design_by = '', design_note = '', stage = 'design'", [path, name, token, now()]);
  audit(app.db, { entity: 'order', entityId: o.id, action: 'design_sent', after: { file: name }, actorId: actor.id }); const link = `${baseUrl}/d/${token}`;
  // The approval link always goes, whatever the notify switch says: without it the order cannot move.
  const text = `Dear ${first(o.contact_name)}, the tag design for your order ${o.id} is ready. Please look at it and approve it, or tell us what to change: ${link}`;
  await sendOrderMessage(app, o, 'design_approval', 'email', `Please approve the design for order ${o.id}`, text); await sendOrderMessage(app, o, 'design_approval', 'whatsapp', '', text, { name: process.env.WHATSAPP_TPL_DESIGN_APPROVAL || 'design_approval', params: [first(o.contact_name), o.id, link] });
}
export const orderByDesignToken = (app: App, token: string): Order | undefined => { const r = token ? app.db.get<{ id: string }>('SELECT id FROM orders WHERE design_token = ?', [token]) : undefined; return r ? getOrder(app, r.id) : undefined; };
export function designFile(app: App, orderId: string): { body: Buffer; type: string; name: string } | null {
  const m = making(app, orderId); const p = m.design_file ? join(folder(app), m.design_file) : ''; if (!p || !p.startsWith(folder(app)) || !existsSync(p)) return null;
  return { body: readFileSync(p), type: TYPES[(m.design_file.split('.').pop() || '').toLowerCase()] || 'application/octet-stream', name: m.design_name || m.design_file };
}
/** The customer's answer from the link, or Production recording an answer the customer gave on the phone or WhatsApp. */
export async function decideDesign(app: App, o: Order, decision: 'approved' | 'changes', by: string, note: string, actor: Employee | null = null): Promise<void> {
  const m = making(app, o.id); if (m.design_status !== 'sent') throw new HttpError(409, m.design_status === 'approved' ? 'This design is already approved.' : 'There is no design waiting for an answer.');
  if (actor) must(app, actor); const who = (by || '').trim().slice(0, 80); if (who.length < 2) throw new HttpError(400, actor ? 'Say who at the customer gave the answer.' : 'Please enter your name.');
  if (decision === 'changes' && note.trim().length < 5) throw new HttpError(400, 'Please say what should change.');
  set(app, o.id, 'design_status = ?, design_decided_at = ?, design_by = ?, design_note = ?', [decision, now(), actor ? `${who} (recorded by ${actor.full_name})` : who, note.trim().slice(0, 600)]);
  audit(app.db, { entity: 'order', entityId: o.id, action: `design_${decision}`, after: { by: who, note }, actorId: actor?.id || null });
  staff(app, o, decision === 'approved' ? `Design approved: ${o.customer} (${o.id})` : `Design changes asked: ${o.customer} (${o.id})`, decision === 'approved' ? `${who} approved it. Manufacturing can start.` : note.trim());
  if (decision === 'approved') await tell(app, o, 'design_confirmed', `Design confirmed for order ${o.id}`, `Dear ${first(o.contact_name)}, thank you. Your design for order ${o.id} is confirmed and the work is in progress. We will tell you when manufacturing starts.`, [first(o.contact_name), o.id]);
}
/** Step 10: manufacturing starts once the design is approved. Materials on the order's BOM are taken out of stock. */
export async function startMaking(app: App, actor: Employee, o: Order): Promise<{ short: string[] }> {
  must(app, actor); const m = making(app, o.id); if (m.making_at) return { short: [] }; if (m.design_status !== 'approved') throw new HttpError(409, 'The customer has not approved the design yet.');
  const out = issueForOrder(app, actor, o.id); set(app, o.id, "making_at = ?, stage = 'production'", [now()]); audit(app.db, { entity: 'order', entityId: o.id, action: 'manufacturing_started', after: out, actorId: actor.id });
  app.notify.send({ employeeId: o.owner_id, title: `Manufacturing started: ${o.customer} (${o.id})`, link: `/orders/${o.id}`, kind: 'info', email: false });
  await tell(app, o, 'production_started', `Manufacturing has started for order ${o.id}`, `Dear ${first(o.contact_name)}, manufacturing of your order ${o.id} has started. We will tell you when it is ready to dispatch.`, [first(o.contact_name), o.id]);
  return { short: out.short };
}
/** The two manufacturing steps, in order: laser marking, then data binding. After both the order is ready to dispatch. */
export function stepDone(app: App, actor: Employee, o: Order, step: 'laser' | 'binding'): void {
  must(app, actor); const m = making(app, o.id); if (!m.making_at) throw new HttpError(409, 'Manufacturing has not started.');
  if (step === 'laser') { if (m.laser_at) return; set(app, o.id, 'laser_at = ?, laser_by = ?', [now(), actor.id]); }
  else { if (!m.laser_at) throw new HttpError(409, 'Laser marking comes before data binding.'); if (m.binding_at) return; set(app, o.id, "binding_at = ?, binding_by = ?, stage = 'ready'", [now(), actor.id]); staff(app, o, `Ready to dispatch: ${o.customer} (${o.id})`, 'Laser marking and data binding are done.'); }
  audit(app.db, { entity: 'order', entityId: o.id, action: `${step}_done`, actorId: actor.id });
}
