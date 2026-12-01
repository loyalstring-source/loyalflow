// Saved views: a person's own named shortcuts to a report or the overview with the filters they chose.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';

export interface SavedView { name: string; href: string }
const OK = /^\/(overview|reports(\/[a-z0-9-]+){0,2})(\?[A-Za-z0-9=&%._-]*)?$/;

export function listViews(app: App, employeeId: string): SavedView[] {
  try { const row = app.db.get<{ value: string }>("SELECT value FROM user_prefs WHERE employee_id = ? AND key = 'report_views'", [employeeId]); const v = row ? JSON.parse(row.value) as unknown : [];
    return Array.isArray(v) ? v.filter((x): x is SavedView => !!x && typeof x.name === 'string' && typeof x.href === 'string' && OK.test(x.href)).slice(0, 20) : []; } catch { return []; }
}
const store = (app: App, employeeId: string, views: SavedView[]): void => { app.db.run("INSERT INTO user_prefs (employee_id, key, value, updated_at) VALUES (?, 'report_views', ?, ?) ON CONFLICT(employee_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [employeeId, JSON.stringify(views), new Date().toISOString()]); };

export function saveView(app: App, employeeId: string, name: string, href: string): SavedView[] {
  const n = name.trim().replace(/\s+/g, ' ').slice(0, 40);
  if (n.length < 2) throw new HttpError(400, 'Give the view a short name.');
  if (!OK.test(href)) throw new HttpError(400, 'Only a report or the overview can be saved as a view.');
  const views = listViews(app, employeeId).filter((v) => v.name.toLowerCase() !== n.toLowerCase());
  if (views.length >= 20) throw new HttpError(400, 'You have 20 saved views. Remove one first.');
  views.push({ name: n, href }); store(app, employeeId, views); return views;
}
export function deleteView(app: App, employeeId: string, name: string): SavedView[] {
  const views = listViews(app, employeeId).filter((v) => v.name !== name); store(app, employeeId, views); return views;
}
