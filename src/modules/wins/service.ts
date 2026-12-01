// The Wins wall: deals won, people who finished everything they planned, birthdays and work anniversaries.
// Everyone in the company can see it and congratulate. Deal amounts are never shown here: the wall is company-wide,
// and the value of a deal stays with sales and leadership.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { localDateString, addDays } from '../../lib/time.ts';
import type { Employee } from '../people/model.ts';

export type WinKind = 'deal' | 'full' | 'birthday' | 'anniversary';
export interface Win { key: string; kind: WinKind; employeeId: string; name: string; designation: string; team: string; headline: string; detail: string; day: string; cheers: number; cheered: boolean; mine: boolean; cheeredBy: string[] }
export interface Upcoming { employeeId: string; name: string; kind: 'birthday' | 'anniversary'; day: string; detail: string }
export interface Wall { today: string; deals: Win[]; fullDay: string | null; fullWaiting: number; full: Win[]; people: Win[]; upcoming: Upcoming[]; latestKey: string }

interface Person { id: string; full_name: string; designation: string; dept: string; date_of_birth: string | null; join_date: string | null }
const people = (app: App): Person[] => app.db.all<Person>("SELECT e.id, e.full_name, e.designation, COALESCE(d.name, '') AS dept, e.date_of_birth, e.join_date FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.status = 'active'");
const istDay = (iso: string): string => localDateString(new Date(iso));

/** People whose every planned line for the day was confirmed Done by their lead. Returns the latest such day in the last week. */
function fullDay(app: App, today: string, byId: Map<string, Person>): { day: string | null; ids: { id: string; n: number }[]; waiting: number } {
  const days = app.db.all<{ day: string }>('SELECT DISTINCT day FROM dsr_items WHERE day < ? AND day >= ? ORDER BY day DESC', [today, localDateString(addDays(new Date(`${today}T06:00:00Z`), -7))]).map((r) => r.day);
  for (const day of days) {
    const per = new Map<string, { all: number; done: number; open: number }>();
    for (const r of app.db.all<{ employee_id: string; status: string }>('SELECT employee_id, status FROM dsr_items WHERE day = ?', [day])) {
      const p = per.get(r.employee_id) || { all: 0, done: 0, open: 0 }; p.all++; if (r.status === 'done') p.done++; if (r.status === 'planned') p.open++; per.set(r.employee_id, p);
    }
    const ids = [...per].filter(([id, p]) => byId.has(id) && p.all > 0 && p.done === p.all).map(([id, p]) => ({ id, n: p.all }));
    const waiting = [...per.values()].filter((p) => p.open > 0).length;
    if (ids.length || day === days[0]) return { day, ids, waiting };
  }
  return { day: null, ids: [], waiting: 0 };
}
/** How many of this person's recent planned days, counting back from `day`, were all done without a break. */
function streak(app: App, employeeId: string, day: string): number {
  const rows = app.db.all<{ day: string; n: number; d: number }>("SELECT day, count(*) AS n, sum(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS d FROM dsr_items WHERE employee_id = ? AND day <= ? GROUP BY day ORDER BY day DESC LIMIT 30", [employeeId, day]);
  let s = 0; for (const r of rows) { if (r.n > 0 && r.d === r.n) s++; else break; } return s;
}
const md = (d: string): string => d.slice(5, 10);
const nice = (day: string): string => new Date(`${day}T06:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

export function buildWall(app: App, viewer: Employee, now = new Date()): Wall {
  const today = localDateString(now); const list = people(app); const byId = new Map(list.map((p) => [p.id, p]));
  const wins: Win[] = [];
  const mk = (key: string, kind: WinKind, p: Person, headline: string, detail: string, day: string): Win => ({ key, kind, employeeId: p.id, name: p.full_name, designation: p.designation, team: p.dept, headline, detail, day, cheers: 0, cheered: false, mine: p.id === viewer.id, cheeredBy: [] });
  // Deals won in the last 14 days.
  const since = addDays(now, -14).toISOString();
  for (const d of app.db.all<{ id: string; won_at: string; owner_id: string; customer: string }>("SELECT d.id, d.won_at, d.owner_id, c.name AS customer FROM deals d JOIN customers c ON c.id = d.customer_id WHERE d.stage = 'won' AND d.won_at >= ? ORDER BY d.won_at DESC LIMIT 12", [since])) {
    const p = byId.get(d.owner_id); if (!p) continue;
    wins.push(mk(`deal:${d.id}`, 'deal', p, `Closed a deal with ${d.customer}`, istDay(d.won_at) === today ? 'Today' : nice(istDay(d.won_at)), istDay(d.won_at)));
  }
  // Everything planned, done.
  const f = fullDay(app, today, byId);
  for (const x of f.ids) { const p = byId.get(x.id)!; const s = f.day ? streak(app, x.id, f.day) : 1;
    wins.push(mk(`full:${f.day}:${x.id}`, 'full', p, `Finished all ${x.n} planned task${x.n === 1 ? '' : 's'}`, s >= 2 ? `${s} days in a row` : nice(f.day!), f.day!)); }
  // Birthdays and work anniversaries. Only the day and month are used: age and year of birth are never shown.
  const upcoming: Upcoming[] = []; const year = today.slice(0, 4);
  for (const p of list) {
    for (let k = 0; k <= 7; k++) {
      const day = localDateString(addDays(now, k));
      if (p.date_of_birth && md(p.date_of_birth) === md(day)) { if (k === 0) wins.push(mk(`birthday:${year}:${p.id}`, 'birthday', p, 'Birthday today', 'Wish them a happy birthday', today)); else upcoming.push({ employeeId: p.id, name: p.full_name, kind: 'birthday', day, detail: 'Birthday' }); }
      const years = p.join_date ? Number(day.slice(0, 4)) - Number(p.join_date.slice(0, 4)) : 0;
      if (p.join_date && md(p.join_date) === md(day) && years >= 1) { const t = `${years} year${years === 1 ? '' : 's'} at Loyal String`; if (k === 0) wins.push(mk(`anniversary:${year}:${p.id}`, 'anniversary', p, t, 'Work anniversary today', today)); else upcoming.push({ employeeId: p.id, name: p.full_name, kind: 'anniversary', day, detail: t }); }
    }
  }
  upcoming.sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
  // Who has congratulated whom.
  if (wins.length) {
    const rows = app.db.all<{ win_key: string; from_id: string; name: string }>(`SELECT c.win_key, c.from_id, e.full_name AS name FROM cheers c JOIN employees e ON e.id = c.from_id WHERE c.win_key IN (${wins.map(() => '?').join(',')}) ORDER BY c.at`, wins.map((w) => w.key));
    const by = new Map(wins.map((w) => [w.key, w]));
    for (const r of rows) { const w = by.get(r.win_key)!; w.cheers++; if (r.from_id === viewer.id) w.cheered = true; if (w.cheeredBy.length < 3) w.cheeredBy.push(r.name.split(' ')[0]); }
  }
  const deals = wins.filter((w) => w.kind === 'deal'); const full = wins.filter((w) => w.kind === 'full').sort((a, b) => a.name.localeCompare(b.name)); const ppl = wins.filter((w) => w.kind === 'birthday' || w.kind === 'anniversary');
  const latestKey = [deals[0]?.key, f.ids.length ? `full:${f.day}` : '', ppl.length ? `people:${today}` : ''].filter(Boolean).join('|');
  return { today, deals, fullDay: f.day, fullWaiting: f.waiting, full, people: ppl, upcoming: upcoming.slice(0, 8), latestKey };
}

/** Congratulate someone for a win that is on the wall right now. Once per person per win; not for your own. */
export function cheer(app: App, actor: Employee, key: string): Win {
  const w = [...((x) => [...x.deals, ...x.full, ...x.people])(buildWall(app, actor))].find((x) => x.key === key);
  if (!w) throw new HttpError(404, 'That is no longer on the wall.');
  if (w.mine) throw new HttpError(400, 'This one is yours. Let the others congratulate you.');
  const added = app.db.run('INSERT OR IGNORE INTO cheers (win_key, to_id, from_id, at) VALUES (?, ?, ?, ?)', [key, w.employeeId, actor.id, new Date().toISOString()]).changes > 0;
  if (added) {
    const what = w.kind === 'deal' ? 'your deal' : w.kind === 'full' ? 'finishing everything you planned' : w.kind === 'birthday' ? 'your birthday' : 'your work anniversary';
    app.notify.send({ employeeId: w.employeeId, title: `${actor.full_name} congratulated you`, body: `For ${what}.`, link: '/wins', kind: 'success', email: false });
    w.cheers++; w.cheered = true;
  }
  return w;
}

/** A deal has just been won: tell everyone, so the whole company can celebrate. No amount is included. */
export function announceDeal(app: App, actor: Employee, customer: string, skip: string[] = []): number {
  const out = new Set([actor.id, ...skip]);
  const ids = app.db.all<{ id: string }>("SELECT id FROM employees WHERE status = 'active'").map((r) => r.id).filter((id) => !out.has(id));
  app.notify.sendMany(ids, { title: `🎉 Deal won: ${customer}`, body: `${actor.full_name} closed it. Open the Wins wall to congratulate.`, link: '/wins', kind: 'success', email: false });
  return ids.length;
}
