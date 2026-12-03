// Knowledge base: ask a question, read an article, write one, and approve what others wrote.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { icon, pill, empty, field, input, textarea, select, button, notice, who } from '../components.ts';
import { fmtDate } from '../../lib/time.ts';
import { DOC_TYPES, docExpired, docShareable, type Share, cautious, KINDS, KIND_LABEL, type Article, type Hit, type Answer, type Question, type KbSettings, type Proposed, type Kind, type Flag, type Load, type ImportResult } from '../../modules/kb/service.ts';

const KIND_ICON: Record<Kind, string> = { article: 'file', faq: 'ticket', file: 'file', video: 'bolt', doc: 'file' };
const kindPill = (k: Kind): Raw => pill(KIND_LABEL[k], k === 'faq' ? 'accent' : k === 'video' ? 'violet' : k === 'file' ? 'coral' : 'ink');
/** The matched words come back between two marker characters; everything else is escaped as usual. */
const marked = (s: string): Raw => html`${s.split('\u0001').map((part, i) => { if (!i) return html`${part}`; const [hit, ...rest] = part.split('\u0002'); return html`<mark>${hit}</mark>${rest.join('')}`; })}`;
/** How sure the source is. Anything other than plain published information is shown, so nobody quotes a design as a fact. */
const evidencePill = (e: string): Raw => (cautious(e) ? pill(e, 'warn') : html``);
const searchBox = (q: string, big = true): Raw => html`<form class="kb-ask" action="/kb" method="get" role="search">${icon('search', 20)}<input type="search" name="q" value="${q}" placeholder="Type your question, for example: reader is not connecting" aria-label="Ask the knowledge base" ${when(big && !q, 'autofocus')} required minlength="3" maxlength="300"><button class="btn btn-primary" type="submit">Ask</button></form>`;
const row = (a: Article, extra: Raw | string = ''): Raw => html`<a class="list-row" href="/kb/${a.id}"><span style="flex:1;min-width:0"><b style="display:block">${a.title}</b><span class="small muted">${kindPill(a.kind)} ${when(a.internal && a.kind !== 'doc', () => pill('Internal only', 'crit'))} ${evidencePill(a.evidence)} ${a.collection ? `${a.collection} · ` : ''}${a.product ? `${a.product} · ` : ''}${a.id}${extra ? html` · ${extra}` : ''}</span></span><span class="small muted">${fmtDate(a.updated_at)}</span></a>`;

export interface KbHome { waitingBy: { c: string; n: number }[]; waitingOf: string; flags: Flag[]; loads: Load[]; collections: string[]; collection: string; waitingCount: number; isOwner: boolean; q: string; qid: number; hits: Hit[]; ai: KbSettings; canWrite: boolean; canApprove: boolean; list: Article[]; kind: string; product: string; products: string[]; waiting: Article[]; drafts: Article[]; gaps: Question[]; due: Article[]; counts: { published: number; asked30: number; answered30: number } }
export function kbHomePage(v: View, d: KbHome): Raw {
  const link = (o: { kind?: string; product?: string; collection?: string }): string => { const p = new URLSearchParams(); const f = { kind: d.kind, product: d.product, collection: d.collection, ...o }; for (const [k, val] of Object.entries(f)) if (val) p.set(k, val); const q = p.toString(); return `/kb${q ? `?${q}` : ''}`; };
  const filter = (k: string, label: string): Raw => html`<a class="chip ${d.kind === k ? 'on' : ''}" href="${link({ kind: k })}">${label}</a>`;
  const newWaiting = d.waiting.filter((a) => a.status === 'pending').length;
  return page(v, { title: 'Knowledge base', navTab: 'kb', subtitle: `Ask in your own words, in English or Hindi. ${d.counts.published} approved ${d.counts.published === 1 ? 'article' : 'articles'}.`,
    actions: html`${button('Sales documents', { href: '/sales-docs', kind: 'ghost' })}${when(d.isOwner || !!v.user.is_admin, () => button('Settings', { modal: '/kb/settings', kind: 'ghost' }))}${when(d.canWrite, () => html`${button('Load many from a file', { href: '/kb/import' })}${button('Add to the knowledge base', { href: '/kb/new', kind: 'primary', icon: 'plus' })}`)}`,
    body: html`<section class="card">${searchBox(d.q)}</section>
      ${when(d.q, () => html`
        ${when(d.hits.length && d.ai.enabled, () => html`<section class="card kb-answer" data-load="/kb/answer/${d.qid}"><h2>Answer</h2><p class="small muted">Reading the articles and writing the answer…</p></section>`)}
        <section class="card"><div class="card-head"><h2>${d.hits.length ? 'From the knowledge base' : 'Nothing found'}</h2><span class="small muted">${d.hits.length || ''}</span></div>
          ${d.hits.length ? html`<div class="list">${d.hits.map((h) => html`<a class="list-row" href="/kb/${h.id}?q=${d.qid}"><span style="flex:1;min-width:0"><b style="display:block">${h.title}</b><span class="small" style="display:block;margin:2px 0">${marked(h.snippet)}</span><span class="small muted">${kindPill(h.kind)} ${when(h.doc_type, () => pill(h.doc_type, 'ink'))} ${evidencePill(h.evidence)} ${when(h.flags, () => pill('Reported as wrong, being checked', 'crit'))} ${h.collection ? `${h.collection} · ` : ''}${h.product}${when(h.video_url, ' · has a video')}${when(h.file_name, () => html` · ${h.file_name}`)}</span></span></a>`)}</div>`
            : html`<p class="small" style="margin:8px 0 0">The knowledge base has nothing on this yet. Your question has been noted, and the team that writes articles will see it. Try other words, or ask your team lead.</p>`}
        </section>`)}
      ${when(!d.q, () => html`
        ${when(d.canApprove && d.flags.length, () => html`<section class="card"><div class="card-head"><h2>Reported as wrong</h2><span class="small muted">${d.flags.length} · open, correct the article or confirm it is right</span></div><div class="list">${d.flags.slice(0, 30).map((f) => html`<a class="list-row" href="/kb/${f.article_id}"><span style="flex:1;min-width:0"><b style="display:block">${f.title}</b><span class="small" style="display:block">${f.note}</span><span class="small muted">${f.by_name || ''} · ${fmtDate(f.created_at)}${when(f.fix, ' · a correction is suggested')}</span></span></a>`)}</div></section>`)}
        ${when(d.canApprove && (d.waiting.length || d.waitingOf), () => html`<section class="card"><div class="card-head"><h2>Waiting to be checked</h2><span class="row" style="gap:10px;align-items:center"><span class="small muted">${d.waitingCount}${when(d.waitingCount > d.waiting.length, () => html`, first ${d.waiting.length} shown`)}</span>${when(newWaiting > 1, () => button('Approve all new', { post: '/kb/approve-all', size: 'sm', kind: 'good', confirm: 'Publish every new entry that is waiting, without opening each one? Do this only for a file you have already checked.' }))}</span></div>
          ${when(d.waitingBy.length > 1 || d.waitingOf, () => html`<div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0;align-items:center"><span class="small muted">Check one collection at a time:</span><a class="chip ${d.waitingOf ? '' : 'on'}" href="/kb">All</a>${d.waitingBy.map((w) => html`<a class="chip ${d.waitingOf === w.c ? 'on' : ''}" href="/kb?waiting=${encodeURIComponent(w.c)}">${w.c} ${w.n}</a>`)}${when(d.waitingOf && d.waiting.length, () => button(`Approve all in ${d.waitingOf}`, { post: '/kb/approve-all', body: { collection: d.waitingOf }, size: 'sm', confirm: `Publish every waiting entry in ${d.waitingOf} without opening each one?` }))}</div>`)}
          <div class="list">${d.waiting.map((a) => row(a, html`${a.status === 'published' ? 'change' : 'new'} from ${a.pending_name || a.author_name || ''}`))}</div></section>`)}
        ${when(d.canApprove && d.loads.length, () => html`<section class="card"><div class="card-head"><h2>Files loaded</h2><span class="small muted">Approve or delete a whole file's entries together</span></div><div class="list">${d.loads.map((l) => html`<div class="list-row" style="align-items:center;flex-wrap:wrap;gap:8px"><span style="flex:1;min-width:200px"><b style="display:block">${l.file_name}</b><span class="small muted">${l.by_name || ''} · ${fmtDate(l.created_at)} · ${l.waiting} waiting · ${l.live} published</span></span>
          <span class="row" style="gap:6px">${when(l.waiting, () => button(`Approve ${l.waiting} waiting`, { post: `/kb/loads/${l.id}/approve`, size: 'sm', confirm: `Publish all ${l.waiting} waiting entries from ${l.file_name} without opening each one?` }))}${button('Delete this load', { post: `/kb/loads/${l.id}/delete`, size: 'sm', kind: 'ghost', confirm: `Delete all ${l.left} entries that came from ${l.file_name}, published ones too? This cannot be undone. You can load the file again afterwards.` })}</span></div>`)}</div></section>`)}
        ${when(d.drafts.length, () => html`<section class="card"><div class="card-head"><h2>My drafts</h2><span class="small muted">Not sent yet</span></div><div class="list">${d.drafts.map((a) => row(a, a.sent_back ? html`<b class="c-crit">sent back</b>` : 'draft'))}</div></section>`)}
        ${when(d.canWrite && d.gaps.length, () => html`<section class="card"><div class="card-head"><h2>Questions with no good answer</h2><span class="small muted">What to write next · last 60 days</span></div><div class="list">${d.gaps.slice(0, 15).map((g) => html`<div class="list-row" style="align-items:center"><span style="flex:1;min-width:0"><b style="display:block">${g.question}</b><span class="small muted">${g.asker || ''} · ${fmtDate(g.created_at)} · ${g.found ? (g.helpful === 0 ? 'answer did not help' : 'no answer in the articles') : 'nothing found'}</span></span><span class="row" style="gap:6px">${button('Write it', { href: `/kb/new?question=${g.id}`, size: 'sm' })}${button('Done', { post: `/kb/q/${g.id}/handled`, size: 'sm', kind: 'ghost', title: 'Take this off the list' })}</span></div>`)}</div></section>`)}
        ${when(d.canApprove && d.due.length, () => html`<section class="card"><div class="card-head"><h2>Due for a fresh look</h2><span class="small muted">Open, check it is still right, and confirm</span></div><div class="list">${d.due.slice(0, 10).map((a) => row(a, `review was due ${fmtDate(a.review_on)}`))}</div></section>`)}
        <section class="card"><div class="card-head"><h2>Browse</h2><span class="small muted">${d.list.length}</span></div>
          <div class="row" style="gap:6px;flex-wrap:wrap;margin:8px 0">${filter('', 'All')}${KINDS.map((k) => filter(k, k === 'faq' ? 'Questions' : `${KIND_LABEL[k]}s`))}</div>
          ${when(d.collections.length, () => html`<div class="row" style="gap:6px;flex-wrap:wrap;margin:0 0 8px"><span class="small muted">Collection:</span>${d.collections.map((c) => html`<a class="chip ${d.collection === c ? 'on' : ''}" href="${link({ collection: d.collection === c ? '' : c, product: '' })}">${c}</a>`)}</div>`)}
          ${when(d.products.length && d.products.length <= 40, () => html`<div class="row" style="gap:6px;flex-wrap:wrap;margin:0 0 8px"><span class="small muted">Topic:</span>${d.products.map((p) => html`<a class="chip ${d.product === p ? 'on' : ''}" href="${link({ product: d.product === p ? '' : p })}">${p}</a>`)}</div>`)}
          ${d.list.length ? html`<div class="list">${d.list.slice(0, 100).map((a) => row(a))}</div>${when(d.list.length > 100, () => html`<p class="small muted">Showing 100 of ${d.list.length}. Choose a collection or topic, or ask a question.</p>`)}` : empty(d.canWrite ? 'Nothing here yet. Add the first article, file or video.' : 'Nothing here yet.', '📚')}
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

export function kbArticlePage(v: View, d: { a: Article; canWrite: boolean; canApprove: boolean; mine: boolean; proposed: Proposed | null; flags: Flag[]; canManageDocs?: boolean; shares?: Share[]; shareCount?: number }): Raw {
  const a = d.a; const live = a.status === 'published';
  const state = a.status === 'draft' ? pill('Draft', 'warn') : a.status === 'pending' ? pill('Waiting for approval', 'accent') : a.status === 'archived' ? pill('Removed', 'crit') : html``;
  return page(v, { title: a.title, navTab: 'kb', subtitle: html`${kindPill(a.kind)} ${state} ${when(a.internal && a.kind !== 'doc', () => pill('Internal only', 'crit'))} ${evidencePill(a.evidence)} ${a.collection ? `${a.collection} · ` : ''}${a.product} ${when(a.tags, () => html`<span class="muted">· ${a.tags}</span>`)}`,
    actions: html`${button(a.kind === 'doc' ? 'All sales documents' : 'Back to search', { href: a.kind === 'doc' ? '/sales-docs' : '/kb', kind: 'ghost' })}${when(live, () => button(a.kind === 'doc' ? 'Report a problem' : 'This answer is wrong', { modal: `/kb/${a.id}/flag` }))}${when(a.kind === 'doc' && d.canManageDocs, () => button('Edit or replace the file', { href: `/sales-docs/${a.id}/edit` }))}${when(a.kind !== 'doc' && ((d.canWrite && live) || (d.mine && a.status === 'draft') || (d.canApprove && a.status !== 'archived')), () => button(live && !d.canApprove ? 'Suggest a change' : 'Edit', { href: `/kb/${a.id}/edit` }))}
      ${when(a.status === 'draft' && (d.mine || d.canApprove), () => button(d.canApprove ? 'Publish' : 'Send for approval', { post: `/kb/${a.id}/submit`, kind: 'primary', confirm: d.canApprove ? 'Publish this for everyone?' : 'Send this to the Support lead for checking?' }))}`,
    body: html`
      ${when(a.sent_back && (d.mine || d.canApprove), () => notice('warn', html`<b>Sent back:</b> ${a.sent_back}`))}
      ${when(a.internal && a.kind !== 'doc', () => notice('warn', html`<b>Internal only.</b> Open to Sales, Pre-sales, Support leads and management. Do not pass this, or figures from it, to a customer.`))}
      ${when(d.flags.length && !d.canApprove, () => notice('warn', html`<b>${d.flags.length === 1 ? 'A colleague has' : `${d.flags.length} colleagues have`} reported this answer as wrong.</b> It is being checked. Confirm with your team lead before you use it with a customer.`))}
      ${when(d.flags.length && d.canApprove, () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><b>Reported as wrong (${d.flags.length})</b><span class="row" style="gap:6px">${button('The answer is right', { post: `/kb/${a.id}/flags/dismiss`, prompt: 'A line for the people who reported it (optional)', promptKey: 'note', size: 'sm' })}${button('Correct the article', { href: a.kind === 'doc' ? `/sales-docs/${a.id}/edit` : `/kb/${a.id}/edit`, kind: 'primary', size: 'sm' })}</span></div>
        <div class="list" style="margin-top:8px">${d.flags.map((f) => html`<div class="list-row" style="display:block"><span class="small muted">${f.by_name || ''} · ${fmtDate(f.created_at)}</span><div>${f.note}</div>${when(f.fix, () => html`<div class="small muted" style="margin-top:6px">Suggested correct answer:</div><div class="kb-text">${f.fix}</div>`)}</div>`)}</div>
        <p class="small muted" style="margin:8px 0 0">Saving a correction closes these reports and tells the people who raised them.</p></section>`)}
      ${when(d.canApprove && a.status === 'pending', () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><span><b>New article from ${a.pending_name || a.author_name || 'a colleague'}.</b> <span class="small muted">Read it below. Nobody else can see or search it until you approve.</span></span><span class="row" style="gap:6px">${button('Send back', { post: `/kb/${a.id}/decide`, body: { approve: '0' }, prompt: 'What should be changed?', promptKey: 'note' })}${button('Approve and publish', { post: `/kb/${a.id}/decide`, body: { approve: '1' }, kind: 'good' })}</span></div></section>`)}
      ${when(d.canApprove && live && d.proposed, () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><span><b>${a.pending_name || 'A colleague'} proposed a change.</b> <span class="small muted">The published text stays as it is until you approve.</span></span><span class="row" style="gap:6px">${button('Send back', { post: `/kb/${a.id}/decide`, body: { approve: '0' }, prompt: 'Why is the change not accepted?', promptKey: 'note' })}${button('Approve the change', { post: `/kb/${a.id}/decide`, body: { approve: '1' }, kind: 'good' })}</span></div>
        <h3 style="margin-top:12px">Proposed text</h3><p style="margin:4px 0"><b>${d.proposed!.title}</b></p><div class="kb-text">${d.proposed!.body}</div></section>`)}
      ${when(!d.canApprove && live && a.pending && a.pending_by === v.user.id, () => notice('accent', 'Your change is waiting to be checked. The text below is the published one.'))}
      ${when(a.kind === 'doc', () => docCard(a, !!d.canManageDocs, d.shares || [], d.shareCount || 0))}
      ${when(a.kind !== 'doc' || !!a.body, () => html`<section class="card">
        ${when(a.video_url, () => videoBlock(a.video_url))}
        ${when(a.body, () => html`<div class="kb-text" ${when(a.video_url, () => html`style="margin-top:12px"`)}>${a.body}</div>`)}
        ${when(a.file_path && a.kind !== 'doc', () => html`<p style="margin:12px 0 0"><a class="btn" href="/kb/${a.id}/file" target="_blank" rel="noopener">${icon('file', 16)} Open ${a.file_name}</a>${when(!a.file_text && a.file_mime === 'application/pdf', () => html` <span class="small muted">The words inside this file are not searchable; only the summary is.</span>`)}</p>`)}
      </section>`)}
      ${when(live, () => html`<section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><div class="row" style="gap:6px;align-items:center"><span class="small">Did this help?</span>${button('Yes', { post: `/kb/${a.id}/vote`, body: { helpful: '1' }, size: 'sm' })}${button('No', { post: `/kb/${a.id}/vote`, body: { helpful: '0' }, size: 'sm', kind: 'ghost' })}</div>
        <span class="small muted">${a.views} ${a.views === 1 ? 'view' : 'views'} · ${a.helpful} found it helpful${when(a.not_helpful, () => html` · ${a.not_helpful} did not`)}</span></div></section>`)}
      <section class="card"><div class="dl-grid small">
        <span class="muted">Written by</span><span>${who(a.author_name, a.author_id || '')}</span>
        ${when(a.approved_by, () => html`<span class="muted">Approved by</span><span>${who(a.approver_name, a.approved_by || '')} <span class="muted">on ${fmtDate(a.approved_at)}</span></span>`)}
        ${when(live && a.review_on && a.kind !== 'doc', () => html`<span class="muted">Check again by</span><span>${fmtDate(a.review_on)}</span>`)}
        ${when(d.canApprove && (a.source || a.ext_id), () => html`<span class="muted">Source</span><span>${a.source || ''}${when(a.ext_id, () => html` <span class="muted">· reference ${a.ext_id}</span>`)}</span>`)}
        ${when(a.ticket_id, () => html`<span class="muted">From ticket</span><span><a href="/desk/${a.ticket_id}">${a.ticket_id}</a></span>`)}
      </div>
      ${when(d.canApprove, () => html`<div class="row" style="gap:6px;margin-top:12px">${when(live, () => html`${when(a.kind !== 'doc', () => button('Still correct: check again in 6 months', { post: `/kb/${a.id}/reviewed`, size: 'sm' }))}${button('Remove from the knowledge base', { post: `/kb/${a.id}/archive`, size: 'sm', kind: 'ghost', confirm: 'Remove this article? It stops showing in search at once. You can bring it back later.' })}`)}${when(a.kind !== 'doc' && a.status !== 'archived', () => button(a.internal ? 'Open to everyone' : 'Make internal only', { post: `/kb/${a.id}/internal`, body: { internal: a.internal ? '0' : '1' }, size: 'sm', kind: 'ghost', confirm: a.internal ? 'Let everyone in the company find and read this?' : 'Limit this to Sales, Pre-sales, Support leads and management?' }))}${when(a.status === 'archived', () => button('Bring back and publish', { post: `/kb/${a.id}/archive`, body: { back: '1' }, size: 'sm' }))}</div>`)}</section>` });
}

export function kbFormPage(v: View, d: { a: Article | null; canApprove: boolean; seed: { title: string; body: string; ticketId: string; kind: string } }): Raw {
  const a = d.a; const kind = a?.kind || d.seed.kind || 'article'; const proposing = !!a && a.status === 'published' && !d.canApprove;
  return page(v, { title: a ? (proposing ? 'Suggest a change' : 'Edit') : 'Add to the knowledge base', navTab: 'kb', subtitle: a ? a.title : 'It is saved as a draft first. Nobody else sees it until the Support lead, the COO or the CEO checks and approves it.',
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

export function kbSettingsModal(v: View, s: KbSettings, owner = false): Raw {
  return modal({ title: 'Knowledge base settings', body: html`<form class="form" data-ajax action="/kb/settings">
    <p class="small muted" style="margin:0">Search always works and stays on this server. The written answer sends the question and the matching passages of your articles to Google's Gemini. Keep customer details out of articles.</p>
    <label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="on" ${when(s.on, 'checked')}> <span>Write an answer in words (AI)</span></label>
    ${field('Gemini API key', input('apiKey', { type: 'password', placeholder: s.hasKey ? `Saved (${s.keyHint || 'set on the server'}). Leave empty to keep it` : 'Paste the key from Google AI Studio', autocomplete: 'off' }), s.hasKey ? 'The same key is used for reading CVs in Hiring.' : 'No key is saved yet, so written answers stay off. The same key is used for reading CVs in Hiring.')}
    <div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form>
    ${when(owner, () => html`<hr style="border:0;border-top:1px solid var(--line2);margin:16px 0"><form class="form" data-ajax action="/kb/delete-all"><p class="small" style="margin:0"><b>Empty the knowledge base.</b> <span class="muted">Deletes every article, file and report, published or not. It cannot be undone. To remove one file's entries only, use Delete this load on the Knowledge base page.</span></p>
      ${field('Type DELETE to confirm', input('typed', { placeholder: 'DELETE', autocomplete: 'off', required: true }))}<div class="row" style="justify-content:flex-end">${button('Delete everything', { type: 'submit', cls: 'btn-danger' })}</div></form>`)}` });
}

/** Up to three matching articles for a ticket, shown on the ticket page. */
export function kbSuggestCard(subject: string, hits: Hit[]): Raw {
  return html`<section class="card"><div class="card-head"><h2>From the knowledge base</h2><a class="small" href="/kb?q=${encodeURIComponent(subject.slice(0, 200))}">Ask about this ticket</a></div>
    ${hits.length ? html`<div class="list">${hits.map((h) => html`<a class="list-row" href="/kb/${h.id}" target="_blank" rel="noopener"><span style="flex:1;min-width:0"><b style="display:block">${h.title}</b><span class="small muted">${marked(h.snippet)}</span></span></a>`)}</div>` : html`<p class="small muted" style="margin:6px 0 0">No article matches this ticket yet.</p>`}</section>`;
}

export function kbImportPage(v: View, d: { canApprove: boolean; result: ImportResult | null }): Raw {
  const r = d.result;
  return page(v, { title: 'Load many from a file', navTab: 'kb', subtitle: 'For FAQs and articles you already have in a sheet or as Markdown files.', actions: button('Back to the knowledge base', { href: '/kb', kind: 'ghost' }),
    body: html`
      ${when(r, () => html`<section class="card"><h2>${r!.added} new ${r!.added === 1 ? 'entry' : 'entries'} loaded${r!.published ? ' and published' : ''}${when(r!.updated, () => html`, ${r!.updated} updated`)}</h2>
        <p class="small" style="margin:6px 0 0">${r!.added || r!.updated ? (r!.published ? 'Everyone can find them now.' : d.canApprove ? html`They are under <a href="/kb">Waiting to be checked</a>. Nobody else can find them until they are approved.` : 'They are waiting for the Support lead to check.') : 'Nothing new was added.'}</p>
        ${when(Object.keys(r!.byCollection).length > 1 || (Object.keys(r!.byCollection)[0] || 'No collection') !== 'No collection', () => html`<p class="small" style="margin:8px 0 0">${Object.entries(r!.byCollection).map(([c, n], i) => html`${i ? ' · ' : ''}<b>${c}</b> ${n}`)}</p>`)}
        ${when(r!.skipped, () => html`<p class="small" style="margin:8px 0 0"><b>${r!.skipped} already in the knowledge base with the same text, left as they are.</b> ${when(r!.skipped <= 12, () => r!.skippedTitles.join(' · '))}</p>`)}
        ${when(r!.problems.length, () => html`<p class="small" style="margin:8px 0 2px"><b>Left out:</b></p><ul class="small" style="margin:0;padding-left:18px">${r!.problems.map((p) => html`<li>${p}</li>`)}</ul>`)}</section>`)}
      <section class="card"><form class="form" data-ajax action="/kb/import">
        ${field('File', html`<input class="input" type="file" name="file" accept=".csv,.xlsx,.md,.markdown,.zip" style="padding:8px" required>`, 'Up to 5 MB.')}
        ${when(d.canApprove, () => html`<label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="publish"> <span>Publish straight away. I have already checked this file.</span></label>`)}
        <div class="row" style="justify-content:flex-end">${button('Load', { type: 'submit', kind: 'primary' })}</div></form></section>
      <section class="card"><h2>What the file should look like</h2>
        <div class="dl-grid small" style="margin-top:8px">
          <span class="muted">CSV or Excel</span><span>One row per entry. A column named <b>question</b> (or title) and a column named <b>answer</b> (or body). Optional columns: product, tags, source, video. A question column makes each row a "Question and answer".</span>
          <span class="muted">Markdown (.md)</span><span>One file is one article. The title is the first heading. A "source:" line at the top is kept at the foot of the article.</span>
          <span class="muted">Zip</span><span>Any number of the files above in one zip. Where a folder has both a sheet and Markdown copies, the sheet is used. Folders named "do-not-index", "admin" or "product-review" are held back.</span>
          <span class="muted">Extra columns</span><span><b>id</b> keeps the entry's own reference, so loading a corrected file later updates the same entry. <b>collection</b>, <b>category</b>, <b>keywords</b>, <b>source_id</b> and <b>evidence</b> are kept too.</span>
          <span class="muted">Loaded twice?</span><span>An entry already here with the same text is skipped, so loading the same file again is safe.</span>
          <span class="muted">Loaded by mistake?</span><span>On the Knowledge base page, under Files loaded, press Delete this load.</span>
        </div></section>` });
}

export function kbFlagModal(a: Article): Raw {
  return modal({ title: 'This answer is wrong', body: html`<form class="form" data-ajax action="/kb/${a.id}/flag"><p class="small muted" style="margin:0">${a.title}</p>
    ${field('What is wrong?', textarea('note', { rows: 3, required: true, placeholder: 'For example: step 3 is now under Settings, not Devices.' }))}
    ${field('The correct answer, if you know it', textarea('fix', { rows: 6, placeholder: 'Optional. The Support lead will check it and update the article.' }))}
    <div class="row" style="justify-content:flex-end">${button('Report', { type: 'submit', kind: 'primary' })}</div></form>` });
}

// ---------- sales documents ----------
const docState = (a: Article): Raw => html`${a.internal ? pill('Internal only', 'crit') : a.public_url ? pill('Can go to customers', 'good') : pill('No website link yet', 'warn')}${when(docExpired(a), () => pill('Out of date', 'crit'))}`;
/** The top of a sales document's page: what it is, the file, and how to send it. */
function docCard(a: Article, manage: boolean, shares: Share[], count: number): Raw {
  const can = docShareable(a); const msg = `${a.title}: ${a.public_url}`;
  return html`<section class="card"><div class="dl-grid small">
      <span class="muted">Kind</span><span>${a.doc_type} ${docState(a)}</span>
      <span class="muted">Version</span><span>${a.version || 'not set'} <span class="muted">· updated ${fmtDate(a.updated_at)}</span></span>
      ${when(a.review_on, () => html`<span class="muted">Valid until</span><span>${fmtDate(a.review_on)}</span>`)}
    </div>
    ${when(a.file_path, () => html`<p style="margin:12px 0 0"><a class="btn btn-primary" href="/kb/${a.id}/file" target="_blank" rel="noopener">${icon('file', 16)} Open ${a.file_name}</a> <span class="small muted">For your own reading${a.internal ? '. Do not forward this file.' : '. For a customer, send the website link below.'}</span></p>`)}
    ${when(a.internal, () => notice('warn', html`<b>Internal only.</b> Do not send this document, or figures from it, to a customer. Ask for an approved quotation instead.`))}
    ${when(docExpired(a), () => notice('warn', 'This document is past its valid-until date. Ask the COO for the current one before you use it.'))}
    ${when(!a.internal && !a.public_url, () => html`<p class="small muted" style="margin:12px 0 0">This document is not on the website yet, so there is no link to send to customers.${when(manage, ' Add its website link with Edit.')}</p>`)}
    ${when(can, () => html`<h3 style="margin:16px 0 6px">Send to a customer</h3>
      <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center"><input class="input" readonly value="${a.public_url}" style="flex:1;min-width:220px" aria-label="Website link">
        <button class="btn" type="button" data-copy="${a.public_url}">Copy link</button><a class="btn" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="mailto:?subject=${encodeURIComponent(a.title)}&body=${encodeURIComponent(msg)}">Email</a></div>
      <form class="row" data-ajax action="/sales-docs/${a.id}/shared" style="gap:8px;margin-top:10px;flex-wrap:wrap"><input class="input" name="to" placeholder="Sent to: customer or company name" required style="flex:1;min-width:220px">${button('Note it', { type: 'submit', size: 'sm' })}</form>
      <p class="small muted" style="margin:6px 0 0">${count ? `Noted as sent ${count} ${count === 1 ? 'time' : 'times'}.` : 'Note who you sent it to, so the team knows what each customer has.'}</p>
      ${when(shares.length, () => html`<div class="list" style="margin-top:6px">${shares.map((s) => html`<div class="list-row"><span style="flex:1">${s.sent_to}</span><span class="small muted">${s.by_name || ''} · ${fmtDate(s.created_at)}</span></div>`)}</div>`)}`)}
  </section>`;
}
export function salesDocsPage(v: View, d: { docs: Article[]; canManage: boolean; type: string; types: string[] }): Raw {
  const groups = new Map<string, Article[]>(); for (const a of d.docs) groups.set(a.doc_type, [...(groups.get(a.doc_type) || []), a]);
  return page(v, { title: 'Sales documents', navTab: 'sales-docs', subtitle: 'Tech sheets, the company profile, presentations and more. The current version only.',
    actions: html`${button('Ask the knowledge base', { href: '/kb', kind: 'ghost' })}${when(d.canManage, () => button('Add a document', { href: '/sales-docs/new', kind: 'primary', icon: 'plus' }))}`,
    body: html`<section class="card"><form class="kb-ask" action="/kb" method="get" role="search">${icon('search', 20)}<input type="search" name="q" placeholder="Ask for a document, for example: tech sheet for the handheld reader" aria-label="Find a document" required minlength="3"><button class="btn btn-primary" type="submit">Find</button></form>
        ${when(d.types.length > 1, () => html`<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:12px"><a class="chip ${d.type ? '' : 'on'}" href="/sales-docs">All</a>${d.types.map((t) => html`<a class="chip ${d.type === t ? 'on' : ''}" href="/sales-docs?type=${encodeURIComponent(t)}">${t}</a>`)}</div>`)}</section>
      ${d.docs.length ? [...groups].map(([type, list]) => html`<section class="card"><div class="card-head"><h2>${type}</h2><span class="small muted">${list.length}</span></div><div class="list">${list.map((a) => html`<div class="list-row" style="align-items:center;flex-wrap:wrap;gap:8px"><a href="/kb/${a.id}" style="flex:1;min-width:220px;text-decoration:none;color:inherit"><b style="display:block;color:var(--accent)">${a.title}</b><span class="small muted">${docState(a)} ${a.product ? `${a.product} · ` : ''}version ${a.version || 'not set'}${when(a.review_on, () => html` · valid until ${fmtDate(a.review_on)}`)}</span></a>
          <span class="row" style="gap:6px">${when(a.file_path, () => html`<a class="btn btn-sm" href="/kb/${a.id}/file" target="_blank" rel="noopener">Open</a>`)}${when(docShareable(a), () => html`<button class="btn btn-sm" type="button" data-copy="${a.public_url}">Copy link for customer</button>`)}</span></div>`)}</div></section>`)
        : html`<section class="card">${empty(d.canManage ? 'No documents yet. Add the company profile and the tech sheets first.' : 'No documents yet. The COO adds them here.', '📄')}</section>`}
      <p class="small muted">A customer always gets the link to the document on our website, never a file from LoyalFlow. Internal documents, such as price lists, have no link, must not be forwarded, and are shown only to Sales, Pre-sales, Support leads and management.</p>` });
}
export function salesDocFormPage(v: View, a: Article | null): Raw {
  return page(v, { title: a ? 'Edit the document' : 'Add a sales document', navTab: 'sales-docs', subtitle: a ? a.title : 'It is available to the team as soon as you save.', actions: button('Cancel', { href: a ? `/kb/${a.id}` : '/sales-docs', kind: 'ghost' }),
    body: html`<section class="card"><form class="form" data-ajax action="/sales-docs/save">${when(a, () => html`<input type="hidden" name="id" value="${a!.id}">`)}
      ${field('Name', input('title', { value: a?.title || '', required: true, placeholder: 'What people will ask for, for example: Handheld reader tech sheet' }))}
      <div class="grid grid-2">${field('Kind', select('docType', [{ value: '', label: 'Choose' }, ...DOC_TYPES.map((t) => ({ value: t, label: t, selected: a?.doc_type === t }))]))}${field('Product', input('product', { value: a?.product || '', placeholder: 'For example: Handheld reader, Sparkle ERP, Company' }))}</div>
      ${field(a?.file_path ? `File (now: ${a.file_name}). Choose another to replace it` : 'File', html`<input class="input" type="file" name="file" accept=".pdf,.pptx,.ppt,.docx,.doc,.xlsx,.png,.jpg,.jpeg" style="padding:8px">`, 'PDF, PowerPoint, Word, Excel or a picture, up to 25 MB. A new file replaces the old one, so only the current version can be opened. For a video, leave this empty and paste its link below.')}
      ${field('Link on our website', input('publicUrl', { value: a?.public_url || '', placeholder: 'https://www.sparklerfid.com/…' }), 'This is the link customers get. Leave empty until the document is on the website. For a video, paste the page or YouTube link.')}
      <label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="internal" ${when(a?.internal, 'checked')}> <span>Internal only. Seen only by Sales, Pre-sales, Support leads and management, and never sent to customers. <span class="muted">A price list is always internal.</span></span></label>
      <div class="grid grid-2">${field('Version', input('version', { value: a?.version || '', placeholder: 'For example: v3 or Dec 2026' }), 'Left empty, it is the month you save it.')}${field('Valid until', input('validUntil', { type: 'date', value: a?.review_on || '' }), 'Optional. After this date it shows as out of date and cannot be sent.')}</div>
      ${field('What it covers', textarea('body', { value: a?.body || '', rows: 4, placeholder: 'Two or three lines, so it is found when people ask in other words.' }))}
      ${field('Other words people may search', input('tags', { value: a?.tags || '', placeholder: 'For example: datasheet, specification, brochure' }), 'Optional.')}
      <div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form></section>` });
}
