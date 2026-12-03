// Knowledge base: ask, read, write, approve.
import type { App } from '../app.ts';
import { Router, htmlResponse, file, redirect, HttpError, type Ctx } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import * as kb from '../modules/kb/service.ts';
import { kbImportPage, kbFlagModal, salesDocsPage, salesDocFormPage } from '../ui/pages/kb.ts';
import { kbHomePage, kbArticlePage, kbFormPage, kbSettingsModal, answerFragment } from '../ui/pages/kb.ts';
import { done, fail, view, user, str } from './helpers.ts';

export function register(r: Router<Employee>, app: App): void {
  type C = Ctx<Employee>;
  const attempt = async (ctx: C, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1] | Promise<Parameters<typeof done>[1]>) => { try { return done(ctx, await fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };

  // ----- sales documents -----
  r.get('/sales-docs', (ctx) => { const v = view(ctx); const type = ctx.query.get('type') || ''; const all = kb.listDocs(app, '', v.user); return htmlResponse(salesDocsPage(v, { docs: type ? all.filter((a) => a.doc_type === type) : all, canManage: kb.canManageDocs(app, v.user), type, types: [...new Set(all.map((a) => a.doc_type))] })); });
  r.get('/sales-docs/new', (ctx) => { const v = view(ctx); if (!kb.canManageDocs(app, v.user)) throw new HttpError(403, 'Sales documents are added and changed by the COO.'); return htmlResponse(salesDocFormPage(v, null)); });
  r.get('/sales-docs/:id/edit', (ctx) => { const v = view(ctx); if (!kb.canManageDocs(app, v.user)) throw new HttpError(403, 'Sales documents are added and changed by the COO.'); const a = kb.requireArticle(app, v.user, ctx.params.id); if (a.kind !== 'doc') throw new HttpError(404, 'That document is not on record.'); return htmlResponse(salesDocFormPage(v, a)); });
  r.post('/sales-docs/save', (ctx) => attempt(ctx, async (b) => {
    const { article, note } = await kb.saveDoc(app, user(ctx), { id: str(b, 'id') || undefined, title: str(b, 'title'), docType: str(b, 'docType'), product: str(b, 'product'), tags: str(b, 'tags'), body: str(b, 'body'), version: str(b, 'version'), internal: b.internal === 'on' || b.internal === true || b.internal === '1', publicUrl: str(b, 'publicUrl'), validUntil: str(b, 'validUntil'), file: str(b, 'file') ? { base64: str(b, 'file'), name: str(b, 'fileName') || 'file' } : null });
    return { redirect: `/kb/${article.id}`, toast: { title: 'Saved', body: note || 'The team can find it now.', kind: note ? 'warn' : 'success' } };
  }));
  r.post('/sales-docs/:id/shared', (ctx) => attempt(ctx, (b) => { kb.logShare(app, user(ctx), ctx.params.id, str(b, 'to')); return { reload: true, toast: { title: 'Noted', kind: 'success' } }; }));

  r.get('/kb', async (ctx) => {
    const v = view(ctx); const u = v.user; const q = (ctx.query.get('q') || '').trim(); const kind = ctx.query.get('kind') || ''; const product = ctx.query.get('product') || ''; const collection = ctx.query.get('collection') || ''; const waitingOf = ctx.query.get('waiting') || '';
    const write = kb.canWrite(app, u); const approve = kb.canApprove(app, u);
    const found = q.length >= 3 ? await kb.ask(app, u, q) : { qid: 0, hits: [] };
    return htmlResponse(kbHomePage(v, { q: q.length >= 3 ? q : '', qid: found.qid, hits: found.hits, ai: kb.settings(app), canWrite: write, canApprove: approve, kind, product, collection, collections: kb.collections(app), flags: approve ? kb.openFlags(app) : [], loads: approve ? kb.loads(app) : [], waitingCount: approve ? kb.waitingCount(app) : 0, isOwner: kb.owners(app).includes(u.id), products: kb.products(app),
      list: q ? [] : kb.listPublished(app, { kind, product, collection }, u), waiting: approve ? kb.waitingApproval(app, waitingOf) : [], waitingBy: approve ? kb.waitingByCollection(app) : [], waitingOf, drafts: write ? kb.myDrafts(app, u) : [], gaps: write ? kb.gaps(app) : [], due: approve ? kb.dueReview(app) : [], counts: kb.counts(app) }));
  });
  r.get('/kb/new', (ctx) => {
    const v = view(ctx); if (!kb.canWrite(app, v.user)) throw new HttpError(403, 'Articles are written by Support, team leads and heads of department. Tell them what is missing.');
    const seed = { title: '', body: '', ticketId: '', kind: '' };
    const qid = Number(ctx.query.get('question')); if (qid) { const q = kb.gaps(app).find((g) => g.id === qid); if (q) { seed.title = q.question; seed.kind = 'faq'; } }
    const tid = ctx.query.get('ticket'); if (tid) { const t = app.db.get<{ id: string; subject: string; description: string }>('SELECT id, subject, description FROM tickets WHERE id = ?', [tid]); if (t) { seed.title = t.subject; seed.ticketId = t.id; const notes = app.db.all<{ text: string }>("SELECT text FROM ticket_events WHERE ticket_id = ? AND kind IN ('reply', 'resolved', 'note') ORDER BY at", [t.id]).map((e) => e.text).filter(Boolean); seed.body = [`Problem: ${t.description || t.subject}`, notes.length ? `What was done:\n${notes.slice(-6).join('\n')}` : 'What was done:'].join('\n\n'); } }
    return htmlResponse(kbFormPage(v, { a: null, canApprove: kb.canApprove(app, v.user), seed }));
  });
  // The outcome of a person's latest load, shown once on the page they are sent back to.
  const lastImport = new Map<string, kb.ImportResult>();
  r.get('/kb/import', (ctx) => { const v = view(ctx); if (!kb.canWrite(app, v.user)) throw new HttpError(403, 'Articles are written by Support, team leads and heads of department.'); const result = ctx.query.get('done') ? lastImport.get(v.user.id) || null : null; lastImport.delete(v.user.id); return htmlResponse(kbImportPage(v, { canApprove: kb.canApprove(app, v.user), result })); });
  r.post('/kb/import', (ctx) => attempt(ctx, (b) => {
    if (!str(b, 'file')) throw new HttpError(400, 'Choose the file.'); const me = user(ctx);
    const result = kb.importFile(app, me, { base64: str(b, 'file'), name: str(b, 'fileName') || 'file' }, { publish: b.publish === 'on' || b.publish === true || b.publish === '1' }); lastImport.set(me.id, result);
    return { redirect: '/kb/import?done=1' };
  }));
  r.post('/kb/delete-all', (ctx) => attempt(ctx, (b) => { const n = kb.deleteEverything(app, user(ctx), str(b, 'typed')); return { redirect: '/kb', toast: { title: 'The knowledge base is empty', body: `${n} ${n === 1 ? 'entry' : 'entries'} deleted.`, kind: 'success' } }; }));
  r.post('/kb/loads/:id/approve', (ctx) => attempt(ctx, () => { const n = kb.approveAll(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: `${n} published`, kind: 'success' } }; }));
  r.post('/kb/loads/:id/delete', (ctx) => attempt(ctx, () => { const n = kb.deleteLoad(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: 'Load deleted', body: `${n} ${n === 1 ? 'entry' : 'entries'} removed.`, kind: 'success' } }; }));
  r.post('/kb/approve-all', (ctx) => attempt(ctx, (b) => { const n = kb.approveAll(app, user(ctx), '', str(b, 'collection')); return { reload: true, toast: { title: `${n} published`, body: 'Everyone can find them now.', kind: 'success' } }; }));
  r.post('/kb/save', (ctx) => attempt(ctx, async (b) => {
    const { article, note } = await kb.saveArticle(app, user(ctx), { id: str(b, 'id') || undefined, kind: str(b, 'kind'), title: str(b, 'title'), body: str(b, 'body'), product: str(b, 'product'), tags: str(b, 'tags'), videoUrl: str(b, 'videoUrl'), reviewOn: str(b, 'reviewOn'), ticketId: str(b, 'ticketId'), file: str(b, 'file') ? { base64: str(b, 'file'), name: str(b, 'fileName') || 'file' } : null });
    return { redirect: `/kb/${article.id}`, toast: { title: article.status === 'draft' ? 'Saved as a draft' : 'Saved', body: note || (article.status === 'draft' ? (kb.canApprove(app, user(ctx)) ? 'Read it once, then press Publish.' : 'Read it once, then press Send for approval.') : undefined), kind: note.startsWith('The words') ? 'warn' : 'success' } };
  }));
  r.get('/kb/settings', (ctx) => { const v = view(ctx); const owner = kb.owners(app).includes(v.user.id); if (!owner && !v.user.is_admin) throw new HttpError(403, 'Knowledge base settings are changed by the COO, the CEO or an administrator.'); return htmlResponse(kbSettingsModal(v, kb.settings(app), owner)); });
  r.post('/kb/settings', (ctx) => attempt(ctx, (b) => { const s = kb.saveSettings(app, user(ctx), { on: b.on === true || b.on === 'on' || b.on === '1', apiKey: str(b, 'apiKey') }); return { reload: true, toast: { title: 'Saved', body: s.on && !s.hasKey ? 'Written answers stay off until a Gemini key is saved.' : s.enabled ? 'Written answers are on.' : 'Written answers are off. Search still works.', kind: s.on && !s.hasKey ? 'warn' : 'success' } }; }));
  r.get('/kb/answer/:qid', async (ctx) => { const qid = Number(ctx.params.qid); try { return htmlResponse(answerFragment(qid, await kb.answer(app, user(ctx), qid))); } catch (e) { if (e instanceof HttpError) return htmlResponse(''); throw e; } });
  r.post('/kb/q/:qid/vote', (ctx) => attempt(ctx, (b) => { kb.voteAnswer(app, user(ctx), Number(ctx.params.qid), str(b, 'helpful') === '1'); return { toast: { title: 'Thank you', body: str(b, 'helpful') === '1' ? undefined : 'The team that writes articles will see this.', kind: 'success' } }; }));
  r.post('/kb/q/:qid/handled', (ctx) => attempt(ctx, () => { kb.handled(app, user(ctx), Number(ctx.params.qid)); return { reload: true }; }));
  r.get('/kb/:id', (ctx) => {
    const v = view(ctx); const a = kb.requireArticle(app, v.user, ctx.params.id); if (a.status === 'published') kb.opened(app, a.id);
    let proposed = null; if (a.pending) { try { proposed = JSON.parse(a.pending); } catch { proposed = null; } }
    return htmlResponse(kbArticlePage(v, { a, canWrite: kb.canWrite(app, v.user), canApprove: kb.canApprove(app, v.user), mine: a.author_id === v.user.id, proposed, flags: kb.flagsOf(app, a.id), canManageDocs: kb.canManageDocs(app, v.user), shares: a.kind === 'doc' && (kb.canManageDocs(app, v.user) || kb.canApprove(app, v.user)) ? kb.sharesOf(app, a.id) : [], shareCount: a.kind === 'doc' ? kb.shareCount(app, a.id) : 0 }));
  });
  r.get('/kb/:id/edit', (ctx) => { const v = view(ctx); if (kb.getArticle(app, ctx.params.id)?.kind === 'doc') return redirect(`/sales-docs/${ctx.params.id}/edit`); if (!kb.canWrite(app, v.user)) throw new HttpError(403, 'Articles are written by Support, team leads and heads of department.'); const a = kb.requireArticle(app, v.user, ctx.params.id); return htmlResponse(kbFormPage(v, { a, canApprove: kb.canApprove(app, v.user), seed: { title: '', body: '', ticketId: a.ticket_id || '', kind: a.kind } })); });
  r.get('/kb/:id/flag', (ctx) => htmlResponse(kbFlagModal(kb.requireArticle(app, user(ctx), ctx.params.id))));
  r.post('/kb/:id/flag', (ctx) => attempt(ctx, (b) => { kb.flag(app, user(ctx), ctx.params.id, str(b, 'note'), str(b, 'fix')); return { reload: true, toast: { title: 'Reported', body: 'The Support lead has been told and will check it.', kind: 'success' } }; }));
  r.post('/kb/:id/flags/dismiss', (ctx) => attempt(ctx, (b) => { kb.dismissFlags(app, user(ctx), ctx.params.id, str(b, 'note')); return { reload: true, toast: { title: 'Closed', body: 'The people who reported it have been told.', kind: 'success' } }; }));
  r.get('/kb/:id/file', (ctx) => { const f = kb.articleFile(app, user(ctx), ctx.params.id); return file(f.buf, f.name, f.mime, true); });
  r.post('/kb/:id/submit', (ctx) => attempt(ctx, () => { const a = kb.submit(app, user(ctx), ctx.params.id); return { reload: true, toast: a.status === 'published' ? { title: 'Published', body: 'Everyone can find it now.', kind: 'success' } : { title: 'Sent for approval', body: 'The Support lead will check it.', kind: 'success' } }; }));
  r.post('/kb/:id/decide', (ctx) => attempt(ctx, (b) => { const ok = str(b, 'approve') === '1'; kb.decide(app, user(ctx), ctx.params.id, ok, str(b, 'note')); return { reload: true, toast: { title: ok ? 'Published' : 'Sent back', kind: 'success' } }; }));
  r.post('/kb/:id/internal', (ctx) => attempt(ctx, (b) => { const a = kb.setInternal(app, user(ctx), ctx.params.id, str(b, 'internal') === '1'); return { reload: true, toast: { title: a.internal ? 'Now internal only' : 'Open to everyone', body: a.internal ? 'Only Sales, Pre-sales, Support leads and management can find it.' : undefined, kind: 'success' } }; }));
  r.post('/kb/:id/archive', (ctx) => attempt(ctx, (b) => { const a = kb.archive(app, user(ctx), ctx.params.id, str(b, 'back') === '1'); return { reload: true, toast: { title: a.status === 'archived' ? 'Removed' : 'Published again', kind: 'success' } }; }));
  r.post('/kb/:id/reviewed', (ctx) => attempt(ctx, () => { kb.reviewed(app, user(ctx), ctx.params.id); return { reload: true, toast: { title: 'Noted', body: 'It will come up again in six months.', kind: 'success' } }; }));
  r.post('/kb/:id/vote', (ctx) => attempt(ctx, (b) => { kb.voteArticle(app, user(ctx), ctx.params.id, str(b, 'helpful') === '1'); return { toast: { title: 'Thank you', kind: 'success' } }; }));
}
