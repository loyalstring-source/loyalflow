// The English test written by HR: versions, and candidates keeping the paper they were sent.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, HR, SUPPORT_IC, emp } from '../helpers.ts';
import { savePaper, resetPaper, paperInfo, loadPapers } from '../../src/modules/hr/english.ts';
import { TEMPLATES, currentTemplate, templateAt, publicTemplate, scoreObjective } from '../../src/modules/hr/assessment-templates.ts';

let s: TestServer;
before(async () => { s = await startServer(); });
after(async () => { await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const q = (prompt: string, right: number, section = 'language') => ({ section, prompt, options: ['one', 'two', 'three', ''], answer: right });
const good = () => ({ title: 'Loyal String English check', minutes: 20, passageTitle: 'Read this note', passage: 'The shop opens at ten.\nIt closes at eight.', writingPrompt: 'Write a short note to a customer about a late delivery.', wordsMin: 60, wordsMax: 90,
  items: [q('When does the shop open?', 0, 'reading'), q('Pick the correct word', 1), q('Pick the polite reply', 2), q('Pick the past tense', 0), { section: 'language', prompt: '', options: [], answer: -1 }] });

describe('English test written by HR', () => {
  test('the page is for HR only and starts with the standard paper', async () => {
    assert.equal((await (await login(SUPPORT_IC)).get('/hire/english')).status, 403);
    const page = await (await (await login(HR)).get('/hire/english?level=B1')).text();
    assert.ok(page.includes(TEMPLATES.B1.title.replace(/—/g, '—')) || page.includes('Level B1')); assert.ok(page.includes('the standard paper'));
    assert.equal(paperInfo(s.app, 'A2').standard, true);
  });
  test('saving makes a new version; blank questions are dropped; answers stay on the server', () => {
    const p = savePaper(s.app, emp(s.app, HR), 'A2', good());
    assert.equal(p.version, TEMPLATES.A2.version + 1); assert.equal(p.items.length, 4); assert.equal(currentTemplate('A2'), p);
    assert.ok(!JSON.stringify(publicTemplate('A2')).includes('"answer"'));
    assert.deepEqual(scoreObjective('A2', { [p.items[0].id]: 0, [p.items[1].id]: 1, [p.items[2].id]: 0 }), { score: 2, total: 4, reading: 1, readingTotal: 1, language: 1, languageTotal: 3 });
  });
  test('someone invited on the old paper is still shown and scored on the old paper', () => {
    const old = templateAt('A2', TEMPLATES.A2.version); assert.equal(old, TEMPLATES.A2);
    assert.equal(publicTemplate('A2', TEMPLATES.A2.version).title, TEMPLATES.A2.title);
    const key: Record<string, number> = {}; for (const i of TEMPLATES.A2.items) key[i.id] = i.answer;
    assert.equal(scoreObjective('A2', key, TEMPLATES.A2.version).score, TEMPLATES.A2.items.length);
  });
  test('bad papers are refused with a plain reason', () => {
    const hr = emp(s.app, HR);
    assert.throws(() => savePaper(s.app, hr, 'A2', { ...good(), items: good().items.slice(0, 3) }), /at least 4 questions/);
    assert.throws(() => savePaper(s.app, hr, 'A2', { ...good(), items: [...good().items.slice(0, 3), { section: 'language', prompt: 'No answer picked', options: ['a', 'b'], answer: -1 }] }), /correct answer/);
    assert.throws(() => savePaper(s.app, hr, 'A2', { ...good(), passage: '' }), /needs a passage/);
    assert.throws(() => savePaper(s.app, hr, 'A2', { ...good(), minutes: 2 }), /between 5 and 90/);
    assert.throws(() => savePaper(s.app, emp(s.app, SUPPORT_IC), 'A2', good()), /set by HR/);
  });
  test('the form saves through the page, survives a restart, and the standard paper can come back', async () => {
    const hr = await login(HR); const g = good(); const body: Record<string, unknown> = { title: 'Form paper', minutes: 30, passageTitle: g.passageTitle, passage: g.passage, writingPrompt: g.writingPrompt, wordsMin: 60, wordsMax: 90, count: 4 };
    g.items.slice(0, 4).forEach((it, i) => { body[`q_${i}`] = it.prompt; body[`sec_${i}`] = it.section; it.options.forEach((o, k) => { body[`o_${i}_${k}`] = o; }); body[`a_${i}`] = it.answer; });
    assert.equal((await hr.postJson('/hire/english/B1', body)).status, 200); assert.equal(currentTemplate('B1').title, 'Form paper');
    assert.ok(loadPapers(s.app) >= 2); assert.equal(currentTemplate('B1').title, 'Form paper');
    resetPaper(s.app, emp(s.app, HR), 'B1'); assert.equal(currentTemplate('B1').title, TEMPLATES.B1.title); assert.ok(currentTemplate('B1').version > TEMPLATES.B1.version);
  });
});
