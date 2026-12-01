// The English test, written by HR. Each save is a new version of the paper for a level. New invitations get the latest
// version; candidates already invited keep the version they were sent, so nobody's test changes under them.
import type { App } from '../../app.ts';
import { HttpError } from '../../lib/http.ts';
import { audit } from '../../lib/audit.ts';
import type { Employee } from '../people/model.ts';
import { isRecruiter } from './recruiting.ts';
import { TEMPLATES, LEVELS, registerPaper, clearPapers, currentTemplate, type AssessmentTemplate, type ObjectiveItem } from './assessment-templates.ts';

/** Read every saved paper into memory. Called when the server starts. */
export function loadPapers(app: App): number {
  clearPapers(); let n = 0;
  for (const r of app.db.all<{ content: string }>('SELECT content FROM assessment_papers ORDER BY id')) { try { registerPaper(JSON.parse(r.content) as AssessmentTemplate); n++; } catch { /* a damaged row is skipped; the standard paper still works */ } }
  return n;
}
export interface PaperInfo { level: string; paper: AssessmentTemplate; standard: boolean; savedBy: string | null; savedAt: string | null; waiting: number }
export function paperInfo(app: App, level: string): PaperInfo {
  if (!(LEVELS as readonly string[]).includes(level)) throw new HttpError(404, 'There is no such level.');
  const paper = currentTemplate(level);
  const row = app.db.get<{ name: string | null; created_at: string }>('SELECT e.full_name AS name, p.created_at FROM assessment_papers p LEFT JOIN employees e ON e.id = p.created_by WHERE p.level = ? AND p.version = ?', [level, paper.version]);
  const waiting = app.db.get<{ n: number }>("SELECT count(*) AS n FROM assessment_invitations WHERE level = ? AND status IN ('invited','started') AND template_version <> ?", [level, paper.version])?.n || 0;
  return { level, paper, standard: paper === TEMPLATES[level], savedBy: row?.name || null, savedAt: row?.created_at || null, waiting };
}

const text = (v: unknown, max: number): string => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
export interface PaperInput { title?: unknown; minutes?: unknown; passageTitle?: unknown; passage?: unknown; writingPrompt?: unknown; wordsMin?: unknown; wordsMax?: unknown; items?: { id?: unknown; section?: unknown; prompt?: unknown; options?: unknown[]; answer?: unknown }[] }

export function savePaper(app: App, actor: Employee, level: string, input: PaperInput): AssessmentTemplate {
  if (!isRecruiter(app, actor)) throw new HttpError(403, 'The English test is set by HR.');
  if (!(LEVELS as readonly string[]).includes(level)) throw new HttpError(404, 'There is no such level.');
  const title = text(input.title, 120); if (title.length < 3) throw new HttpError(400, 'Give the test a title.');
  const minutes = Math.round(Number(input.minutes)); if (!(minutes >= 5 && minutes <= 90)) throw new HttpError(400, 'The time allowed must be between 5 and 90 minutes.');
  const passage = text(input.passage, 6000).split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const items: ObjectiveItem[] = []; const used = new Set<string>();
  for (const [n, raw] of (input.items || []).entries()) {
    const prompt = text(raw.prompt, 400); if (!prompt) continue;
    const all = (raw.options || []).map((o) => text(o, 200)); const options = all.filter(Boolean);
    if (options.length < 2) throw new HttpError(400, `Question "${prompt.slice(0, 40)}" needs at least two answer choices.`);
    const picked = Number(raw.answer); const right = Number.isInteger(picked) && picked >= 0 && picked < all.length ? all[picked] : '';
    if (!right) throw new HttpError(400, `Choose the correct answer for "${prompt.slice(0, 40)}".`);
    const section = raw.section === 'reading' ? 'reading' : 'language';
    if (section === 'reading' && !passage.length) throw new HttpError(400, 'A reading question needs a passage to read. Add the passage, or change the question to a language question.');
    let id = /^[A-Za-z0-9_-]{1,20}$/.test(String(raw.id || '')) ? String(raw.id) : `q${n + 1}`; while (used.has(id)) id = `${id}x`; used.add(id);
    items.push({ id, section, prompt, options, answer: options.indexOf(right) });
  }
  if (items.length < 4) throw new HttpError(400, 'A test needs at least 4 questions.');
  if (items.length > 40) throw new HttpError(400, 'Keep the test to 40 questions or fewer.');
  const writingPrompt = text(input.writingPrompt, 1500); if (writingPrompt.length < 10) throw new HttpError(400, 'Write the writing task, so the candidate knows what to write.');
  const lo = Math.round(Number(input.wordsMin)) || 80, hi = Math.round(Number(input.wordsMax)) || 120;
  if (!(lo >= 20 && hi > lo && hi <= 600)) throw new HttpError(400, 'The word range for the writing task is not right. For example: 80 to 120.');
  const version = Math.max(currentTemplate(level).version, app.db.get<{ v: number | null }>('SELECT max(version) AS v FROM assessment_papers WHERE level = ?', [level])?.v || 0) + 1;
  const paper: AssessmentTemplate = { level: level as 'A2' | 'B1', version, title, minutes, passageTitle: text(input.passageTitle, 160) || 'Read this', passage, items, writingPrompt, writingWords: [lo, hi] };
  app.db.run('INSERT INTO assessment_papers (level, version, content, created_by, created_at) VALUES (?, ?, ?, ?, ?)', [level, version, JSON.stringify(paper), actor.id, new Date().toISOString()]);
  registerPaper(paper);
  audit(app.db, { actorId: actor.id, entity: 'assessment_paper', entityId: `${level}:${version}`, action: 'saved', after: { questions: items.length, minutes } });
  return paper;
}
/** Go back to the standard paper: saved as a new version so the history stays. */
export function resetPaper(app: App, actor: Employee, level: string): AssessmentTemplate {
  const t = TEMPLATES[level]; if (!t) throw new HttpError(404, 'There is no such level.');
  return savePaper(app, actor, level, { title: t.title, minutes: t.minutes, passageTitle: t.passageTitle, passage: t.passage.join('\n'), writingPrompt: t.writingPrompt, wordsMin: t.writingWords[0], wordsMax: t.writingWords[1], items: t.items.map((i) => ({ ...i })) });
}
