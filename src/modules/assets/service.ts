// Company assets: everything the company owns or pays for that a person or a team uses. Physical things (laptops, phones,
// readers, furniture) and digital ones (subscriptions, licences, domains). HR keeps the register; every handover is on record;
// a transfer between two people needs HR's approval; each person sees what they hold.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { can, isExecutive, deptCode } from '../../lib/scope.ts';
import { getSetting } from '../../lib/settings.ts';
import { localDateString } from '../../lib/time.ts';
import { parseTable, excelSerialToDate } from '../../lib/tabular.ts';
import { getEmployee, type Employee } from '../people/model.ts';
import { createTask } from '../tasks/service.ts';

export const PHYSICAL_TYPES = ['Laptop', 'Desktop', 'Monitor', 'Mobile phone', 'SIM card', 'Tablet', 'RFID reader', 'Printer', 'Keyboard and mouse', 'Headset', 'Furniture', 'Vehicle', 'Access card or key', 'Other'];
export const DIGITAL_TYPES = ['Subscription', 'Software licence', 'Email account', 'Domain or hosting', 'Other digital'];
const PREFIX: Record<string, string> = { Laptop: 'LAP', Desktop: 'DSK', Monitor: 'MON', 'Mobile phone': 'MOB', 'SIM card': 'SIM', Tablet: 'TAB', 'RFID reader': 'RDR', Printer: 'PRN', 'Keyboard and mouse': 'KBM', Headset: 'HST', Furniture: 'FUR', Vehicle: 'VEH', 'Access card or key': 'KEY', Other: 'OTH', Subscription: 'SUB', 'Software licence': 'LIC', 'Email account': 'EML', 'Domain or hosting': 'DOM', 'Other digital': 'DIG' };
export const CONDITIONS: Record<string, string> = { good: 'Good', needs_repair: 'Needs repair', under_repair: 'Under repair', lost: 'Lost', scrapped: 'Scrapped' };

export interface Asset { id: string; tag: string; kind: 'physical' | 'digital'; type: string; name: string; model: string; serial_no: string; vendor: string; purchase_date: string | null; cost: number; warranty_until: string | null; seats: number; monthly_cost: number; renews_on: string | null; recurring_id: string | null; login_note: string;
  condition: string; status: 'active' | 'retired'; confirmed: number; department_id: string | null; purchase_id: string | null; bill_file: string; notes: string; created_at: string; team: string | null; used: number; holders: string | null; holder_ids: string | null; waiting: number }
export interface Holding { id: number; asset_id: string; employee_id: string; name: string; emp_status: string; given_at: string; giver: string | null; ack_at: string | null; returned_at: string | null; note: string }
export interface Transfer { id: string; asset_id: string; tag: string; asset: string; from_id: string | null; to_id: string | null; from_name: string | null; to_name: string | null; reason: string; asker: string | null; asked_by: string | null; asked_at: string; status: 'pending' | 'approved' | 'declined'; decider: string | null; decided_at: string | null; note: string }
export interface AssetEvent { id: number; type: string; note: string; cost: number; by: string | null; at: string }

const now = (): string => new Date().toISOString(); const today = (): string => localDateString(new Date());
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clean = (s: unknown, n = 120): string => String(s ?? '').trim().slice(0, n);

// ---------- who may do what ----------
/** HR keeps the register: people in HR, anyone whose role manages people records, the HR owner named in Settings, and executives. */
export const canManage = (app: App, u: Employee): boolean => isExecutive(u) || deptCode(app.db, u) === 'HR' || can(app.db, u, 'people.admin') || u.id === getSetting(app.db, 'company').hrOwnerId;
const must = (app: App, u: Employee): void => { if (!canManage(app, u)) throw new HttpError(403, 'The asset register is kept by HR.'); };
/** The people told when something needs HR: everyone in HR, or the HR owner named in Settings when HR has nobody. */
export function hrPeople(app: App): string[] {
  const ids = app.db.all<{ id: string }>("SELECT e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'HR' AND e.status = 'active' ORDER BY CASE e.functional_role WHEN 'hod' THEN 0 WHEN 'team_lead' THEN 1 ELSE 2 END, e.id").map((r) => r.id);
  const owner = getSetting(app.db, 'company').hrOwnerId; return ids.length ? ids : owner ? [owner] : [];
}
const tellHr = (app: App, title: string, body: string, link: string, skip = ''): void => { for (const id of hrPeople(app)) if (id !== skip) app.notify.send({ employeeId: id, title, body, link, kind: 'info', email: false }); };

// ---------- reading ----------
const AST = `SELECT a.*, d.name AS team, (SELECT COUNT(*) FROM asset_holders h WHERE h.asset_id = a.id AND h.returned_at IS NULL) AS used,
  (SELECT group_concat(e.full_name, ', ') FROM asset_holders h JOIN employees e ON e.id = h.employee_id WHERE h.asset_id = a.id AND h.returned_at IS NULL) AS holders,
  (SELECT group_concat(h.employee_id, ',') FROM asset_holders h WHERE h.asset_id = a.id AND h.returned_at IS NULL) AS holder_ids,
  (SELECT COUNT(*) FROM asset_transfers t WHERE t.asset_id = a.id AND t.status = 'pending') AS waiting
  FROM assets a LEFT JOIN departments d ON d.id = a.department_id`;
export const getAsset = (app: App, id: string): Asset | undefined => app.db.get<Asset>(`${AST} WHERE a.id = ?`, [id]);
export interface AssetFilter { q?: string; kind?: string; type?: string; state?: 'all' | 'assigned' | 'free' | 'problem' | 'unconfirmed' | 'retired' | 'left' }
export function listAssets(app: App, f: AssetFilter = {}): Asset[] {
  const w: string[] = []; const p: string[] = [];
  if (f.kind === 'physical' || f.kind === 'digital') { w.push('a.kind = ?'); p.push(f.kind); }
  if (f.type) { w.push('a.type = ?'); p.push(f.type); }
  if (f.q) { w.push("(a.name LIKE ? OR a.tag LIKE ? OR a.serial_no LIKE ? OR a.model LIKE ? OR EXISTS (SELECT 1 FROM asset_holders h JOIN employees e ON e.id = h.employee_id WHERE h.asset_id = a.id AND h.returned_at IS NULL AND e.full_name LIKE ?))"); p.push(...Array(5).fill(`%${f.q}%`)); }
  w.push(f.state === 'retired' ? "a.status = 'retired'" : "a.status = 'active'");
  if (f.state === 'unconfirmed') w.push('a.confirmed = 0'); else if (f.state !== 'retired') w.push('a.confirmed = 1');
  const rows = app.db.all<Asset>(`${AST} WHERE ${w.join(' AND ')} ORDER BY a.kind DESC, a.type, a.tag LIMIT 2000`, p);
  if (f.state === 'assigned') return rows.filter((a) => a.used > 0);
  if (f.state === 'free') return rows.filter((a) => a.used < a.seats);
  if (f.state === 'problem') return rows.filter((a) => a.condition !== 'good');
  if (f.state === 'left') { const gone = heldByLeavers(app); return rows.filter((a) => gone.has(a.id)); }
  return rows;
}
export const holdings = (app: App, assetId: string): Holding[] => app.db.all<Holding>('SELECT h.id, h.asset_id, h.employee_id, e.full_name AS name, e.status AS emp_status, h.given_at, g.full_name AS giver, h.ack_at, h.returned_at, h.note FROM asset_holders h JOIN employees e ON e.id = h.employee_id LEFT JOIN employees g ON g.id = h.given_by WHERE h.asset_id = ? ORDER BY h.returned_at IS NOT NULL, h.given_at DESC', [assetId]);
export const assetEvents = (app: App, assetId: string): AssetEvent[] => app.db.all<AssetEvent>('SELECT v.id, v.type, v.note, v.cost, e.full_name AS by, v.at FROM asset_events v LEFT JOIN employees e ON e.id = v.by_id WHERE v.asset_id = ? ORDER BY v.id DESC', [assetId]);
export interface Mine extends Asset { holding_id: number; given_at: string; ack_at: string | null }
/** What one person holds right now. */
export const assetsOf = (app: App, employeeId: string): Mine[] => app.db.all<Mine>(`SELECT x.*, h.id AS holding_id, h.given_at, h.ack_at FROM (${AST}) x JOIN asset_holders h ON h.asset_id = x.id WHERE h.employee_id = ? AND h.returned_at IS NULL AND x.status = 'active' ORDER BY x.kind DESC, x.type, x.tag`, [employeeId]);
/** Assets still in the name of someone who has left the company. */
export function heldByLeavers(app: App): Map<string, string> { return new Map(app.db.all<{ asset_id: string; name: string }>("SELECT h.asset_id, e.full_name AS name FROM asset_holders h JOIN employees e ON e.id = h.employee_id JOIN assets a ON a.id = h.asset_id WHERE h.returned_at IS NULL AND e.status <> 'active' AND a.status = 'active'").map((r) => [r.asset_id, r.name])); }
export interface Totals { count: number; physical: number; digital: number; value: number; monthly: number; freeSeats: number; freeSeatCost: number; free: number; problem: number; unconfirmed: number; left: number; transfers: number; warranty: number; renewals: number; unacked: number }
export function totals(app: App): Totals {
  const all = listAssets(app); const soon = localDateString(new Date(Date.now() + 30 * 86_400_000)); const t = today(); const digital = all.filter((a) => a.kind === 'digital');
  return { count: all.length, physical: all.length - digital.length, digital: digital.length, value: all.reduce((n, a) => n + (a.kind === 'physical' ? a.cost : 0), 0), monthly: digital.reduce((n, a) => n + a.monthly_cost, 0),
    freeSeats: digital.reduce((n, a) => n + Math.max(0, a.seats - a.used), 0), freeSeatCost: digital.reduce((n, a) => n + (a.seats > 0 ? (a.monthly_cost / a.seats) * Math.max(0, a.seats - a.used) : 0), 0),
    free: all.filter((a) => a.kind === 'physical' && a.used === 0 && a.condition === 'good').length, problem: all.filter((a) => a.condition !== 'good').length, unconfirmed: listAssets(app, { state: 'unconfirmed' }).length, left: heldByLeavers(app).size,
    transfers: app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM asset_transfers WHERE status = 'pending'")!.n, warranty: all.filter((a) => a.warranty_until && a.warranty_until >= t && a.warranty_until <= soon).length, renewals: all.filter((a) => a.renews_on && a.renews_on <= soon).length,
    unacked: app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM asset_holders h JOIN assets a ON a.id = h.asset_id WHERE h.returned_at IS NULL AND h.ack_at IS NULL AND a.status = 'active' AND a.confirmed = 1")!.n };
}

// ---------- keeping the register ----------
const log = (app: App, assetId: string, type: string, note: string, by: string | null, cost = 0): void => { app.db.run('INSERT INTO asset_events (asset_id, type, note, cost, by_id, at) VALUES (?, ?, ?, ?, ?, ?)', [assetId, type, note.slice(0, 400), cost, by, now()]); };
function nextTag(app: App, type: string): string {
  const pre = `LS-${PREFIX[type] || 'OTH'}-`; const last = app.db.all<{ tag: string }>('SELECT tag FROM assets WHERE tag LIKE ?', [`${pre}%`]).map((r) => Number(r.tag.slice(pre.length)) || 0); return `${pre}${String(Math.max(0, ...last) + 1).padStart(3, '0')}`;
}
export interface AssetInput { kind?: string; type?: string; name?: string; model?: string; serialNo?: string; vendor?: string; purchaseDate?: string; cost?: number | null; warrantyUntil?: string; seats?: number | null; monthlyCost?: number | null; renewsOn?: string; recurringId?: string; loginNote?: string; departmentId?: string; notes?: string; tag?: string; purchaseId?: string }
function fields(app: App, i: AssetInput, old?: Asset): { kind: string; type: string; v: (string | number | null)[] } {
  const type = clean(i.type ?? old?.type, 40); const kind = DIGITAL_TYPES.includes(type) ? 'digital' : PHYSICAL_TYPES.includes(type) ? 'physical' : i.kind === 'digital' ? 'digital' : 'physical';
  if (!type) throw new HttpError(400, 'Choose what kind of asset this is.'); const name = clean(i.name ?? old?.name); if (name.length < 2) throw new HttpError(400, 'Give the asset a name, for example "Dell Latitude 5440" or "Claude Team plan".');
  const seats = kind === 'digital' ? Math.max(1, Math.round(Number(i.seats ?? old?.seats ?? 1) || 1)) : 1; if (old && seats < old.used) throw new HttpError(400, `${old.used} people hold this already. Take it back from someone before lowering the seats.`);
  const serial = clean(i.serialNo ?? old?.serial_no, 60); if (serial && app.db.get('SELECT 1 AS x FROM assets WHERE serial_no = ? AND id <> ? AND status = \'active\'', [serial, old?.id || ''])) throw new HttpError(409, `Serial number ${serial} is already in the register.`);
  const dept = i.departmentId !== undefined ? (app.db.get('SELECT 1 AS x FROM departments WHERE id = ?', [i.departmentId]) ? i.departmentId : null) : old?.department_id ?? null;
  const rec = i.recurringId !== undefined ? (i.recurringId && app.db.get('SELECT 1 AS x FROM recurring_payments WHERE id = ?', [i.recurringId]) ? i.recurringId : null) : old?.recurring_id ?? null;
  const d = (v: string | undefined, o: string | null | undefined): string | null => (v === undefined ? o ?? null : isDate(v) ? v : null);
  return { kind, type, v: [kind, type, name, clean(i.model ?? old?.model), serial, clean(i.vendor ?? old?.vendor), d(i.purchaseDate, old?.purchase_date), Math.max(0, Number(i.cost ?? old?.cost ?? 0) || 0), d(i.warrantyUntil, old?.warranty_until), seats,
    kind === 'digital' ? Math.max(0, Number(i.monthlyCost ?? old?.monthly_cost ?? 0) || 0) : 0, d(i.renewsOn, old?.renews_on), rec, clean(i.loginNote ?? old?.login_note, 200), dept, clean(i.notes ?? old?.notes, 500)] };
}
const COLS = 'kind, type, name, model, serial_no, vendor, purchase_date, cost, warranty_until, seats, monthly_cost, renews_on, recurring_id, login_note, department_id, notes';
export function saveAsset(app: App, actor: Employee, id: string | null, input: AssetInput): Asset {
  must(app, actor); const old = id ? getAsset(app, id) : undefined; if (id && !old) throw new HttpError(404, 'That asset is not in the register.'); const f = fields(app, input, old); const at = now();
  if (old) { app.db.run(`UPDATE assets SET ${COLS.split(', ').map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...f.v, at, old.id]); audit(app.db, { entity: 'asset', entityId: old.id, action: 'update', actorId: actor.id }); return getAsset(app, old.id)!; }
  const nid = app.db.nextId('AST'); let tag = clean(input.tag, 30).toUpperCase(); if (tag && app.db.get('SELECT 1 AS x FROM assets WHERE tag = ?', [tag])) throw new HttpError(409, `Tag ${tag} is already used.`); if (!tag) tag = nextTag(app, f.type);
  app.db.run(`INSERT INTO assets (id, tag, ${COLS}, purchase_id, created_by, created_at, updated_at) VALUES (?, ?, ${COLS.split(', ').map(() => '?').join(', ')}, ?, ?, ?, ?)`, [nid, tag, ...f.v, input.purchaseId || null, actor.id, at, at]);
  log(app, nid, 'added', 'Added to the register', actor.id); audit(app.db, { entity: 'asset', entityId: nid, action: 'create', after: { tag, name: f.v[2] }, actorId: actor.id }); return getAsset(app, nid)!;
}
const folder = (app: App): string => join(app.cfg.dataDir, 'vault', 'assets'); const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
export function attachBill(app: App, actor: Employee, id: string, file: { base64: string; name: string }): void {
  must(app, actor); const a = getAsset(app, id); if (!a) throw new HttpError(404, 'That asset is not in the register.'); const ext = (file.name.split('.').pop() || '').toLowerCase(); if (!TYPES[ext]) throw new HttpError(400, 'Attach the bill as a picture or a PDF.');
  const buf = Buffer.from(file.base64.includes(',') ? file.base64.slice(file.base64.indexOf(',') + 1) : file.base64, 'base64'); if (!buf.length || buf.length > 8 * 1024 * 1024) throw new HttpError(400, 'The file is empty or larger than 8 MB.');
  mkdirSync(folder(app), { recursive: true }); const name = `${a.id}-${Date.now()}.${ext}`; writeFileSync(join(folder(app), name), buf); app.db.run('UPDATE assets SET bill_file = ?, updated_at = ? WHERE id = ?', [name, now(), id]);
}
export function billFile(app: App, id: string): { body: Buffer; type: string } | null { const a = getAsset(app, id); const p = a?.bill_file ? join(folder(app), a.bill_file) : ''; if (!p || !p.startsWith(folder(app)) || !existsSync(p)) return null; return { body: readFileSync(p), type: TYPES[(a!.bill_file.split('.').pop() || '').toLowerCase()] || 'application/octet-stream' }; }

// ---------- giving and taking back ----------
function open(app: App, assetId: string, employeeId: string): { id: number } | undefined { return app.db.get<{ id: number }>('SELECT id FROM asset_holders WHERE asset_id = ? AND employee_id = ? AND returned_at IS NULL', [assetId, employeeId]); }
function put(app: App, a: Asset, to: Employee, by: Employee | null, text: string, acked = false): void {
  if (a.status !== 'active') throw new HttpError(409, 'This asset is no longer in use.'); if (to.status !== 'active') throw new HttpError(400, `${to.full_name} is not an active employee.`); if (open(app, a.id, to.id)) throw new HttpError(409, `${to.full_name} already holds ${a.tag}.`);
  if (a.used >= a.seats) throw new HttpError(409, a.kind === 'digital' ? `All ${a.seats} seat${a.seats === 1 ? ' is' : 's are'} taken. Take one back first, or raise the number of seats.` : `${a.tag} is with ${a.holders}. Take it back or transfer it.`);
  if (['lost', 'scrapped'].includes(a.condition)) throw new HttpError(409, `${a.tag} is marked ${CONDITIONS[a.condition].toLowerCase()}.`);
  app.db.run('INSERT INTO asset_holders (asset_id, employee_id, given_at, given_by, ack_at, note) VALUES (?, ?, ?, ?, ?, ?)', [a.id, to.id, now(), by?.id || null, acked ? now() : null, text.slice(0, 300)]); log(app, a.id, 'given', `Given to ${to.full_name}${text ? `: ${text}` : ''}`, by?.id || null);
}
/** HR gives an asset to a person. The person is asked to confirm they have it. */
export function giveAsset(app: App, actor: Employee, assetId: string, employeeId: string, text = ''): void {
  must(app, actor); const a = getAsset(app, assetId); const to = getEmployee(app.db, employeeId); if (!a) throw new HttpError(404, 'That asset is not in the register.'); if (!to) throw new HttpError(400, 'Choose who it is given to.');
  put(app, a, to, actor, clean(text, 300)); audit(app.db, { entity: 'asset', entityId: a.id, action: 'given', after: { to: to.id }, actorId: actor.id });
  if (to.id !== actor.id) app.notify.send({ employeeId: to.id, title: `${a.name} (${a.tag}) is now in your name`, body: 'Open My assets and confirm you have received it.', link: '/assets', kind: 'info', email: false });
}
function close(app: App, a: Asset, employeeId: string, by: Employee | null, text: string): void { const h = open(app, a.id, employeeId); if (!h) throw new HttpError(409, 'That person does not hold this asset.'); app.db.run('UPDATE asset_holders SET returned_at = ?, returned_to = ? WHERE id = ?', [now(), by?.id || null, h.id]); log(app, a.id, 'returned', `Taken back from ${getEmployee(app.db, employeeId)?.full_name || employeeId}${text ? `: ${text}` : ''}`, by?.id || null); }
/** HR takes an asset back into the store (or frees a seat). */
export function takeBack(app: App, actor: Employee, assetId: string, employeeId: string, text = '', condition = ''): void {
  must(app, actor); const a = getAsset(app, assetId); if (!a) throw new HttpError(404, 'That asset is not in the register.'); close(app, a, employeeId, actor, clean(text, 300));
  if (CONDITIONS[condition] && condition !== a.condition) setCondition(app, actor, assetId, condition, 'Checked when it came back');
  for (const t of app.db.all<{ id: string }>("SELECT id FROM asset_transfers WHERE asset_id = ? AND from_id = ? AND status = 'pending'", [assetId, employeeId])) settle(app, t.id, 'declined', actor, 'The asset was taken back by HR.');
  audit(app.db, { entity: 'asset', entityId: assetId, action: 'returned', after: { from: employeeId }, actorId: actor.id });
}
/** The holder confirms they have the asset. This is the record of handover. */
export function acknowledge(app: App, actor: Employee, assetId: string): void { const h = open(app, assetId, actor.id); if (!h) throw new HttpError(404, 'This asset is not in your name.'); app.db.run('UPDATE asset_holders SET ack_at = COALESCE(ack_at, ?) WHERE id = ?', [now(), h.id]); log(app, assetId, 'acknowledged', `${actor.full_name} confirmed receiving it`, actor.id); }
export function setCondition(app: App, actor: Employee, assetId: string, condition: string, text: string, cost = 0): void {
  const a = getAsset(app, assetId); if (!a) throw new HttpError(404, 'That asset is not in the register.'); const holder = !!open(app, assetId, actor.id); if (!canManage(app, actor) && !holder) throw new HttpError(403, 'Only the person holding it or HR can report on this asset.');
  if (!CONDITIONS[condition]) throw new HttpError(400, 'Choose the condition.'); if (!canManage(app, actor) && !['needs_repair', 'lost'].includes(condition)) throw new HttpError(403, 'You can report that it needs repair or is lost. HR records the rest.');
  if (condition !== 'good' && clean(text).length < 5) throw new HttpError(400, 'Say what is wrong, in a few words.');
  app.db.run('UPDATE assets SET condition = ?, updated_at = ? WHERE id = ?', [condition, now(), assetId]); log(app, assetId, 'condition', `${CONDITIONS[condition]}${text ? `: ${clean(text, 300)}` : ''}`, actor.id, Math.max(0, Number(cost) || 0));
  if (!canManage(app, actor)) tellHr(app, `${a.name} (${a.tag}): ${CONDITIONS[condition].toLowerCase()}`, `${actor.full_name}: ${clean(text, 200)}`, `/assets/${a.id}`);
}
export function retireAsset(app: App, actor: Employee, assetId: string, reason: string): void {
  must(app, actor); const a = getAsset(app, assetId); if (!a) throw new HttpError(404, 'That asset is not in the register.'); if (a.used > 0) throw new HttpError(409, `Take it back from ${a.holders} first.`); if (clean(reason).length < 5) throw new HttpError(400, 'Say why it is being removed (sold, scrapped, subscription stopped).');
  app.db.run("UPDATE assets SET status = 'retired', updated_at = ? WHERE id = ?", [now(), assetId]); log(app, assetId, 'retired', clean(reason, 300), actor.id); audit(app.db, { entity: 'asset', entityId: assetId, action: 'retired', after: { reason }, actorId: actor.id });
}

// ---------- an employee says what they hold (to fill the register the first time) ----------
export function declareAsset(app: App, actor: Employee, input: AssetInput): Asset {
  const f = fields(app, { ...input, cost: 0, monthlyCost: input.monthlyCost ?? 0 }); const nid = app.db.nextId('AST'); const at = now(); const tag = nextTag(app, f.type);
  app.db.run(`INSERT INTO assets (id, tag, ${COLS}, confirmed, created_by, created_at, updated_at) VALUES (?, ?, ${COLS.split(', ').map(() => '?').join(', ')}, 0, ?, ?, ?)`, [nid, tag, ...f.v, actor.id, at, at]);
  app.db.run('INSERT INTO asset_holders (asset_id, employee_id, given_at, ack_at, note) VALUES (?, ?, ?, ?, ?)', [nid, actor.id, at, at, 'Told to HR by the holder']); log(app, nid, 'declared', `${actor.full_name} said they hold this`, actor.id);
  tellHr(app, `${actor.full_name} says they hold: ${f.v[2]}`, 'Check it and confirm, so it joins the register.', '/assets/all?state=unconfirmed', actor.id); return getAsset(app, nid)!;
}
export function confirmDeclared(app: App, actor: Employee, assetId: string, ok: boolean): void {
  must(app, actor); const a = getAsset(app, assetId); if (!a || a.confirmed) throw new HttpError(404, 'There is nothing to confirm here.'); const who = app.db.get<{ employee_id: string }>('SELECT employee_id FROM asset_holders WHERE asset_id = ?', [assetId])?.employee_id;
  if (ok) { app.db.run('UPDATE assets SET confirmed = 1, updated_at = ? WHERE id = ?', [now(), assetId]); log(app, assetId, 'confirmed', 'Confirmed by HR', actor.id); }
  else { app.db.run('DELETE FROM asset_events WHERE asset_id = ?', [assetId]); app.db.run('DELETE FROM asset_holders WHERE asset_id = ?', [assetId]); app.db.run('DELETE FROM assets WHERE id = ?', [assetId]); }
  if (who && who !== actor.id) app.notify.send({ employeeId: who, title: ok ? `${a.name} is confirmed as ${a.tag}` : `${a.name} was not added to the register`, body: ok ? 'It now shows in My assets.' : 'HR did not confirm it. Speak to HR if this is wrong.', link: '/assets', kind: ok ? 'success' : 'warn', email: false });
}

// ---------- transfers: anyone can hand over, HR approves ----------
const TR = `SELECT t.*, a.tag, a.name AS asset, f.full_name AS from_name, o.full_name AS to_name, k.full_name AS asker, d.full_name AS decider FROM asset_transfers t JOIN assets a ON a.id = t.asset_id LEFT JOIN employees f ON f.id = t.from_id LEFT JOIN employees o ON o.id = t.to_id LEFT JOIN employees k ON k.id = t.asked_by LEFT JOIN employees d ON d.id = t.decided_by`;
export const listTransfers = (app: App, f: { pending?: boolean; employeeId?: string } = {}): Transfer[] => app.db.all<Transfer>(`${TR} WHERE 1 = 1 ${f.pending ? "AND t.status = 'pending'" : ''} ${f.employeeId ? 'AND (t.from_id = ? OR t.to_id = ? OR t.asked_by = ?)' : ''} ORDER BY t.asked_at DESC LIMIT 300`, f.employeeId ? [f.employeeId, f.employeeId, f.employeeId] : []);
/** Ask for an asset to move from its holder to a colleague, or back to HR (no "to"). Nothing moves until HR approves. */
export function askTransfer(app: App, actor: Employee, assetId: string, input: { fromId?: string; toId?: string; reason?: string }): Transfer {
  const a = getAsset(app, assetId); if (!a || a.status !== 'active' || !a.confirmed) throw new HttpError(404, 'That asset is not in the register.'); const fromId = input.fromId || actor.id;
  if (fromId !== actor.id && !canManage(app, actor)) throw new HttpError(403, 'You can hand over only what is in your own name.'); if (!open(app, a.id, fromId)) throw new HttpError(409, 'That person does not hold this asset.');
  const to = input.toId ? getEmployee(app.db, input.toId) : undefined; if (input.toId && (!to || to.status !== 'active')) throw new HttpError(400, 'Choose the colleague who will take it.'); if (to && to.id === fromId) throw new HttpError(400, 'Choose someone else to hand it to.');
  if (to && open(app, a.id, to.id)) throw new HttpError(409, `${to.full_name} already holds this.`); const reason = clean(input.reason, 300); if (reason.length < 5) throw new HttpError(400, 'Say why it is being handed over.');
  if (app.db.get("SELECT 1 AS x FROM asset_transfers WHERE asset_id = ? AND from_id = ? AND status = 'pending'", [a.id, fromId])) throw new HttpError(409, 'A handover of this asset is already waiting for HR.');
  const id = app.db.nextId('TR'); const from = getEmployee(app.db, fromId)!; const hr = hrPeople(app);
  const task = createTask(app, actor, { kind: 'approval', type: 'asset', title: `Asset handover: ${a.name} (${a.tag})`, details: `${from.full_name} to ${to ? to.full_name : 'HR (returned)'}. ${reason}`, assigneeId: hr[0] || getSetting(app.db, 'company').cooId, requesterId: actor.id, payload: { transferId: id }, link: '/assets/transfers' });
  app.db.run('INSERT INTO asset_transfers (id, asset_id, from_id, to_id, reason, asked_by, asked_at, task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, a.id, fromId, to?.id || null, reason, actor.id, now(), task.id]);
  tellHr(app, `Asset handover to approve: ${a.name} (${a.tag})`, `${from.full_name} to ${to ? to.full_name : 'HR'}`, '/assets/transfers', hr[0]);
  if (to && to.id !== actor.id) app.notify.send({ employeeId: to.id, title: `${from.full_name} wants to hand ${a.name} to you`, body: 'It will be in your name once HR approves.', link: '/assets', kind: 'info', email: false });
  return app.db.get<Transfer>(`${TR} WHERE t.id = ?`, [id])!;
}
function settle(app: App, id: string, status: 'approved' | 'declined', by: Employee, text: string, fromTask = false): Transfer {
  const t = app.db.get<Transfer & { task_id: string | null }>(`${TR} WHERE t.id = ?`, [id]); if (!t) throw new HttpError(404, 'That handover is not on record.'); if (t.status !== 'pending') return t; const at = now();
  app.db.run('UPDATE asset_transfers SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?', [status, by.id, at, clean(text, 300), id]);
  if (!fromTask && t.task_id) app.db.run('UPDATE tasks SET status = ?, decided_at = ?, decided_by = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status = \'open\'', [status, at, by.id, clean(text, 300), at, t.task_id]);
  return { ...t, status };
}
/** HR approves or declines. On approval the asset leaves one name and enters the other at the same moment. */
export function decideTransfer(app: App, actor: Employee, id: string, decision: 'approved' | 'declined', text = '', fromTask = false): void {
  must(app, actor); const t = app.db.get<Transfer>(`${TR} WHERE t.id = ?`, [id]); if (!t) throw new HttpError(404, 'That handover is not on record.'); if (t.status !== 'pending') return;
  if (decision === 'declined' && clean(text).length < 5) throw new HttpError(400, 'Say why it is declined. The person asking will see it.'); const a = getAsset(app, t.asset_id)!;
  if (decision === 'approved') { const to = t.to_id ? getEmployee(app.db, t.to_id) : undefined; if (t.to_id && (!to || to.status !== 'active')) throw new HttpError(409, 'The person receiving it is no longer active.'); if (!t.from_id || !open(app, a.id, t.from_id)) throw new HttpError(409, 'The asset is no longer with the person handing it over.');
    close(app, a, t.from_id, actor, to ? `handed to ${to.full_name}` : 'returned to HR'); if (to) put(app, getAsset(app, a.id)!, to, actor, `From ${t.from_name}. ${t.reason}`); }
  settle(app, id, decision, actor, text, fromTask); audit(app.db, { entity: 'asset', entityId: a.id, action: `transfer_${decision}`, after: { transfer: id }, actorId: actor.id });
  for (const who of new Set([t.from_id, t.to_id, t.asked_by])) if (who && who !== actor.id) app.notify.send({ employeeId: who, title: `Handover ${decision}: ${a.name} (${a.tag})`, body: decision === 'approved' ? (who === t.to_id ? 'It is now in your name. Confirm you have received it in My assets.' : `It is now with ${t.to_name || 'HR'}.`) : clean(text, 200), link: '/assets', kind: decision === 'approved' ? 'success' : 'warn', email: false });
}
/** Called when the approval is decided from the Approvals page. */
export function transferDecided(app: App, actor: Employee, transferId: string, decision: 'approved' | 'declined', text: string): void { decideTransfer(app, actor, transferId, decision, decision === 'declined' && clean(text).length < 5 ? 'Declined from Approvals' : text, true); }

// ---------- loading the register from Excel ----------
const norm = (s: unknown): string => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const HEAD: Record<string, string[]> = { type: ['type', 'assettype', 'category'], name: ['name', 'assetname', 'asset', 'item', 'description'], model: ['model', 'brandmodel', 'brand', 'make'], serial: ['serialnumber', 'serialno', 'serial', 'imei', 'sno'], holder: ['givento', 'assignedto', 'heldby', 'employee', 'employeename', 'user', 'holder'],
  code: ['employeecode', 'empcode', 'employeeid', 'empid'], bought: ['purchasedate', 'boughton', 'dateofpurchase'], cost: ['cost', 'price', 'purchasecost', 'value', 'amount'], warranty: ['warrantyuntil', 'warrantyend', 'warrantytill', 'warranty'], vendor: ['vendor', 'boughtfrom', 'supplier', 'provider'],
  seats: ['seats', 'licences', 'licenses', 'users'], monthly: ['monthlycost', 'costpermonth', 'monthly'], renews: ['renewson', 'renewaldate', 'renewal', 'expiry', 'expireson'], tag: ['tag', 'assettag', 'assetno', 'assetnumber'], notes: ['notes', 'remarks', 'note'] };
export const TEMPLATE_COLUMNS = ['Type', 'Name', 'Model', 'Serial number', 'Given to', 'Employee code', 'Purchase date', 'Cost', 'Warranty until', 'Vendor', 'Seats', 'Monthly cost', 'Renews on', 'Notes'];
export interface UploadResult { added: number; given: number; skipped: { row: number; why: string }[] }
const dateOf = (v: unknown): string => { const s = String(v ?? '').trim(); if (!s) return ''; if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10); if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToDate(Number(s)) || ''; const m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/.exec(s); return m ? `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
export function uploadAssets(app: App, actor: Employee, filename: string, buf: Buffer): UploadResult {
  must(app, actor); const t = parseTable(filename, buf); const all = [t.headers, ...t.rows]; const hi = all.slice(0, 20).findIndex((r) => { const n = r.map(norm); return n.some((h) => HEAD.name.includes(h)) && n.some((h) => HEAD.type.includes(h)); });
  if (hi < 0) throw new HttpError(400, 'This file needs at least a "Type" column and a "Name" column. Download the sample to see the layout.');
  const head = all[hi].map(norm); const col = (k: string): number => { for (const a of HEAD[k]) { const i = head.indexOf(a); if (i >= 0) return i; } return -1; }; const ci = Object.fromEntries(Object.keys(HEAD).map((k) => [k, col(k)])); const get = (r: string[], k: string): string => (ci[k] >= 0 ? String(r[ci[k]] ?? '').trim() : '');
  const people = app.db.all<Employee>("SELECT * FROM employees WHERE status = 'active'"); const types = [...PHYSICAL_TYPES, ...DIGITAL_TYPES]; const out: UploadResult = { added: 0, given: 0, skipped: [] };
  all.slice(hi + 1).forEach((r, i) => {
    const row = hi + i + 2; const name = get(r, 'name'); if (!name && !get(r, 'type')) return; const rawType = get(r, 'type'); const type = types.find((x) => norm(x) === norm(rawType)) || types.find((x) => norm(rawType) && (norm(x).includes(norm(rawType)) || norm(rawType).includes(norm(x)))) || (/(subscri|plan|saas)/i.test(rawType) ? 'Subscription' : /(licen|software)/i.test(rawType) ? 'Software licence' : /phone|mobile/i.test(rawType) ? 'Mobile phone' : 'Other');
    try {
      const a = saveAsset(app, actor, null, { type, name: name || rawType, model: get(r, 'model'), serialNo: get(r, 'serial'), vendor: get(r, 'vendor'), purchaseDate: dateOf(get(r, 'bought')), cost: Number(get(r, 'cost').replace(/[^\d.]/g, '')) || 0, warrantyUntil: dateOf(get(r, 'warranty')), seats: Number(get(r, 'seats')) || 1, monthlyCost: Number(get(r, 'monthly').replace(/[^\d.]/g, '')) || 0, renewsOn: dateOf(get(r, 'renews')), notes: get(r, 'notes'), tag: get(r, 'tag') }); out.added++;
      const code = get(r, 'code'); const who = get(r, 'holder');
      if (code || who) { const p = people.find((e) => code && e.id.toLowerCase() === code.toLowerCase()) || people.find((e) => who && (e.email.toLowerCase() === who.toLowerCase() || e.full_name.toLowerCase() === who.toLowerCase())) || (who ? people.filter((e) => e.full_name.toLowerCase().includes(who.toLowerCase())) : []).find((_, n, arr) => arr.length === 1);
        if (p) { giveAsset(app, actor, a.id, p.id, 'From the uploaded list'); out.given++; } else out.skipped.push({ row, why: `${a.tag} was added, but "${who || code}" is not an active employee, so it is in the store.` }); }
    } catch (e) { out.skipped.push({ row, why: (e as Error).message }); }
  });
  audit(app.db, { entity: 'asset', entityId: 'upload', action: 'upload', after: { added: out.added, given: out.given, skipped: out.skipped.length }, actorId: actor.id }); return out;
}
export const todayIso = today;
