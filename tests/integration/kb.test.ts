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
    assert.throws(() => kb.decide(s.app, ic, id, true), /Support lead, the COO or the CEO/); assert.ok(kb.canApprove(s.app, emp(s.app, SUPPORT_LEAD)), 'the Support lead checks and publishes too');
    assert.throws(() => kb.decide(s.app, coo, id, false, ''), /what should be changed/);
    const live = kb.decide(s.app, emp(s.app, CEO), id, true); assert.equal(live.status, 'published'); assert.ok(live.review_on);
    const hits = kb.search(s.app, 'my readers are not connecting'); assert.equal(hits[0].id, id); assert.ok(hits[0].snippet.includes('\u0001'), 'the matched words are marked');
    assert.ok(kb.requireArticle(s.app, emp(s.app, BDM), id), 'everyone reads a published article');
  });

  test('a change to a published article waits for approval; the old text stays until then', async () => {
    const ic = emp(s.app, SUPPORT_IC); const coo = emp(s.app, COO);
    const out = await kb.saveArticle(s.app, ic, { id, title: 'Reader is not connecting to the tablet', body: `${BODY}\n4. If it still fails, replace the battery.` }); assert.ok(out.note.includes('Support lead'));
    assert.ok(!kb.getArticle(s.app, id)!.body.includes('battery')); assert.equal(kb.search(s.app, 'battery').length, 0); assert.equal(kb.waitingApproval(s.app).length, 1);
    kb.decide(s.app, coo, id, true); assert.ok(kb.getArticle(s.app, id)!.body.includes('battery')); assert.equal(kb.search(s.app, 'battery')[0].id, id);
    kb.archive(s.app, coo, id); assert.equal(kb.search(s.app, 'battery').length, 0); kb.archive(s.app, coo, id, true); assert.equal(kb.search(s.app, 'battery').length, 1);
  });

  test('a text file becomes searchable, and a video needs a few lines of description', async () => {
    const coo = emp(s.app, COO);
    await assert.rejects(() => kb.saveArticle(s.app, coo, { kind: 'video', title: 'Stock audit video', videoUrl: 'https://youtu.be/abcdefghijk', body: '' }), /what the video shows/);
    await assert.rejects(() => kb.saveArticle(s.app, coo, { kind: 'file', title: 'Printer manual', file: { name: 'manual.exe', base64: Buffer.from('x').toString('base64') } }), /PDF, a Word or PowerPoint file/);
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
    assert.equal((await ic.get('/kb/new')).status, 403); assert.equal((await ic.get(`/kb/${id}`)).status, 200); assert.equal((await ic.get('/kb/settings')).status, 403); assert.equal((await (await login(SUPPORT_LEAD)).get('/kb/settings')).status, 403, 'settings stay with the COO and CEO');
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
    assert.equal(r.added, 2); assert.equal(r.published, false); assert.equal(r.skipped, 1); assert.deepEqual(r.skippedTitles, ['Reader is not connecting to the tablet']); assert.equal(r.problems.length, 1);
    assert.equal(kb.search(s.app, 'metres').length, 0, 'not searchable before approval');
    const row = s.app.db.get<{ kind: string; body: string }>("SELECT kind, body FROM kb_articles WHERE title = 'How do I print a tag, quickly?'")!; assert.equal(row.kind, 'faq'); assert.ok(row.body.includes('"Ready"'));
    assert.equal(kb.importFile(s.app, sup, { name: 'faq.csv', base64: b64(csv) }).added, 0, 'loading the same file again adds nothing');
    assert.throws(() => kb.approveAll(s.app, sup), /Support lead, the COO or the CEO/); assert.ok(kb.approveAll(s.app, coo) >= 2); assert.ok(kb.search(s.app, 'metres').length > 0);
    assert.match(kb.importFile(s.app, sup, { name: 'tests.csv', base64: b64('question\nWhat is RFID?\n') }).problems[0], /needs a "question"/);
  });
  test('a Markdown article keeps its title, text and source, and the COO can publish on loading', async () => {
    const coo = emp(s.app, COO); const md = '---\ntitle: Setting up the label printer\nsource: https://example.com/manual\nproduct: Label printer\n---\n# Setting up the label printer\n\n## Steps\n1. Load the **ribbon** with the ink side out.\n2. Open [the driver page](https://example.com/driver) and install it.\n\n* Use only the supplied cable.\n';
    const r = kb.importFile(s.app, coo, { name: 'articles/printer-setup.md', base64: Buffer.from(md).toString('base64') }, { publish: true }); assert.equal(r.added, 1); assert.equal(r.published, true);
    const a = s.app.db.get<{ body: string; product: string; status: string; source: string }>("SELECT body, product, status, source FROM kb_articles WHERE title = 'Setting up the label printer'")!; assert.equal(a.source, 'https://example.com/manual');
    assert.equal(a.status, 'published'); assert.equal(a.product, 'Label printer'); assert.ok(a.body.includes('Load the ribbon') && a.body.includes('the driver page (https://example.com/driver)') && a.body.includes('- Use only') && !a.body.includes('**') && !a.body.includes('#'));
    assert.equal(kb.search(s.app, 'ribbon ink')[0].title, 'Setting up the label printer');
    const c = await login(COO); assert.equal((await c.get('/kb/import')).status, 200); const res = await c.postJson('/kb/import', { file: Buffer.from('title,body\nCourier cut-off time,Parcels booked before 4 pm leave the same day from the Pune office.\n').toString('base64'), fileName: 'more.csv', publish: 'on' });
    assert.equal(res.status, 200, JSON.stringify(res.json)); assert.ok((await (await c.get('/kb/import?done=1')).text()).includes('1 new entry loaded and published'));
  });
});

/** A plain (stored) zip, enough for the loader's reader. */
function zipOf(files: Record<string, string>): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }); const crc = (b: Buffer): number => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const local: Buffer[] = []; const central: Buffer[] = []; let off = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name); const d = Buffer.from(text); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc(d), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    local.push(h, n, d); central.push(c, n); off += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...local, cd, end]);
}

describe('a prepared package, reports of wrong answers, and deleting', () => {
  const HEAD = 'id,collection,category,question,answer,keywords,source_id,evidence\n';
  const pack = (answer: string): string => zipOf({
    'START-HERE.md': '# Read me first\nThis is the guide to the package, not an article for the knowledge base.',
    'customers/articles.csv': `﻿${HEAD}LS-1,Customers,Stock,How do I add labelled stock in the showroom?,"${answer}",stock,S01,Operator guide\nLS-2,Customers,Rates,Why is the 22K rate missing from the rate screen?,Check that the purity and its fine percentage exist under Create Product.,rates,S02,Documented workflow\n`,
    'customers/add-stock.md': '# How do I add labelled stock in the showroom?\nThe same answer again as a Markdown copy, which must not load twice.',
    'sales/articles.csv': `${HEAD}LS-3,Sales,Pricing,What reference price is recorded for the label printer?,Internal reference only. Get an approved quotation before you tell a customer.,price,S03,Internal reference only\n`,
    'product-review/articles.csv': `${HEAD}LS-4,Product review,Design,Online store activation flow,Design specification only. This is not deployed and must not be described to a customer.,design,S04,Design only\n`,
    'admin-do-not-index/portal-acceptance-tests.csv': 'role,question,expected_behavior,topic\nCustomer,Is Total Wt all three together?,weight of one piece,Stock\n'
  }).toString('base64');
  let loadId = '';
  test('the package loads from its sheets only, holds back admin and product-review folders, and a corrected file updates by reference', async () => {
    const lead = emp(s.app, SUPPORT_LEAD); const before = s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kb_articles')!.n;
    const r = kb.importFile(s.app, lead, { name: 'package.zip', base64: pack('Open Add Stock, enter the quantity and the weight of one piece, click Add, then Save.') }); loadId = r.loadId;
    assert.equal(r.added, 3); assert.deepEqual(r.byCollection, { Customers: 2, Sales: 1 }); assert.equal(r.problems.filter((p) => p.includes('held back')).length, 2);
    assert.equal(s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kb_articles')!.n, before + 3, 'no Markdown copy, no guide, no held-back folder');
    const a = s.app.db.get<{ id: string; status: string; ext_id: string; evidence: string; collection: string; product: string; source: string }>("SELECT * FROM kb_articles WHERE ext_id = 'LS-3'")!;
    assert.equal(a.status, 'pending'); assert.equal(a.evidence, 'Internal reference only'); assert.equal(a.collection, 'Sales'); assert.equal(a.product, 'Pricing'); assert.equal(a.source, 'S03');
    const again = kb.importFile(s.app, lead, { name: 'package.zip', base64: pack('Open Add Stock, enter the quantity and the weight of ONE piece (not all pieces), click Add, then Save.') });
    assert.equal(again.added, 0); assert.equal(again.updated, 1); assert.equal(again.skipped, 2); assert.ok(s.app.db.get<{ body: string }>("SELECT body FROM kb_articles WHERE ext_id = 'LS-1'")!.body.includes('ONE piece'));
    assert.equal(kb.loads(s.app).find((l) => l.id === loadId)!.waiting, 3); assert.equal(kb.approveAll(s.app, lead, loadId), 3, 'the Support lead approves the load');
    assert.equal(kb.search(s.app, '22K rate missing')[0].evidence, 'Documented workflow');
  });

  test('anyone can report a wrong answer with the right one; the checker corrects it and the reporter is told', async () => {
    const reader = emp(s.app, BDM); const lead = emp(s.app, SUPPORT_LEAD); const id = s.app.db.get<{ id: string }>("SELECT id FROM kb_articles WHERE ext_id = 'LS-2'")!.id;
    assert.throws(() => kb.flag(s.app, reader, id, 'no'), /what is wrong/);
    kb.flag(s.app, reader, id, 'The purity list is under Masters now, not Create Product.', 'Open Masters, Purity, and add 22K with its fine percentage.');
    assert.equal(kb.openFlags(s.app).filter((f) => f.article_id === id).length, 1); assert.equal(kb.search(s.app, '22K rate missing')[0].flags, 1, 'search shows it is being checked');
    assert.ok(allWaiting(s.app).some((w) => w.key === 'kb-wrong' && w.owners.includes(lead.id)));
    const c = await login(BDM); let t = await (await c.get(`/kb/${id}`)).text(); assert.ok(t.includes('reported this answer as wrong') && t.includes('This answer is wrong') && !t.includes('Suggested correct answer'));
    t = await (await (await login(SUPPORT_LEAD)).get(`/kb/${id}`)).text(); assert.ok(t.includes('Suggested correct answer') && t.includes('Open Masters, Purity'));
    assert.throws(() => kb.dismissFlags(s.app, reader, id), /Support lead/);
    const seen = s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE employee_id = ?', [reader.id])!.n;
    await kb.saveArticle(s.app, lead, { id, title: 'Why is the 22K rate missing from the rate screen?', body: 'Open Masters, Purity, and add 22K with its fine percentage. Then open Rates again.' });
    assert.equal(kb.flagsOf(s.app, id).length, 0); assert.equal(s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notifications WHERE employee_id = ?', [reader.id])!.n, seen + 1);
    assert.equal(kb.search(s.app, 'Masters purity')[0].id, id, 'the corrected text is searchable at once');
    kb.flag(s.app, reader, id, 'Still looks wrong to me.'); assert.equal(kb.dismissFlags(s.app, lead, id, 'Checked on the live screen; it is right.'), 1); assert.equal(kb.openFlags(s.app).length, 0);
  });

  test('a whole load can be deleted, and only the COO or CEO can empty the knowledge base', async () => {
    const lead = emp(s.app, SUPPORT_LEAD); const coo = emp(s.app, COO); const total = s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kb_articles')!.n;
    assert.throws(() => kb.deleteLoad(s.app, emp(s.app, SUPPORT_IC), loadId), /Support lead, the COO or the CEO/);
    assert.equal(kb.deleteLoad(s.app, lead, loadId), 3); assert.equal(s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kb_articles')!.n, total - 3); assert.equal(kb.search(s.app, 'Masters purity').length, 0, 'published entries of the load are gone from search too');
    assert.throws(() => kb.deleteEverything(s.app, lead, 'DELETE'), /Only the COO or the CEO/); assert.throws(() => kb.deleteEverything(s.app, coo, 'delete'), /Type DELETE/);
    const c = await login(COO); assert.ok((await (await c.get('/kb/settings')).text()).includes('Empty the knowledge base'));
    const res = await c.postJson('/kb/delete-all', { typed: 'DELETE' }); assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(s.app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM kb_articles')!.n, 0); assert.equal(kb.search(s.app, 'reader').length, 0); assert.equal((await c.get('/kb')).status, 200);
  });
});

describe('sales documents', () => {
  const b64 = (t: string): string => Buffer.from(t).toString('base64');
  test('the COO adds a document; everyone finds it; a customer gets only the website link; a price list is internal', async () => {
    const coo = emp(s.app, COO); const sales = emp(s.app, BDM); const lead = emp(s.app, SUPPORT_LEAD);
    await assert.rejects(() => kb.saveDoc(s.app, lead, { title: 'Handheld reader tech sheet', docType: 'Tech sheet' }), /by the COO/);
    await assert.rejects(() => kb.saveDoc(s.app, coo, { title: 'Handheld reader tech sheet', docType: 'Tech sheet' }), /Choose the file, or paste its website link/);
    await assert.rejects(() => kb.saveDoc(s.app, coo, { title: 'Hardware price list', docType: 'Price list', publicUrl: 'https://example.com/prices' }), /internal only/);
    const d = await kb.saveDoc(s.app, coo, { title: 'Handheld reader tech sheet', docType: 'Tech sheet', product: 'Handheld reader', version: 'v2', file: { name: 'reader.txt', base64: b64('Reads up to eight metres. Battery lasts a full shift. Weight 480 grams.') } });
    assert.equal(d.article.status, 'published'); assert.equal(d.article.kind, 'doc'); assert.equal(kb.docShareable(d.article), false, 'no website link yet, so nothing to send');
    const hit = kb.search(s.app, 'tech sheet for the handheld reader')[0]; assert.equal(hit.id, d.article.id); assert.equal(hit.doc_type, 'Tech sheet'); assert.equal(kb.search(s.app, 'battery full shift')[0].id, d.article.id, 'the words inside the file are searchable');
    assert.throws(() => kb.logShare(s.app, sales, d.article.id, 'Kalyan Jewellers'), /no website link yet/);
    const oldFile = d.article.file_path; const v3 = await kb.saveDoc(s.app, coo, { id: d.article.id, title: 'Handheld reader tech sheet', docType: 'Tech sheet', product: 'Handheld reader', version: 'v3', publicUrl: 'https://example.com/docs/handheld-reader', file: { name: 'reader-v3.txt', base64: b64('Reads up to ten metres. Battery lasts a full shift.') } });
    assert.equal(v3.article.version, 'v3'); assert.notEqual(v3.article.file_path, oldFile); assert.equal(kb.search(s.app, 'eight').filter((h) => h.id === d.article.id).length, 0, 'the old version is gone from search');
    assert.equal(kb.articleFile(s.app, sales, d.article.id).name, 'reader-v3.txt', 'only the current file can be opened');
    assert.equal(kb.docShareable(v3.article), true); kb.logShare(s.app, sales, d.article.id, 'Kalyan Jewellers'); assert.equal(kb.shareCount(s.app, d.article.id), 1);
    const price = await kb.saveDoc(s.app, coo, { title: 'Hardware price list', docType: 'Price list', body: 'Internal reference prices for readers, printers and tags.', file: { name: 'prices.txt', base64: b64('Handheld reader 85000. Label printer 120000.') } });
    assert.equal(price.article.internal, 1); assert.throws(() => kb.logShare(s.app, sales, price.article.id, 'Anyone'), /internal only/); assert.ok(kb.search(s.app, 'hardware price list')[0].evidence.startsWith('Internal only'));
    const old = await kb.saveDoc(s.app, coo, { title: 'Company profile 2025', docType: 'Company profile', publicUrl: 'https://example.com/profile', validUntil: '2025-12-31' }); assert.equal(kb.docShareable(old.article), false, 'out of date');
    await assert.rejects(() => kb.saveArticle(s.app, coo, { id: d.article.id, title: 'x title', body: 'y'.repeat(30) }), /Sales documents page/);
  });
  test('the pages: sales sees the list and the send box; only the COO sees Add; PowerPoint slides are read', async () => {
    const c = await login(BDM); let t = await (await c.get('/sales-docs')).text(); assert.ok(t.includes('Handheld reader tech sheet') && t.includes('Copy link for customer') && t.includes('Internal only') && !t.includes('href="/sales-docs/new"'));
    assert.equal((await c.get('/sales-docs/new')).status, 403); const id = s.app.db.get<{ id: string }>("SELECT id FROM kb_articles WHERE title = 'Handheld reader tech sheet'")!.id;
    t = await (await c.get(`/kb/${id}`)).text(); assert.ok(t.includes('Send to a customer') && t.includes('https://example.com/docs/handheld-reader') && t.includes('wa.me'));
    const pid = s.app.db.get<{ id: string }>("SELECT id FROM kb_articles WHERE title = 'Hardware price list'")!.id; t = await (await c.get(`/kb/${pid}`)).text(); assert.ok(t.includes('Do not send this document') && !t.includes('Send to a customer'));
    assert.equal((await c.postJson(`/sales-docs/${id}/shared`, { to: 'Tanishq, Pune' })).status, 200);
    const boss = await login(COO); assert.equal((await boss.get('/sales-docs/new')).status, 200); assert.equal((await boss.get(`/sales-docs/${id}/edit`)).status, 200); assert.ok((await (await boss.get(`/kb/${id}`)).text()).includes('Tanishq, Pune'));
    const slide = (n: number, text: string): [string, string] => [`ppt/slides/slide${n}.xml`, `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`];
    assert.equal(kb.pptxText(zipOf(Object.fromEntries([slide(2, 'Why RFID &amp; why now'), slide(1, 'Loyal String company profile'), slide(10, 'Thank you')]))), 'Loyal String company profile\n\nWhy RFID & why now\n\nThank you');
  });
});

describe('internal entries are open only to Sales, Pre-sales, Support leads and management', () => {
  test('others cannot open, list, search or be answered from them', async () => {
    const coo = emp(s.app, COO); const sales = emp(s.app, BDM); const lead = emp(s.app, SUPPORT_LEAD); const supIc = emp(s.app, SUPPORT_IC); const floor = emp(s.app, PRODUCTION_LEAD);
    const hr = s.app.db.get<{ email: string }>("SELECT e.email FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'HR' AND e.functional_role = 'ic' AND e.is_admin = 0 AND e.status = 'active' LIMIT 1")!; const hrIc = emp(s.app, hr.email);
    assert.deepEqual([coo, sales, lead, supIc, hrIc].map((u) => kb.canSeeInternal(s.app, u)), [true, true, true, false, false]); assert.equal(kb.canSeeInternal(s.app, floor), floor.functional_role === 'hod');
    const HEAD = 'id,collection,category,question,answer,keywords,source_id,evidence\n';
    const r = kb.importFile(s.app, coo, { name: 'sales.csv', base64: Buffer.from(`${HEAD}LS-90,Sales,Pricing,What reference price is recorded for the Zebra ZD621R printer?,Internal reference INR 1 lakh 20 thousand excluding GST. Get an approved quote before responding.,zebra price,S9,Internal reference only • quote approval required\nLS-91,Sales,Catalogue,Which Zebra printer encodes RFID labels?,The Zebra ZD621R prints and encodes compatible UHF labels.,zebra,S9,Catalogue reference\n`).toString('base64') }, { publish: true });
    assert.equal(r.added, 2); const priceId = s.app.db.get<{ id: string; internal: number }>("SELECT id, internal FROM kb_articles WHERE ext_id = 'LS-90'")!; assert.equal(priceId.internal, 1); assert.equal(s.app.db.get<{ internal: number }>("SELECT internal FROM kb_articles WHERE ext_id = 'LS-91'")!.internal, 0);
    const ids = (u: typeof coo): string[] => kb.search(s.app, 'Zebra ZD621R reference price', 6, u).map((h) => h.id);
    assert.ok(ids(sales).includes(priceId.id)); assert.ok(ids(lead).includes(priceId.id)); assert.ok(!ids(supIc).includes(priceId.id)); assert.ok(!ids(hrIc).includes(priceId.id)); assert.ok(ids(hrIc).length > 0, 'the open entry is still found');
    assert.throws(() => kb.requireArticle(s.app, hrIc, priceId.id), /not in the knowledge base/); assert.ok(kb.requireArticle(s.app, sales, priceId.id));
    assert.ok(!kb.listPublished(s.app, {}, hrIc).some((a) => a.internal)); assert.ok(kb.listPublished(s.app, {}, sales).some((a) => a.id === priceId.id));
    assert.ok(!kb.listDocs(s.app, '', hrIc).some((a) => a.doc_type === 'Price list')); assert.ok(kb.listDocs(s.app, '', sales).some((a) => a.doc_type === 'Price list'));
    let sent = ''; kb.kbAi.ask = async (parts) => { sent = parts.map((p) => ('text' in p ? p.text : '')).join('\n'); return { ok: true, text: JSON.stringify({ found: true, answer: 'It prints and encodes UHF labels.', sources: [1] }) }; };
    const q = await kb.ask(s.app, hrIc, 'Zebra ZD621R reference price'); await kb.answer(s.app, hrIc, q.qid); assert.ok(sent.includes('prints and encodes') && !sent.includes('1 lakh 20 thousand'), 'the price never reaches the written answer for someone who may not see it');
    const q2 = await kb.ask(s.app, sales, 'Zebra ZD621R reference price'); await kb.answer(s.app, sales, q2.qid); assert.ok(sent.includes('1 lakh 20 thousand') && sent.includes('status of this article: Internal reference only'));
    const c = await login(hr.email); assert.equal((await c.get(`/kb/${priceId.id}`)).status, 404); const t = await (await c.get('/kb?q=Zebra+ZD621R+reference+price')).text(); assert.ok(!t.includes(priceId.id) && !t.includes('1 lakh'));
    const pid = s.app.db.get<{ id: string }>("SELECT id FROM kb_articles WHERE title = 'Hardware price list'")!.id; assert.equal((await c.get(`/kb/${pid}`)).status, 404); assert.equal((await c.get(`/kb/${pid}/file`)).status, 404); assert.ok(!(await (await c.get('/sales-docs')).text()).includes('Hardware price list'));
    const open = s.app.db.get<{ id: string }>("SELECT id FROM kb_articles WHERE ext_id = 'LS-91'")!.id; assert.throws(() => kb.setInternal(s.app, sales, open, true), /Support lead/);
    kb.setInternal(s.app, lead, open, true); assert.throws(() => kb.requireArticle(s.app, hrIc, open), /not in the knowledge base/); kb.setInternal(s.app, lead, open, false); assert.ok(kb.requireArticle(s.app, hrIc, open));
  });
});
