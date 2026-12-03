// Profile photos. One small picture per employee, kept in the data folder with the other private files and
// shown wherever that person's name appears with an avatar: lists, boards, the top bar, and reports.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { can } from '../../lib/scope.ts';
import { setPhotoIndex, setPeopleIndex } from '../../ui/components.ts';
import type { Employee } from './model.ts';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

/** The browser shrinks a photo to a small square before sending it, so this is generous. */
export const MAX_PHOTO_BYTES = 1_500_000;
const dir = (app: App): string => join(app.cfg.dataDir, 'vault', 'photos');

/** Told apart by the first bytes of the file, never by its name. */
function kind(buf: Buffer): { ext: string; type: string } | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', type: 'image/png' };
  if (buf.length > 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', type: 'image/webp' };
  return null;
}
const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** Tell the page components which people have a photo. Called when the server starts and after every change. */
export function refreshPhotoIndex(app: App): void {
  setPeopleIndex(app.db.all<{ id: string; full_name: string }>("SELECT id, full_name FROM employees ORDER BY status = 'active' DESC, id"));
  setPhotoIndex(app.db.all<{ id: string; full_name: string; photo_at: string }>("SELECT id, full_name, photo_at FROM employees WHERE photo_path IS NOT NULL AND photo_path <> ''"));
}
/** A person may change their own photo; an administrator of People may change anyone's. */
export function canChangePhoto(app: App, actor: Employee, employeeId: string): boolean { return actor.id === employeeId || can(app.db, actor, 'people.admin'); }

export function savePhoto(app: App, actor: Employee, employeeId: string, buf: Buffer): void {
  if (!canChangePhoto(app, actor, employeeId)) throw new HttpError(403, 'You can change your own photo. Changing someone else’s is for People administrators.');
  if (!app.db.get('SELECT id FROM employees WHERE id = ?', [employeeId])) throw new HttpError(404, 'That person is not on record.');
  if (!buf.length) throw new HttpError(400, 'Choose a photo first.');
  if (buf.length > MAX_PHOTO_BYTES) throw new HttpError(400, 'That photo is too large. Choose one under 1.5 MB.');
  const k = kind(buf); if (!k) throw new HttpError(400, 'That file is not a photo LoyalFlow can show. Use a JPG, PNG or WebP picture.');
  mkdirSync(dir(app), { recursive: true });
  const old = app.db.get<{ photo_path: string | null }>('SELECT photo_path FROM employees WHERE id = ?', [employeeId])?.photo_path;
  const file = `${employeeId}-${Date.now().toString(36)}.${k.ext}`; writeFileSync(join(dir(app), file), buf);
  const at = new Date().toISOString();
  app.db.run('UPDATE employees SET photo_path = ?, photo_at = ?, updated_at = ? WHERE id = ?', [file, at, at, employeeId]);
  if (old && old !== file) { try { unlinkSync(join(dir(app), old)); } catch { /* the old file was already gone */ } }
  audit(app.db, { actorId: actor.id, entity: 'employee', entityId: employeeId, action: 'photo.changed' });
  refreshPhotoIndex(app);
}
export function removePhoto(app: App, actor: Employee, employeeId: string): void {
  if (!canChangePhoto(app, actor, employeeId)) throw new HttpError(403, 'You can remove your own photo. Removing someone else’s is for People administrators.');
  const old = app.db.get<{ photo_path: string | null }>('SELECT photo_path FROM employees WHERE id = ?', [employeeId])?.photo_path;
  if (!old) return;
  app.db.run('UPDATE employees SET photo_path = NULL, photo_at = NULL, updated_at = ? WHERE id = ?', [new Date().toISOString(), employeeId]);
  try { unlinkSync(join(dir(app), old)); } catch { /* already gone */ }
  audit(app.db, { actorId: actor.id, entity: 'employee', entityId: employeeId, action: 'photo.removed' });
  refreshPhotoIndex(app);
}
export function photoFile(app: App, employeeId: string): { body: Buffer; type: string } | null {
  const p = app.db.get<{ photo_path: string | null }>('SELECT photo_path FROM employees WHERE id = ?', [employeeId])?.photo_path;
  if (!p || !/^[\w-]+\.(jpg|png|webp)$/.test(p)) return null;
  const path = join(dir(app), p); if (!existsSync(path)) return null;
  return { body: readFileSync(path), type: TYPES[p.split('.').pop()!] };
}
