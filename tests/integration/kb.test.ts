// Knowledge base (write, approve, search, ask, written answer) and My jobs, the production floor screen.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, COO, CEO, BDM, SUPPORT_IC, SUPPORT_LEAD, PRODUCTION_LEAD, emp } from '../helpers.ts';
import * as kb from '../../src/modules/kb/service.ts';
import { allWaiting } from '../../src/modules/nudges/chase.ts';
import { createWorkOrder, getWorkOrder, stagesInUse } from '../../src/modules/production/service.ts';
import { myJobs } from '../../src/routes/jobs.ts';

let s: TestServer;
before(async () => { s = await startServer(); s.app.db.run('DELETE FROM kb_index'); s.app.db.run('DELETE FROM kb_questions'); s.app.db.run('DELETE FROM kb_articles'); });
after(async () => { kb.kbAi.ask = null; await s.close(); });
const login = async (email: string): Promise<Client> => { const c = new Client(s.base); await c.login(email); return c; };
const BODY = 'When the handheld reader does not connect to the tablet:\n1. Switch Bluetooth off and on in the tablet.\n2. Hold the reader trigger for five seconds until the blue light blinks.\n3. In Sparkle RFID open Settings, Devices, and press Pair again.';

describe('knowledge base', () => {
  let id = '';
  test('a draft and an article waiting for approval cannot be found; only the COO or CEO publishes', async () => {
    const ic = emp(s.app, SUPPORT_IC); const coo = emp(s.app, COO);
    await assert.rejects(() => kb.saveArticle(s.app, emp(s.app, BDM), { title: 'Reader pairing', body: BODY }), /written by Support/);
    await assert.rejects(() => kb.saveArticle(s.app, ic, { title: 'Reader pairing', body: 'short' }), /steps or the explanation/);
    const made = await kb.saveArticle(s.app, ic, { kind: 'article', title: 'Reader is not connecting to the tablet', body: BODY, product: 'Handheld reader', tags: 'bluetooth pairing' }); id = made.article.id;
    assert.equal(made.article.status, 'draft'); assert.equal(kb.search(s.app, 'reader not connecting').length, 0);
    assert.throws(() => kb.requireArticle(s.app, emp(s.app, BDM), id), /not in the knowledge base/, 'a draft is hidden from readers');
    assert.equal(kb.submit(s.app, ic, id).status, 'pending'); assert.equal(kb.search(s.app, 'reader not connecting').length, 0);
    assert.ok(allWaiting(s.app).some((w) => w.key === 'kb' && w.owners.includes(coo.id)), 'it shows in the COO\'s waiting list');
    assert.throws(() => kb.decide(s.app, emp(s.app, SUPPORT_LEAD), id, true), /COO or the CEO/);
    assert.throws(() => kb.decide(s.app, coo, id, false, ''), /what should be changed/);
    const live = kb.decide(s.app, emp(s.app, CEO), id, true); assert.equal(live.status, 'published'); assert.ok(live.review_on);
    const hits = kb.search(s.app, 'my readers are not connecting'); assert.equal(hits[0].id, id); assert.ok(hits[0].snippet.includes('\u0001'), 'the matched words are marked');
    assert.ok(kb.requireArticle(s.app, emp(s.app, BDM), id), 'everyone reads a published article');
  });

  test('a change to a published article waits for approval; the old text stays until then', async () => {
    const ic = emp(s.app, SUPPORT_IC); const coo = emp(s.app, COO);
    const out = await kb.saveArticle(s.app, ic, { id, title: 'Reader is not connecting to the tablet', body: `${BODY}\n4. If it still fails, replace the battery.` }); assert.ok(out.note.includes('COO and CEO'));
    assert.ok(!kb.getArticle(s.app, id)!.body.includes('battery')); assert.equal(kb.search(s.app, 'battery').length, 0); assert.equal(kb.waitingApproval(s.app).length, 1);
    kb.decide(s.app, coo, id, true); assert.ok(kb.getArticle(s.app, id)!.body.includes('battery')); assert.equal(kb.search(s.app, 'battery')[0].id, id);
    kb.archive(s.app, coo, id); assert.equal(kb.search(s.app, 'battery').length, 0); kb.archive(s.app, coo, id, true); assert.equal(kb.search(s.app, 'battery').length, 1);
  });

  test('a text file becomes searchable, and a video needs a few lines of description', async () => {
    const coo = emp(s.app, COO);
    await assert.rejects(() => kb.saveArticle(s.app, coo, { kind: 'video', title: 'Stock audit video', videoUrl: 'https://youtu.be/abcdefghijk', body: '' }), /what the video shows/);
    await assert.rejects(() => kb.saveArticle(s.app, coo, { kind: 'file', title: 'Printer manual', file: { name: 'manual.exe', base64: Buffer.from('x').toString('base64') } }), /PDF, a Word file/);
    const f = await kb.saveArticle(s.app, coo, { kind: 'file', title: 'Label printer manual', file: { name: 'manual.txt', base64: Buffer.from('To calibrate the label printer hold the feed button until it prints a ribbon test pattern.').toString('base64') } });
    assert.equal(kb.submit(s.app, coo, f.article.id).status, 'published', 'an approver publishes directly');
    assert.equal(kb.search(s.app, 'calibrate ribbon')[0].id, f.article.id); assert.equal(kb.articleFile(s.app, emp(s.app, BDM), f.article.id).name, 'manual.txt');
  });

  test('a question is noted; with AI on the answer is written only from the passages, and "not found" is said plainly', async () => {
    const ic = emp(s.app, SUPPORT_IC); const coo = emp(s.app, COO);
    const miss = await kb.ask(s.app, ic, 'how to renew the AMC contract'); assert.equal(miss.hits.length, 0); assert.ok(kb.gaps(s.app).some((g) => g.id === miss.qid), 'it is on the list of what to write next');
    assert.equal((await kb.answer(s.app, ic, miss.qid)).state, 'off', 'written answers are off until switched on');
    assert.throws(() => kb.saveSettings(s.app, ic, { on: true }), /COO, the CEO or an administrator/);
    let seen = ''; kb.kbAi.ask = async (parts) => { seen = parts.map((p) => ('text' in p ? p.text : '')).join('\n'); return { ok: true, text: JSON.stringify({ found: true, answer: '1. Switch Bluetooth off and on.\n2. Hold the trigger for five seconds.', sources: [1] }) }; };
    assert.equal(kb.saveSettings(s.app, coo, { on: true }).enabled, true);
    const q = await kb.ask(s.app, ic, 'reader not connecting to tablet'); const a = await kb.answer(s.app, ic, q.qid);
    assert.equal(a.state, 'ok'); assert.equal(a.sources[0].id, id); assert.ok(seen.includes('ONLY the numbered passages') && seen.includes('Hold the reader trigger'), 'the passages go with the question');
    await assert.rejects(() => kb.answer(s.app, emp(s.app, BDM), q.qid), /not on record/, 'one person cannot read another\'s question');
    kb.kbAi.ask = async () => ({ ok: true, text: JSON.stringify({ found: false, answer: '' }) });
    const q2 = await kb.ask(s.app, ic, 'reader warranty period'); assert.equal((await kb.answer(s.app, ic, q2.qid)).state, 'none'); assert.ok(kb.gaps(s.app).some((g) => g.id === q2.qid));
    kb.voteAnswer(s.app, ic, q.qid, false); assert.ok(kb.gaps(s.app).some((g) => g.id === q.qid), 'an answer that did not help is on the list too');
  });

  test('the pages: anyone can ask, the answer arrives as its own piece, and a ticket shows matching articles', async () => {
    const ic = await login(BDM); let r = await ic.get('/kb'); assert.equal(r.status, 200); let t = await r.text(); assert.ok(t.includes('Knowledge base') && !t.includes('href="/kb/new"'));
    kb.kbAi.ask = async () => ({ ok: true, text: JSON.stringify({ found: true, answer: 'Hold the trigger for five seconds.', sources: [1] }) });
    r = await ic.get('/kb?q=reader+not+connecting'); t = await r.text(); assert.ok(t.includes('<mark>')); const m = /data-load="(\/kb\/answer\/\d+)"/.exec(t); assert.ok(m, 'the answer is loaded after the page');
    t = await (await ic.get(m![1])).text(); assert.ok(t.includes('Hold the trigger') && t.includes('Written by AI from'));
    assert.equal((await ic.get('/kb/new')).status, 403); assert.equal((await ic.get(`/kb/${id}`)).status, 200); assert.equal((await ic.get('/kb/settings')).status, 403);
    const sup = await login(SUPPORT_IC); assert.equal((await sup.get('/kb/new')).status, 200);
    const saved = await sup.postJson('/kb/save', { kind: 'faq', title: 'What is the warranty on a handheld reader?', body: 'One year from the invoice date, covering manufacturing faults.' }); assert.equal(saved.status, 200, JSON.stringify(saved.json));
    const tid = s.app.db.get<{ id: string }>('SELECT id FROM tickets LIMIT 1')!.id; s.app.db.run('UPDATE tickets SET subject = ? WHERE id = ?', ['Reader not connecting after update', tid]);
    t = await (await sup.get(`/tickets/${tid}`)).text(); assert.ok(t.includes('From the knowledge base') && t.includes(`/kb/${id}`));
  });
});

describe('my jobs: the production floor screen', () => {
  test('a floor worker takes a free job, starts it and finishes it; another person\'s job is closed to them', async () => {
    const db = s.app.db; const lead = emp(s.app, PRODUCTION_LEAD);
    const floor = db.all<{ email: string; id: string }>("SELECT e.email, e.id FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'PRD' AND e.functional_role = 'ic' AND e.is_admin = 0 AND e.status = 'active' LIMIT 2");
    assert.equal(floor.length, 2, 'two floor workers in the sample data'); const me = emp(s.app, floor[0].email);
    const w = createWorkOrder(s.app, lead, { product: 'RFID tag 12mm', qty: 500, assigneeId: lead.id }); const other = createWorkOrder(s.app, lead, { product: 'Antenna', qty: 2, assigneeId: floor[1].id });
    assert.ok(myJobs(s.app, me).free.some((x) => x.id === w.id)); assert.ok(!myJobs(s.app, lead).free.length, 'the lead uses the board');
    const c = await login(floor[0].email); let t = await (await c.get('/my-jobs')).text(); assert.ok(t.includes('I will do this') && t.includes(w.id));
    assert.ok((await (await c.get('/')).text()).includes('href="/my-jobs"'), 'the menu shows My jobs, not the board');
    assert.equal((await c.postJson(`/my-jobs/${other.id}/start`, {})).status, 403);
    assert.equal((await c.postJson(`/my-jobs/${w.id}/take`, {})).status, 200); assert.equal(getWorkOrder(s.app, w.id)!.assignee_id, me.id); assert.equal(getWorkOrder(s.app, w.id)!.stage, 'in_production');
    assert.equal((await c.postJson(`/my-jobs/${w.id}/problem`, { note: 'Tag roll finished' })).status, 200); assert.ok(getWorkOrder(s.app, w.id)!.notes.includes('Tag roll finished'));
    assert.equal((await c.postJson(`/my-jobs/${w.id}/done`, {})).status, 200); assert.equal(getWorkOrder(s.app, w.id)!.stage, stagesInUse(s.app).includes('qc') ? 'qc' : 'packed');
    assert.equal((await c.postJson(`/my-jobs/${w.id}/done`, {})).status, 409);
    t = await (await (await login(PRODUCTION_LEAD)).get('/')).text(); assert.ok(t.includes('href="/production"'));
  });
});

describe('loading many entries from a file', () => {
  test('a two-column FAQ sheet: question becomes the title, answer the body; repeats are skipped; the COO approves all at once', async () => {
    const sup = emp(s.app, SUPPORT_IC); const coo = emp(s.app, COO); const b64 = (t: string): string => Buffer.from(t).toString('base64');
    const csv = 'question,answer\n"How do I print a tag, quickly?","Open Tagging, choose the item, and press Print. The printer must show ""Ready""."\nWhat is the reading range of the handheld?,About two to three metres in open air and less near metal trays.\nEmpty one,\nReader is not connecting to the tablet,This title is already in the knowledge base so it is skipped.\n';
    assert.throws(() => kb.importFile(s.app, emp(s.app, BDM), { name: 'faq.csv', base64: b64(csv) }), /written by Support/);
    const r = kb.importFile(s.app, sup, { name: 'faq.csv', base64: b64(csv) });
    assert.equal(r.added, 2); assert.equal(r.published, false); assert.deepEqual(r.skipped, ['Reader is not connecting to the tablet']); assert.equal(r.problems.length, 1);
    assert.equal(kb.search(s.app, 'metres').length, 0, 'not searchable before approval');
    const row = s.app.db.get<{ kind: string; body: string }>("SELECT kind, body FROM kb_articles WHERE title = 'How do I print a tag, quickly?'")!; assert.equal(row.kind, 'faq'); assert.ok(row.body.includes('"Ready"'));
    assert.equal(kb.importFile(s.app, sup, { name: 'faq.csv', base64: b64(csv) }).added, 0, 'loading the same file again adds nothing');
    assert.throws(() => kb.approveAll(s.app, sup), /COO or the CEO/); assert.ok(kb.approveAll(s.app, coo) >= 2); assert.ok(kb.search(s.app, 'metres').length > 0);
    assert.match(kb.importFile(s.app, sup, { name: 'tests.csv', base64: b64('question\nWhat is RFID?\n') }).problems[0], /needs a "question"/);
  });
  test('a Markdown article keeps its title, text and source, and the COO can publish on loading', async () => {
    const coo = emp(s.app, COO); const md = '---\ntitle: Setting up the label printer\nsource: https://example.com/manual\nproduct: Label printer\n---\n# Setting up the label printer\n\n## Steps\n1. Load the **ribbon** with the ink side out.\n2. Open [the driver page](https://example.com/driver) and install it.\n\n* Use only the supplied cable.\n';
    const r = kb.importFile(s.app, coo, { name: 'articles/printer-setup.md', base64: Buffer.from(md).toString('base64') }, { publish: true }); assert.equal(r.added, 1); assert.equal(r.published, true);
    const a = s.app.db.get<{ body: string; product: string; status: string }>("SELECT body, product, status FROM kb_articles WHERE title = 'Setting up the label printer'")!;
    assert.equal(a.status, 'published'); assert.equal(a.product, 'Label printer'); assert.ok(a.body.includes('Load the ribbon') && a.body.includes('the driver page (https://example.com/driver)') && a.body.includes('- Use only') && a.body.includes('Source: https://example.com/manual') && !a.body.includes('**') && !a.body.includes('#'));
    assert.equal(kb.search(s.app, 'ribbon ink')[0].title, 'Setting up the label printer');
    const c = await login(COO); assert.equal((await c.get('/kb/import')).status, 200); const res = await c.postJson('/kb/import', { file: Buffer.from('title,body\nCourier cut-off time,Parcels booked before 4 pm leave the same day from the Pune office.\n').toString('base64'), fileName: 'more.csv', publish: 'on' });
    assert.equal(res.status, 200, JSON.stringify(res.json)); assert.ok((await (await c.get('/kb/import?done=1')).text()).includes('1 entry loaded and published'));
  });
});
