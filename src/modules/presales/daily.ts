// The Pre-sales daily activity log. The team kept this by hand in Excel (one line per person per day: calls made,
// potential clients, details shared, appointments booked, deals closed). LoyalFlow now works the same line out from what
// callers record on leads, and the old Excel log can be loaded once so the history from before is kept beside it.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import { parseTable } from '../../lib/tabular.ts';
import { localDateString, isWorkingDay } from '../../lib/time.ts';
import { holidaySet, shiftByCode } from '../../lib/settings.ts';
import type { Employee } from '../people/model.ts';
import { canRun } from './service.ts';

export interface DailyRow { day: string; member: string; employeeId: string | null; calls: number | null; potential: number | null; shared: number | null; appointments: number | null; closed: number | null; status: string; notes: string; source: 'excel' | 'live' }
const MON: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
function dayOf(v: string): string | null {
  const s = v.trim(); let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/](\d{2,4})$/.exec(s); if (m && MON[m[2].toLowerCase()]) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${MON[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s); if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}
/** A figure, or null when the cell says it was not tracked or the person was away (NA, A, absent, blank, a word). Never zero by default. */
const figure = (v: string): number | null => (/^\d{1,5}$/.test(v.trim()) ? Number(v.trim()) : null);
function statusOf(raw: string, cells: string[]): string {
  const s = raw.trim(); const all = cells.map((c) => c.trim().toLowerCase());
  if (/^(a|absent)$/i.test(s) || (all.length && all.every((c) => c === 'a' || c === 'absent'))) return 'Absent';
  if (!s || /^na$/i.test(s)) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const norm = (h: string): string => h.toLowerCase().replace(/[^a-z]/g, '');

export interface HistoryResult { rows: number; saved: number; skipped: number; from: string; to: string; members: { name: string; matched: string | null; days: number }[] }
/** Load the old Excel log. A line already loaded for the same person and day is replaced, so the file can be loaded again safely. */
export function importHistory(app: App, actor: Employee, filename: string, buf: Buffer): HistoryResult {
  if (!canRun(app, actor)) throw new HttpError(403, 'Loading the old daily log is for the Pre-sales team and sales managers.');
  if (!buf.length) throw new HttpError(400, 'Choose a file first.');
  // Files saved by Excel on Windows are often not UTF-8; the names and numbers read the same either way.
  let t; try { t = parseTable(filename, /\.xlsx$/i.test(filename) ? buf : (buf.toString('utf8').includes('\uFFFD') ? Buffer.from(buf.toString('latin1'), 'utf8') : buf)); } catch (e) { throw new HttpError(400, `That file could not be read. (${(e as Error).message})`); }
  const all = [t.headers, ...t.rows]; const at = all.findIndex((r) => r.some((c) => norm(c) === 'date') && r.some((c) => /member|executive|name/.test(norm(c))) && r.some((c) => norm(c).startsWith('calls')));
  if (at < 0) throw new HttpError(400, 'This does not look like the daily activity log. It needs columns for Date, Pre-sales Member and Calls Made.');
  const head = all[at].map(norm); const col = (test: (h: string) => boolean): number => head.findIndex(test);
  const cDate = col((h) => h === 'date'), cMember = col((h) => /member|executive|name/.test(h)), cCalls = col((h) => h.startsWith('calls')), cPot = col((h) => h.startsWith('potential')), cShared = col((h) => h.includes('shared')), cAppt = col((h) => h.startsWith('appointment')), cClosed = col((h) => h.includes('closed')), cStatus = col((h) => h === 'status'), cNotes = col((h) => h.startsWith('note') || h.startsWith('remark'));
  const people = app.db.all<{ id: string; full_name: string }>("SELECT e.id, e.full_name FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code IN ('PRE','SAL')");
  const match = (name: string): string | null => { const n = name.trim().toLowerCase(); const hits = people.filter((p) => p.full_name.toLowerCase() === n || p.full_name.toLowerCase().split(' ')[0] === n); return hits.length === 1 ? hits[0].id : null; };
  let saved = 0, skipped = 0; const days: string[] = []; const members = new Map<string, { name: string; matched: string | null; days: number }>(); const now = new Date().toISOString();
  app.db.transaction(() => {
    for (const r of all.slice(at + 1)) {
      const day = dayOf(r[cDate] || ''); const member = (r[cMember] || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (!day || !member) { if (r.some((c) => c.trim())) skipped++; continue; }
      const cell = (i: number): string => (i >= 0 ? r[i] || '' : ''); const nums = [cCalls, cPot, cShared, cAppt, cClosed].map(cell);
      const emp = match(member); const notes = cell(cNotes).trim(); const m = members.get(member.toLowerCase()) || { name: member, matched: emp ? people.find((p) => p.id === emp)!.full_name : null, days: 0 }; m.days++; members.set(member.toLowerCase(), m);
      app.db.run(`INSERT INTO presales_history (day, member, employee_id, calls, potential, shared, appointments, closed, status, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(day, member) DO UPDATE SET employee_id = excluded.employee_id, calls = excluded.calls, potential = excluded.potential, shared = excluded.shared, appointments = excluded.appointments, closed = excluded.closed, status = excluded.status, notes = excluded.notes`,
        [day, member, emp, ...nums.map(figure), statusOf(cell(cStatus), nums), /^(na|absent|drive)$/i.test(notes) ? '' : notes.slice(0, 300), actor.id, now]);
      saved++; days.push(day);
    }
  });
  if (!saved) throw new HttpError(400, 'No lines with a date and a name were found in the file.');
  days.sort(); audit(app.db, { actorId: actor.id, entity: 'presales_history', entityId: filename.slice(0, 80), action: 'loaded', after: { saved, skipped, from: days[0], to: days[days.length - 1] } });
  return { rows: all.length - at - 1, saved, skipped, from: days[0], to: days[days.length - 1], members: [...members.values()] };
}
export function historySpan(app: App): { n: number; from: string | null; to: string | null } { const r = app.db.get<{ n: number; a: string | null; b: string | null }>('SELECT count(*) AS n, min(day) AS a, max(day) AS b FROM presales_history'); return { n: r?.n || 0, from: r?.a || null, to: r?.b || null }; }

const istDay = "date(v.at, '+330 minutes')";
/** One line per person per day. A day worked out from leads replaces the Excel line for the same person and day. */
export function dailyLog(app: App, from: string, to: string, personId = ''): DailyRow[] {
  const out = new Map<string, DailyRow>(); const key = (day: string, who: string): string => `${day}|${who}`;
  for (const h of app.db.all<{ day: string; member: string; employee_id: string | null; calls: number | null; potential: number | null; shared: number | null; appointments: number | null; closed: number | null; status: string; notes: string; full_name: string | null }>(
    'SELECT h.*, e.full_name FROM presales_history h LEFT JOIN employees e ON e.id = h.employee_id WHERE h.day BETWEEN ? AND ?', [from, to])) {
    if (personId && h.employee_id !== personId) continue;
    out.set(key(h.day, h.employee_id || h.member.toLowerCase()), { day: h.day, member: h.full_name || h.member, employeeId: h.employee_id, calls: h.calls, potential: h.potential, shared: h.shared, appointments: h.appointments, closed: h.closed, status: h.status, notes: h.notes, source: 'excel' });
  }
  const live = new Map<string, DailyRow>(); const row = (day: string, id: string, name: string): DailyRow => { const k = key(day, id); let r = live.get(k); if (!r) { r = { day, member: name, employeeId: id, calls: 0, potential: 0, shared: 0, appointments: 0, closed: 0, status: '', notes: '', source: 'live' }; live.set(k, r); } return r; };
  for (const e of app.db.all<{ day: string; who: string; name: string; kind: string; outcome: string; n: number }>(`SELECT ${istDay} AS day, v.actor_id AS who, p.full_name AS name, v.kind, v.outcome, count(*) AS n FROM lead_events v JOIN employees p ON p.id = v.actor_id WHERE ${istDay} BETWEEN ? AND ? AND v.kind IN ('call','visit','whatsapp','demo') GROUP BY 1, 2, 4, 5`, [from, to])) {
    if (personId && e.who !== personId) continue; const r = row(e.day, e.who, e.name);
    if (e.kind === 'call') { r.calls! += e.n; if (e.outcome === 'interested') r.potential! += e.n; }
    else if (e.kind === 'visit') { if (e.outcome === 'interested' || e.outcome === 'wants_demo') r.potential! += e.n; }
    else if (e.kind === 'whatsapp') r.shared! += e.n; else if (e.kind === 'demo' && e.outcome.startsWith('planned')) r.appointments! += e.n;
  }
  for (const d of app.db.all<{ day: string; who: string; name: string; n: number }>("SELECT date(d.won_at, '+330 minutes') AS day, l.owner_id AS who, p.full_name AS name, count(*) AS n FROM leads l JOIN deals d ON d.id = l.deal_id JOIN employees p ON p.id = l.owner_id WHERE d.stage = 'won' AND date(d.won_at, '+330 minutes') BETWEEN ? AND ? GROUP BY 1, 2", [from, to])) { if (personId && d.who !== personId) continue; row(d.day, d.who, d.name).closed! += d.n; }
  // Pre-sales people on days they did nothing on leads still get a line, so an absent day or a training day is visible.
  const firstLive = app.db.get<{ d: string | null }>("SELECT min(date(at, '+330 minutes')) AS d FROM lead_events")?.d || null; const today = localDateString(new Date()); const holidays = holidaySet(app.db);
  if (firstLive) for (const p of app.db.all<Employee>("SELECT e.* FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'PRE' AND e.status = 'active'")) {
    if (personId && p.id !== personId) continue; const shift = shiftByCode(app.db, p.shift_code);
    for (let t = new Date(`${from > firstLive ? from : firstLive}T06:00:00Z`); localDateString(t) <= (to < today ? to : today); t = new Date(t.getTime() + 86_400_000)) { if (isWorkingDay(t, shift, holidays)) row(localDateString(t), p.id, p.full_name); }
  }
  const ids = [...new Set([...live.values()].map((r) => r.employeeId!))];
  if (ids.length) {
    const q = ids.map(() => '?').join(',');
    const att = new Set(app.db.all<{ k: string }>(`SELECT date || '|' || employee_id AS k FROM attendance WHERE check_in IS NOT NULL AND date BETWEEN ? AND ? AND employee_id IN (${q})`, [from, to, ...ids]).map((r) => r.k));
    const leave = app.db.all<{ employee_id: string; from_date: string; to_date: string; days: number }>(`SELECT employee_id, from_date, to_date, days FROM leave_requests WHERE status = 'approved' AND to_date >= ? AND from_date <= ? AND employee_id IN (${q})`, [from, to, ...ids]);
    const notes = new Map<string, string[]>(); for (const n of app.db.all<{ k: string; title: string }>(`SELECT day || '|' || employee_id AS k, title FROM dsr_items WHERE day BETWEEN ? AND ? AND employee_id IN (${q}) ORDER BY created_at`, [from, to, ...ids])) notes.set(n.k, [...(notes.get(n.k) || []), n.title]);
    for (const r of live.values()) { const k = key(r.day, r.employeeId!); const lv = leave.find((l) => l.employee_id === r.employeeId && l.from_date <= r.day && l.to_date >= r.day);
      const did = (r.calls || 0) + (r.shared || 0) + (r.appointments || 0) + (r.potential || 0) > 0;
      r.status = lv ? (lv.days < 1 ? 'Half day' : 'Leave') : att.has(k) || did ? 'Worked' : r.day < today ? 'Absent' : 'Not checked in yet';
      r.notes = (notes.get(k) || []).slice(0, 3).join('; ').slice(0, 200);
      // Away with nothing recorded: the figures are empty, not zero, as in the old log.
      if (!did && r.status !== 'Worked') { r.calls = r.potential = r.shared = r.appointments = null; if (!r.closed) r.closed = null; } }
  }
  for (const [k, r] of live) out.set(k, r);
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day) || a.member.localeCompare(b.member));
}
