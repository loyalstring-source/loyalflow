// Knowledge base: ask a question, read an article, write one, and approve what others wrote.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { icon, pill, empty, field, input, textarea, select, button, notice, who } from '../components.ts';
import { fmtDate } from '../../lib/time.ts';
import { KINDS, KIND_LABEL, type Article, type Hit, type Answer, type Question, type KbSettings, type Proposed, type Kind } from '../../modules/kb/service.ts';

const KIND_ICON: Record<Kind, string> = { article: 'file', faq: 'ticket', file: 'file', video: 'bolt' };
const kindPill = (k: Kind): Raw => pill(KIND_LABEL[k], k === 'faq' ? 'accent' : k === 'video' ? 'violet' : k === 'file' ? 'coral' : 'ink');
/** The matched words come back between two marker characters; everything else is escaped as usual. */
const marked = (s: string): Raw => html`${s.split('\u0001').map((part, i) => { if (!i) return html`${part}`; const [hit, ...rest] = part.split('\u0002'); return html`<mark>${hit}</mark>${rest.join('')}`; })}`;
const searchBox = (q: string, big = true): Raw => html`<form class="kb-ask" action="/kb" method="get" role="search">${icon('search', 20)}<input type="search" name="q" value="${q}" placeholder="Type your question, for example: reader is not connecting" aria-label="Ask the knowledge base" ${when(big && !q, 'autofocus')} required minlength="3" maxlength="300"><button class="btn btn-primary" type="submit">Ask</button></form>`;
const row = (a: Article, extra: Raw | string = ''): Raw => html`<a class="list-row" href="/kb/${a.id}"><span style="flex:1;min-width:0"><b style="display:block">${a.title}</b><span class="small muted">${kindPill(a.kind)} ${a.product ? `${a.product} · ` : ''}${a.id}${extra ? html` · ${extra}` : ''}</span></span><span class="small muted">${fmtDate(a.updated_at)}</span></a>`;

export interface KbHome { q: string; qid: number; hits: Hit[]; ai: KbSettings; canWrite: boolean; canApprove: boolean; list: Article[]; kind: string; product: string; products: string[]; waiting: Article[]; drafts: Article[]; gaps: Question[]; due: Article[]; counts: { published: number; asked30: number; answered30: number } }
export function kbHomePage(v: View, d: KbHome): Raw {
  const filter = (k: string, label: string): Raw => html`<a class="chip ${d.kind === k ? 'on' : ''}" href="/kb${k || d.product ? '?' : ''}${k ? `kind=${k}` : ''}${k && d.product ? '&' : ''}${d.product ? `product=${encodeURIComponent(d.product)}` : ''}">${label}</a>`;
  return page(v, { title: 'Knowledge base', navTab: 'kb', subtitle: `Ask in your own words, in English or Hindi. ${d.counts.published} approved ${d.counts.published === 1 ? 'article' : 'articles'}.`,
    actions: html`${when(d.canApprove || !!v.user.is_admin, () => button('Settings', { modal: '/kb/settings', kind: 'ghost' }))}${when(d.canWrite, () => html`${button('Load many from a file', { href: '/kb/import' })}${button('Add to the knowledge base', { href: '/kb/new', kind: 'primary', icon: 'plus' })}`)}`,
    body: html`<section class="card">${searchBox(d.q)}</section>
      ${when(d.q, () => html`
        ${when(d.hits.length && d.ai.enabled, () => html`<section class="card kb-answer" data-load="/kb/answer/${d.qid}"><h2>Answer</h2><p class="small muted">Reading the articles and writing the answer…</p></section>`)}
        <section class="card"><div class="card-head"><h2>${d.hits.length ? 'From the knowledge base' : 'Nothing found'}</h2><span class="small muted">${d.hits.length || ''}</span></div>
          ${d.hits.length ? html`<div class="list">${d.hits.map((h) => html`<a class="list-row" href="/kb/${h.id}?q=${d.qid}"><span style="flex:1;min-width:0"><b style="display:block">${h.title}</b><span class="small" style="display:block;margin:2px 0">${marked(h.snippet)}</span><span class="small muted">${kindPill(h.kind)} ${h.product}${when(h.video_url, ' · has a video')}${when(h.file_name, () => html` · ${h.file_name}`)}</span></span></a>`)}</div>`
            : html`<p class="small" style="margin:8px 0 0">The knowledge base has nothing on this yet. Your question has been noted, and the team that writes articles will see it. Try other words, or ask your team lead.</p>`}
        </section>`)}
      ${when(!d.q, () => html`
        ${when(d.canApprove && d.waiting.length, () => html`<section class="card"><div class="card-head"><h2>Waiting for your approval</h2><span class="row" style="gap:10px;align-items:center"><span class="small muted">${d.waiting.length}</span>${when(d.waiting.filter((a) => a.status === 'pending').length > 1, () => button(`Approve all ${d.waiting.filter((a) => a.status === 'pending').length} new`, { post: '/kb/approve-all', size: 'sm', kind: 'good', confirm: 'Publish every new article in this list without opening each one? Read a few first if this file is new to you.' }))}</span></div><div class="list">${d.waiting.slice(0, 60).map((a) => row(a, html`${a.status === 'published' ? 'change' : 'new'} from ${a.pending_name || a.author_name || ''}`))}</div></section>`)}
        ${when(d.drafts.length, () => html`<section class="card"><div class="card-head"><h2>My drafts</h2><span class="small muted">Not sent yet</span></div><div class="list">${d.drafts.map((a) => row(a, a.sent_back ? html`<b class="c-crit">sent back</b>` : 'draft'))}</div></section>`)}
        ${when(d.canWrite && d.gaps.length, () => html`<section class="card"><div class="card-head"><h2>Questions with no good answer</h2><span class="small muted">What to write next · last 60 days</span></div><div class="list">${d.gaps.slice(0, 15).map((g) => html`<div class="list-row" style="align-items:center"><span style="flex:1;min-width:0"><b style="display:block">${g.question}</b><span class="small muted">${g.asker || ''} · ${fmtDate(g.created_at)} · ${g.found ? (g.helpful === 0 ? 'answer did not help' : 'no answer in the articles') : 'nothing found'}</span></span><span class="row" style="gap:6px">${button('Write it', { href: `/kb/new?question=${g.id}`, size: 'sm' })}${button('Done', { post: `/kb/q/${g.id}/handled`, size: 'sm', kind: 'ghost', title: 'Take this off the list' })}</span></div>`)}</div></section>`)}
        ${when(d.canApprove && d.due.length, () => html`<section class="card"><div class="card-head"><h2>Due for a fresh look</h2><span class="small muted">Open, check it is still right, and confirm</span></div><div class="list">${d.due.slice(0, 10).map((a) => row(a, `review was due ${fmtDate(a.review_on)}`))}</div></section>`)}
        <section class="card"><div class="card-head"><h2>Browse</h2><span class="small muted">${d.list.length}</span></div>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0">${filter('', 'All')}${KINDS.map((k) => filter(k, k === 'faq' ? 'Questions' : `${KIND_LABEL[k]}s`))}${when(d.products.length, () => html`<span class="small muted" style="margin-left:8px">Product:</span>${d.products.map((p) => html`<a class="chip ${d.product === p ? 'on' : ''}" href="/kb?product=${encodeURIComponent(p)}${d.kind ? `&kind=${d.kind}` : ''}">${p}</a>`)}${when(d.product, () => html`<a class="small" href="/kb${d.kind ? `?kind=${d.kind}` : ''}">clear</a>`)}`)}</div>
          ${d.list.length ? html`<div class="list">${d.list.map((a) => row(a))}</div>` : empty(d.canWrite ? 'Nothing here yet. Add the first article, file or video.' : 'Nothing here yet.', '📚')}
        </section>
        ${when(d.canWrite && d.counts.asked30, () => html`<p class="small muted">Last 30 days: ${d.counts.asked30} ${d.counts.asked30 === 1 ? 'question' : 'questions'} asked, ${d.counts.answered30} found an answer.</p>`)}`)}` });
}

/** The written answer, loaded into the search page after the results are already on screen. */
export function answerFragment(qid: number, a: Answer): Raw {
  if (a.state === 'off') return html``;
  if (a.state === 'error') return html`<h2>Answer</h2><p class="small muted">The written answer is not available just now (${a.error || 'no reply'}). The articles below still apply.</p>`;
  if (a.state === 'none') return html`<h2>Answer</h2><p class="small">The articles below do not answer this exactly. Open the closest one, or ask your team lead. Your question has been noted for the team that writes articles.</p>`;
  return html`<h2>Answer</h2><div class="kb-text">${a.text}</div>
    <p class="small muted" style="margin:10px 0 6px">Written by AI from: ${a.sources.map((s, i) => html`${i ? ', ' : ''}<a href="/kb/${s.id}">${s.title}</a>`)}. Open the article before you tell a customer.</p>
    <div class="row" style="gap:6px;align-items:center"><span class="small">Did this help?</span>${button('Yes', { post: `/kb/q/${qid}/vote`, body: { helpful: '1' }, size: 'sm' })}${button('No', { post: `/kb/q/${qid}/vote`, body: { helpful: '0' }, size: 'sm', kind: 'ghost' })}</div>`;
}

/** A YouTube link becomes a player; any other link stays a button. */
function videoBlock(url: string): Raw {
  const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([\w-]{11})/.exec(url);
  return html`${when(m, () => html`<div class="kb-video"><iframe src="https://www.youtube-nocookie.com/embed/${m![1]}" title="Video" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`)}<p style="margin:8px 0 0"><a class="btn btn-sm" href="${url}" target="_blank" rel="noopener">${icon('bolt', 14)} Open the video</a></p>`;
}

export function kbArticlePage(v: View, d: { a: Article; canWrite: boolean; canApprove: boolean; mine: boolean; proposed: Proposed | null }): Raw {
  const a = d.a; const live = a.status === 'published';
  const state = a.status === 'draft' ? pill('Draft', 'warn') : a.status === 'pending' ? pill('Waiting for approval', 'accent') : a.status === 'archived' ? pill('Removed', 'crit') : html``;
  return page(v, { title: a.title, navTab: 'kb', subtitle: html`${kindPill(a.kind)} ${state} ${a.product} ${when(a.tags, () => html`<span class="muted">· ${a.tags}</span>`)}`,
    actions: html`${button('Back to search', { href: '/kb', kind: 'ghost' })}${when((d.canWrite && live) || (d.mine && a.status === 'draft') || (d.canApprove && a.status !== 'archived'), () => button(live && !d.canApprove ? 'Suggest a change' : 'Edit', { href: `/kb/${a.id}/edit` }))}
      ${when(a.status === 'draft' && (d.mine || d.canApprove), () => button(d.canApprove ? 'Publish' : 'Send for approval', { post: `/kb/${a.id}/submit`, kind: 'primary', confirm: d.canApprove ? 'Publish this for everyone?' : 'Send this to the COO and CEO for approval?' }))}`,
    body: html`
      ${when(a.sent_back && (d.mine || d.canApprove), () => notice('warn', html`<b>Sent back:</b> ${a.sent_back}`))}
      ${when(d.canApprove && a.status === 'pending', () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><span><b>New article from ${a.pending_name || a.author_name || 'a colleague'}.</b> <span class="small muted">Read it below. Nobody else can see or search it until you approve.</span></span><span class="row" style="gap:6px">${button('Send back', { post: `/kb/${a.id}/decide`, body: { approve: '0' }, prompt: 'What should be changed?', promptKey: 'note' })}${button('Approve and publish', { post: `/kb/${a.id}/decide`, body: { approve: '1' }, kind: 'good' })}</span></div></section>`)}
      ${when(d.canApprove && live && d.proposed, () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><span><b>${a.pending_name || 'A colleague'} proposed a change.</b> <span class="small muted">The published text stays as it is until you approve.</span></span><span class="row" style="gap:6px">${button('Send back', { post: `/kb/${a.id}/decide`, body: { approve: '0' }, prompt: 'Why is the change not accepted?', promptKey: 'note' })}${button('Approve the change', { post: `/kb/${a.id}/decide`, body: { approve: '1' }, kind: 'good' })}</span></div>
        <h3 style="margin-top:12px">Proposed text</h3><p style="margin:4px 0"><b>${d.proposed!.title}</b></p><div class="kb-text">${d.proposed!.body}</div></section>`)}
      ${when(!d.canApprove && live && a.pending && a.pending_by === v.user.id, () => notice('accent', 'Your change is with the COO and CEO. The text below is the published one.'))}
      <section class="card">
        ${when(a.video_url, () => videoBlock(a.video_url))}
        ${when(a.body, () => html`<div class="kb-text" ${when(a.video_url, () => html`style="margin-top:12px"`)}>${a.body}</div>`)}
        ${when(a.file_path, () => html`<p style="margin:12px 0 0"><a class="btn" href="/kb/${a.id}/file" target="_blank" rel="noopener">${icon('file', 16)} Open ${a.file_name}</a>${when(!a.file_text && a.file_mime === 'application/pdf', () => html` <span class="small muted">The words inside this file are not searchable; only the summary is.</span>`)}</p>`)}
      </section>
      ${when(live, () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><div class="row" style="gap:6px;align-items:center"><span class="small">Did this help?</span>${button('Yes', { post: `/kb/${a.id}/vote`, body: { helpful: '1' }, size: 'sm' })}${button('No', { post: `/kb/${a.id}/vote`, body: { helpful: '0' }, size: 'sm', kind: 'ghost' })}</div>
        <span class="small muted">${a.views} ${a.views === 1 ? 'view' : 'views'} · ${a.helpful} found it helpful${when(a.not_helpful, () => html` · ${a.not_helpful} did not`)}</span></div></section>`)}
      <section class="card"><div class="dl-grid small">
        <span class="muted">Written by</span><span>${who(a.author_name, a.author_id || '')}</span>
        ${when(a.approved_by, () => html`<span class="muted">Approved by</span><span>${who(a.approver_name, a.approved_by || '')} <span class="muted">on ${fmtDate(a.approved_at)}</span></span>`)}
        ${when(live && a.review_on, () => html`<span class="muted">Check again by</span><span>${fmtDate(a.review_on)}</span>`)}
        ${when(a.ticket_id, () => html`<span class="muted">From ticket</span><span><a href="/desk/${a.ticket_id}">${a.ticket_id}</a></span>`)}
      </div>
      ${when(d.canApprove, () => html`<div class="row" style="gap:6px;margin-top:12px">${when(live, () => html`${button('Still correct: check again in 6 months', { post: `/kb/${a.id}/reviewed`, size: 'sm' })}${button('Remove from the knowledge base', { post: `/kb/${a.id}/archive`, size: 'sm', kind: 'ghost', confirm: 'Remove this article? It stops showing in search at once. You can bring it back later.' })}`)}${when(a.status === 'archived', () => button('Bring back and publish', { post: `/kb/${a.id}/archive`, body: { back: '1' }, size: 'sm' }))}</div>`)}</section>` });
}

export function kbFormPage(v: View, d: { a: Article | null; canApprove: boolean; seed: { title: string; body: string; ticketId: string; kind: string } }): Raw {
  const a = d.a; const kind = a?.kind || d.seed.kind || 'article'; const proposing = !!a && a.status === 'published' && !d.canApprove;
  return page(v, { title: a ? (proposing ? 'Suggest a change' : 'Edit') : 'Add to the knowledge base', navTab: 'kb', subtitle: a ? a.title : 'It is saved as a draft first. Nobody else sees it until the COO or CEO approves.',
    actions: button('Cancel', { href: a ? `/kb/${a.id}` : '/kb', kind: 'ghost' }),
    body: html`<section class="card"><form class="form" data-ajax action="/kb/save">${when(a, () => html`<input type="hidden" name="id" value="${a!.id}">`)}<input type="hidden" name="ticketId" value="${d.seed.ticketId}">
      ${a ? html`<p class="small muted" style="margin:0">${KIND_LABEL[a.kind]} · ${a.id}</p>` : field('What are you adding?', select('kind', [{ value: 'article', label: 'An article: steps or an explanation' }, { value: 'faq', label: 'A question and its answer' }, { value: 'file', label: 'A file: PDF, Word or text' }, { value: 'video', label: 'A video link (YouTube)' }].map((o) => ({ ...o, selected: o.value === kind })), { id: 'kb-kind' }))}
      ${field('Title, or the question', input('title', { value: a?.title || d.seed.title, required: true, placeholder: 'Write it the way a colleague would ask, for example: Reader is not connecting to the tablet' }))}
      <div class="grid grid-2">${field('Product', input('product', { value: a?.product || '', placeholder: 'For example: Sparkle RFID, Handheld reader, ERP' }))}${field('Other words people may search', input('tags', { value: a?.tags || '', placeholder: 'For example: bluetooth, pairing, not detecting' }), 'Optional. Include the Hindi words people use.')}</div>
      ${field('Steps, answer or summary', textarea('body', { value: a?.body || d.seed.body, rows: 14, placeholder: 'One step per line.\n1. Open …\n2. Press …\nFor a file or a video, write what it covers in two or three lines.' }), 'Do not put customer names, phone numbers or passwords here.')}
      ${field('Video link', input('videoUrl', { value: a?.video_url || '', placeholder: 'https://www.youtube.com/watch?v=…' }), 'Optional, except for a video.')}
      ${when(!proposing, () => field(a?.file_path ? `File (now: ${a.file_name}). Choose another to replace it` : 'File', html`<input class="input" type="file" name="file" accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg" style="padding:8px">`, 'PDF, Word (.docx), text or a picture, up to 5 MB. The words inside a PDF or Word file become searchable.'))}
      ${field('Check again by', input('reviewOn', { type: 'date', value: a?.review_on || '' }), 'Optional. Left empty, it is six months after approval.')}
      <div class="row" style="justify-content:flex-end;gap:8px">${button(proposing ? 'Send the change for approval' : 'Save', { type: 'submit', kind: 'primary' })}</div>
    </form></section>` });
}

export function kbSettingsModal(v: View, s: KbSettings): Raw {
  return modal({ title: 'Knowledge base settings', body: html`<form class="form" data-ajax action="/kb/settings">
    <p class="small muted" style="margin:0">Search always works and stays on this server. The written answer sends the question and the matching passages of your articles to Google's Gemini. Keep customer details out of articles.</p>
    <label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="on" ${when(s.on, 'checked')}> <span>Write an answer in words (AI)</span></label>
    ${field('Gemini API key', input('apiKey', { type: 'password', placeholder: s.hasKey ? `Saved (${s.keyHint || 'set on the server'}). Leave empty to keep it` : 'Paste the key from Google AI Studio', autocomplete: 'off' }), s.hasKey ? 'The same key is used for reading CVs in Hiring.' : 'No key is saved yet, so written answers stay off. The same key is used for reading CVs in Hiring.')}
    <div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form>` });
}

/** Up to three matching articles for a ticket, shown on the ticket page. */
export function kbSuggestCard(subject: string, hits: Hit[]): Raw {
  return html`<section class="card"><div class="card-head"><h2>From the knowledge base</h2><a class="small" href="/kb?q=${encodeURIComponent(subject.slice(0, 200))}">Ask about this ticket</a></div>
    ${hits.length ? html`<div class="list">${hits.map((h) => html`<a class="list-row" href="/kb/${h.id}" target="_blank" rel="noopener"><span style="flex:1;min-width:0"><b style="display:block">${h.title}</b><span class="small muted">${marked(h.snippet)}</span></span></a>`)}</div>` : html`<p class="small muted" style="margin:6px 0 0">No article matches this ticket yet.</p>`}</section>`;
}

export function kbImportPage(v: View, d: { canApprove: boolean; result: import('../../modules/kb/service.ts').ImportResult | null }): Raw {
  const r = d.result;
  return page(v, { title: 'Load many from a file', navTab: 'kb', subtitle: 'For FAQs and articles you already have in a sheet or as Markdown files.', actions: button('Back to the knowledge base', { href: '/kb', kind: 'ghost' }),
    body: html`
      ${when(r, () => html`<section class="card"><h2>${r!.added} ${r!.added === 1 ? 'entry' : 'entries'} loaded${r!.published ? ' and published' : ''}</h2>
        <p class="small" style="margin:6px 0 0">${r!.added ? (r!.published ? 'Everyone can find them now.' : d.canApprove ? html`They are under <a href="/kb">Waiting for your approval</a>. Nobody else can find them until you approve.` : 'They are with the COO and CEO for approval.') : 'Nothing new was added.'}</p>
        ${when(r!.skipped.length, () => html`<p class="small" style="margin:8px 0 0"><b>${r!.skipped.length} already in the knowledge base, left as they are:</b> ${r!.skipped.slice(0, 12).join(' · ')}${when(r!.skipped.length > 12, ' …')}</p>`)}
        ${when(r!.problems.length, () => html`<p class="small" style="margin:8px 0 2px"><b>Left out:</b></p><ul class="small" style="margin:0;padding-left:18px">${r!.problems.map((p) => html`<li>${p}</li>`)}</ul>`)}</section>`)}
      <section class="card"><form class="form" data-ajax action="/kb/import">
        ${field('File', html`<input class="input" type="file" name="file" accept=".csv,.xlsx,.md,.markdown,.zip" style="padding:8px" required>`, 'Up to 5 MB.')}
        ${when(d.canApprove, () => html`<label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="publish"> <span>Publish straight away. I have already checked this file.</span></label>`)}
        <div class="row" style="justify-content:flex-end">${button('Load', { type: 'submit', kind: 'primary' })}</div></form></section>
      <section class="card"><h2>What the file should look like</h2>
        <div class="dl-grid small" style="margin-top:8px">
          <span class="muted">CSV or Excel</span><span>One row per entry. A column named <b>question</b> (or title) and a column named <b>answer</b> (or body). Optional columns: product, tags, source, video. A question column makes each row a "Question and answer".</span>
          <span class="muted">Markdown (.md)</span><span>One file is one article. The title is the first heading. A "source:" line at the top is kept at the foot of the article.</span>
          <span class="muted">Zip</span><span>Any number of the files above in one zip. Other files inside are ignored.</span>
          <span class="muted">Loaded twice?</span><span>An entry whose title is already in the knowledge base is skipped, so loading the same file again is safe.</span>
        </div></section>` });
}
