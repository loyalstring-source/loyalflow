// Pre-sales pages: the lead list, the call screen, import, sharing leads out, and collateral.
import { callButton, callsCard } from './calls.ts';
import { canCall, callsOfLead } from '../../modules/telephony/service.ts';
import { html, when, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { pill, field, input, textarea, select, button, chips, timeline, notice, empty, avatar, icon } from '../components.ts';
import { fmtDate, fmtDateTime, localDateString } from '../../lib/time.ts';
import { STAGES, STAGE_LABEL, OUTCOMES, OUTCOME_LABEL, COLUMNS, VISIT_OUTCOMES, VISIT_LABEL, type Lead, type LeadEvent, type Collateral, type CallerRow, type Batch, type Group } from '../../modules/presales/service.ts';

const TONE: Record<string, 'ink' | 'accent' | 'good' | 'warn' | 'crit' | 'violet' | 'coral'> = { new: 'accent', trying: 'warn', interested: 'good', collateral: 'violet', demo: 'coral', demo_done: 'coral', handed: 'good', closed: 'ink' };
const stagePill = (l: { stage: string }): Raw => pill(STAGE_LABEL[l.stage as keyof typeof STAGE_LABEL] || l.stage, TONE[l.stage] || 'ink');
const phone = (p: string): string => (p.length === 10 ? `${p.slice(0, 5)} ${p.slice(5)}` : p);
const sub = (v: View): Raw => html`<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px"><a class="chip ${v.path === '/presales' ? 'on' : ''}" href="/presales">Leads</a><a class="chip ${v.path.startsWith('/presales/import') ? 'on' : ''}" href="/presales/import">Import from Excel</a><a class="chip ${v.path.startsWith('/presales/share') ? 'on' : ''}" href="/presales/share">Share out</a><a class="chip ${v.path.startsWith('/presales/collateral') ? 'on' : ''}" href="/presales/collateral">Collateral</a><a class="chip" href="/presales/map">Map by state</a><a class="chip" href="/near">Near me</a></div>`;
function followCell(l: Lead, today: string): Raw {
  if (!l.next_follow_up) return html`<span class="muted">—</span>`;
  const late = l.next_follow_up < today, now = l.next_follow_up === today;
  return html`<span style="white-space:nowrap;font-weight:${late || now ? 600 : 400};color:${late ? 'var(--crit)' : now ? 'var(--warn-ink)' : 'inherit'}">${now ? 'Today' : fmtDate(l.next_follow_up)}${late ? ' · late' : ''}</span>`;
}

export interface LeadsData { leads: Lead[]; total: number; page: number; counts: Record<string, number>; due: number; stage: string; who: string; q: string; run: boolean; callers: { id: string; full_name: string; team: string }[]; board: CallerRow[]; unassigned: number; next: string | null }
export function leadsPage(v: View, d: LeadsData): Raw {
  const today = localDateString(new Date()); const qs = (o: Record<string, string>): string => { const p = new URLSearchParams({ stage: d.stage, who: d.who, ...(d.q ? { q: d.q } : {}), ...o }); if (!d.run) p.delete('who'); return `/presales?${p.toString()}`; };
  const tabs: [string, string, number | null][] = [['due', 'To do today', d.due], ...STAGES.map((s): [string, string, number | null] => [s, STAGE_LABEL[s], d.counts[s] || 0])];
  const pages = Math.ceil(d.total / 100);
  return page(v, {
    title: 'Pre-sales leads', navTab: 'presales', wide: true,
    subtitle: 'Call the list one by one, send the company material on WhatsApp, follow up, give the demo, then pass the lead to field sales.',
    actions: html`${when(!d.run, () => html`${button('Map by state', { href: '/presales/map' })}${button('Near me', { href: '/near', icon: 'pin' })}`)}${button('Quick visit', { href: '/presales/visit', icon: 'pin' })}${button('Add a lead', { modal: '/presales/new', icon: 'plus' })}${when(d.next, () => button('Start calling', { href: `/presales/lead/${d.next}`, kind: 'primary', icon: 'phone' }))}`,
    body: html`${when(STAGES.some((x) => d.counts[x]), () => { const FC = ['#1F6FD0', '#3F7FCC', '#6B4FBB', '#8E44AD', '#C2387F', '#D9730D', '#2E6B4A', '#6B7280']; const top = Math.max(1, ...STAGES.map((x) => d.counts[x] || 0));
        return html`<nav class="fn" aria-label="Leads at each stage">${STAGES.map((x, k) => html`<a href="${qs({ stage: x })}" class="${d.stage === x ? 'on' : ''}" style="--fc:${FC[k % FC.length]};--w:${(0.6 + ((d.counts[x] || 0) / top) * 1.4).toFixed(2)}" title="${STAGE_LABEL[x]}: ${d.counts[x] || 0}"><b class="num">${(d.counts[x] || 0).toLocaleString('en-IN')}</b><span>${STAGE_LABEL[x]}</span></a>`)}</nav>`; })}${when(d.run, () => sub(v))}
      ${when(d.run && d.unassigned > 0, () => notice('warn', html`<b>${d.unassigned}</b> lead${d.unassigned === 1 ? ' is' : 's are'} not given to anyone yet. <a href="/presales/share">Share them out</a>`))}
      ${when(d.run && d.board.length, () => html`<section class="card"><div class="card-head"><h2>The team today</h2><span class="small muted">Calls, collateral, demos and leads passed on are for this month</span></div>
        <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>Caller</th><th class="num">Open leads</th><th class="num">Never called</th><th class="num">Follow-ups due</th><th class="num">Calls today</th><th class="num">Visits today</th><th class="num">Calls this month</th><th class="num">Visits this month</th><th class="num">Collateral sent</th><th class="num">Demos given</th><th class="num">Passed to sales</th></tr></thead>
        <tbody>${d.board.map((r) => html`<tr><td><a href="/presales?who=${r.id}&stage=due" class="row" style="gap:8px;color:inherit">${avatar(r.name, r.id)}<b>${r.name}</b></a></td><td class="num">${r.open}</td><td class="num">${r.toCall}</td><td class="num" style="${r.due ? 'color:var(--crit);font-weight:600' : ''}">${r.due}</td><td class="num"><b>${r.callsToday}</b></td><td class="num"><b>${r.visitsToday}</b></td><td class="num">${r.callsMonth}</td><td class="num">${r.visitsMonth}</td><td class="num">${r.collateral}</td><td class="num">${r.demos}</td><td class="num">${r.handed}</td></tr>`)}</tbody></table></div></section>`)}
      <section class="card">
        <form method="get" action="/presales" class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px"><input type="hidden" name="stage" value="${d.stage}">
          ${when(d.run, () => html`<select class="input" name="who" style="max-width:220px" onchange="this.form.submit()" aria-label="Whose leads"><option value="me" ${when(d.who === 'me', 'selected')}>My leads</option><option value="all" ${when(d.who === 'all', 'selected')}>Everyone’s leads</option><option value="none" ${when(d.who === 'none', 'selected')}>Not given to anyone</option>${d.callers.filter((c) => c.id !== v.user.id).map((c) => html`<option value="${c.id}" ${when(d.who === c.id, 'selected')}>${c.full_name}</option>`)}</select>`)}
          <input class="input" type="search" name="q" value="${d.q}" placeholder="Search name, phone or city" style="max-width:260px" aria-label="Search">${button('Search', { type: 'submit' })}</form>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">${tabs.map(([k, label, n]) => html`<a class="chip ${d.stage === k ? 'on' : ''}" href="${qs({ stage: k })}">${label}${n === null ? '' : html` <b style="margin-left:4px">${n}</b>`}</a>`)}</div>
        ${d.leads.length ? html`<form data-post="/presales/move">
          <div class="table-wrap"><table class="lead-table"><thead><tr>${when(d.run, () => html`<th style="width:28px"><input type="checkbox" aria-label="Tick all" onclick="this.closest('table').querySelectorAll('input[name=ids]').forEach(function (c) { c.checked = event.target.checked; })"></th>`)}<th>Lead</th><th>Phone</th><th>City</th><th>Language</th><th>Stage</th><th>Last contact</th><th>Follow-up</th>${when(d.who !== 'me', () => html`<th>With</th>`)}</tr></thead>
          <tbody>${d.leads.map((l) => html`<tr>${when(d.run, () => html`<td><input type="checkbox" name="ids" value="${l.id}" aria-label="Tick ${l.name}"></td>`)}
            <td><a href="/presales/lead/${l.id}"><b>${l.name}</b></a>${when(l.contact_name && l.contact_name !== l.name, () => html`<br><span class="xs muted">${l.contact_name}</span>`)}</td>
            <td style="white-space:nowrap">${l.phone ? html`<a href="tel:+91${l.phone}">${phone(l.phone)}</a>` : html`<span class="muted">No number</span>`}</td><td>${l.city || '—'}${when(l.area, () => html`<br><span class="xs muted">${l.area}</span>`)}</td><td>${l.language || '—'}</td><td>${stagePill(l)}</td>
            <td>${l.last_call_at || l.last_visit_at ? html`${OUTCOME_LABEL[l.last_outcome] || VISIT_LABEL[l.last_outcome] || ''}<br><span class="xs muted">${[l.last_call_at ? `${fmtDate(l.last_call_at)} · ${l.calls} call${l.calls === 1 ? '' : 's'}` : '', l.visits ? `${l.visits} visit${l.visits === 1 ? '' : 's'}` : '', l.last_remark ? l.last_remark.slice(0, 60) : ''].filter(Boolean).join(' · ')}</span>` : html`<span class="muted">Never called</span>`}</td>
            <td>${followCell(l, today)}</td>${when(d.who !== 'me', () => html`<td>${l.owner_name || html`<span class="muted">Nobody</span>`}</td>`)}</tr>`)}</tbody></table></div>
          ${when(d.run, () => html`<div class="row" style="gap:8px;margin-top:12px;flex-wrap:wrap"><span class="small muted">Give the ticked leads to</span><span style="width:280px;max-width:100%">${select('toId', d.callers.map((c) => ({ value: c.id, label: `${c.full_name} · ${c.team}` })), { blank: 'Choose a person' })}</span>${button('Move', { type: 'submit' })}</div>`)}</form>
          ${when(pages > 1, () => html`<div class="row" style="gap:6px;margin-top:12px;align-items:center"><span class="small muted">${d.total} leads · page ${d.page} of ${pages}</span>${when(d.page > 1, () => html`<a class="btn btn-sm" href="${qs({ page: String(d.page - 1) })}">Previous</a>`)}${when(d.page < pages, () => html`<a class="btn btn-sm" href="${qs({ page: String(d.page + 1) })}">Next</a>`)}</div>`)}`
          : empty(d.stage === 'due' ? (d.who === 'me' ? 'Nothing left to do today. Every lead is called and no follow-up is due.' : 'Nothing is due today here.') : 'No leads here.', d.stage === 'due' ? '✅' : '📋')}
      </section>`
  });
}

const EVENT: Record<string, (e: LeadEvent) => [string, 'good' | 'warn' | 'crit' | 'accent' | undefined]> = {
  call: (e) => [`Call: ${OUTCOME_LABEL[e.outcome] || e.outcome}`, e.outcome === 'interested' ? 'good' : e.outcome === 'not_interested' || e.outcome === 'wrong_number' ? 'crit' : 'warn'],
  visit: (e) => [`Visit in person: ${VISIT_LABEL[e.outcome] || e.outcome}`, e.outcome === 'interested' || e.outcome === 'wants_demo' ? 'good' : e.outcome === 'not_interested' ? 'crit' : 'warn'],
  whatsapp: () => ['Collateral sent on WhatsApp', 'accent'], follow_up: () => ['Follow-up noted', undefined], assign: () => ['Lead given', undefined],
  demo: (e) => [e.outcome === 'given' ? 'Demo given' : `Demo planned (${e.outcome.replace('planned_', '')})`, 'accent'], handover: () => ['Passed to field sales', 'good'],
  stage: (e) => [e.outcome === 'closed' ? 'Closed' : 'Opened again', e.outcome === 'closed' ? 'crit' : undefined]
};
export interface LeadData { l: Lead; events: LeadEvent[]; collateral: Collateral[]; message: string; deal: { id: string; stage: string; owner: string } | null; next: string | null; run: boolean }
export function leadPage(v: View, d: LeadData): Raw {
  const l = d.l; const today = localDateString(new Date()); const open = l.stage !== 'handed' && l.stage !== 'closed'; const tomorrow = localDateString(new Date(Date.now() + 86_400_000));
  const row = (k: string, val: Raw | string): Raw => html`<li><span class="muted" style="width:104px;flex:none">${k}</span><span style="min-width:0;overflow-wrap:anywhere">${val || '—'}</span></li>`;
  return page(v, {
    title: l.name, navTab: 'presales', subtitle: html`${stagePill(l)} ${l.id}${when(l.owner_name, () => html` · with ${l.owner_name}`)}${when(l.next_follow_up && open, () => html` · follow-up ${followCell(l, today)}`)}`,
    actions: html`${button('All leads', { href: '/presales' })}${button('Edit details', { modal: `/presales/lead/${l.id}/edit`, icon: 'edit' })}${when(d.next, () => button('Next lead', { href: `/presales/lead/${d.next}`, icon: 'arrow' }))}`,
    body: html`<div class="cols"><div class="col-main">
      <section class="card lead-call"><div class="lead-who"><div><span class="xs muted">${l.contact_name && l.contact_name !== l.name ? l.contact_name : 'Phone'}</span>${l.phone ? html`<a class="lead-num" href="tel:+91${l.phone}">${phone(l.phone)}</a>` : html`<span class="lead-num" style="color:var(--muted)">No phone number yet</span>`}${when(l.alt_phone, () => html`<a class="small" href="tel:+91${l.alt_phone}">Other: ${phone(l.alt_phone)}</a>`)}</div>
        <div class="row" style="gap:8px;flex-wrap:wrap">${l.phone ? html`${canCall(v.app, v.user) ? callButton(v, l.phone, { leadId: l.id }, { size: 'lg', kind: 'primary' }) : html`<a class="btn btn-primary btn-lg" href="tel:+91${l.phone}">${icon('phone', 16)}Call</a>`}<a class="btn btn-lg" href="https://wa.me/91${l.phone}" target="_blank" rel="noopener">WhatsApp chat</a>` : button('Add the number', { modal: `/presales/lead/${l.id}/edit`, kind: 'primary' })}</div></div>
        <p class="small muted" style="margin:8px 0 0">${[[l.area, l.city].filter(Boolean).join(', '), l.state, l.language ? `speaks ${l.language}` : '', l.segment, l.interest ? `interested in ${l.interest}` : ''].filter(Boolean).join(' · ') || 'No other details on this lead.'}${when(l.calls, () => html` · called ${l.calls} time${l.calls === 1 ? '' : 's'}`)}${when(l.visits, () => html` · visited ${l.visits} time${l.visits === 1 ? '' : 's'}`)}</p></section>

      ${when(l.stage === 'handed', () => notice('good', html`Passed to <b>${l.handed_name || 'field sales'}</b> on ${fmtDate(l.handed_at)}. ${d.deal ? html`It is deal <a href="/deals/${d.deal.id}"><b>${d.deal.id}</b></a>, now at <b>${d.deal.stage}</b>.` : ''}`))}
      ${when(l.stage === 'closed', () => html`<section class="card"><div class="row between" style="flex-wrap:wrap;gap:8px"><span><b>Closed:</b> ${l.closed_reason || 'no reason written'}</span>${button('Open again', { post: `/presales/lead/${l.id}/reopen`, size: 'sm' })}</div></section>`)}

      ${callsCard(v, callsOfLead(v.app, l.id), 'Calls through Smartflo')}
      ${when(open, () => html`
      <section class="card"><h2>1. After the call</h2>
        <form class="form" data-post="/presales/lead/${l.id}/call" style="margin-top:10px">
          ${field('What happened?', chips('outcome', OUTCOMES.map((o) => ({ value: o.value, label: o.label })), ''))}
          ${field('Remark', textarea('remark', { rows: 2, placeholder: 'What they said, what they need, who decides' }))}
          <div class="grid grid-2">${field('Follow up on', html`<input class="input" type="date" name="next" min="${today}" value="">`, html`<span class="lead-quick"><button type="button" data-set-date="${today}">Today</button><button type="button" data-set-date="${tomorrow}">Tomorrow</button><button type="button" data-set-date="${localDateString(new Date(Date.now() + 3 * 86_400_000))}">In 3 days</button><button type="button" data-set-date="${localDateString(new Date(Date.now() + 7 * 86_400_000))}">In a week</button></span>`)}<span></span></div>
          <input type="hidden" name="then" value="next">
          <div class="row" style="gap:8px;flex-wrap:wrap">${button('Save and go to next lead', { type: 'submit', kind: 'primary' })}<button class="btn" type="submit" onclick="this.form.then.value='stay'">Save and stay here</button></div></form></section>

      <section class="card"><div class="card-head"><h2>2. Send collateral on WhatsApp</h2>${when(l.collateral_sent_at, () => html`<span class="small muted">Last sent ${fmtDate(l.collateral_sent_at)}</span>`)}</div>
        ${d.collateral.length ? html`<form class="form" data-post="/presales/lead/${l.id}/collateral" data-wa style="margin-top:10px">
          <div class="lead-items">${d.collateral.map((c, i) => html`<label><input type="checkbox" name="items[]" value="${c.id}" ${when(i === 0 && d.collateral.length === 1, 'checked')}> <span><b>${c.title}</b><span class="xs muted"> · ${c.kind === 'file' ? c.file_name : 'link'}</span></span></label>`)}</div>
          <details style="margin-top:6px"><summary class="small">Change the message for this customer</summary>${textarea('message', { rows: 6, value: d.message })}<p class="xs muted">{name} is the customer, {me} is you, {links} is where the chosen items go.</p></details>
          <div class="row" style="gap:8px;margin-top:10px">${button('Open WhatsApp with the message', { type: 'submit', kind: 'good' })}</div>
          <p class="xs muted" style="margin-top:6px">WhatsApp opens with the message and links typed in; you press Send there. The lead moves to “Collateral sent”.</p></form>`
          : html`<p class="small muted" style="margin-top:8px">No collateral has been added yet. ${d.run ? html`<a href="/presales/collateral">Add the brochure, price list or video link</a>.` : 'Ask the Pre-sales team to add the brochure or video link.'}</p>`}</section>

      <section class="card"><h2>3. Demo</h2>
        ${l.stage === 'demo' ? html`<p style="margin:8px 0"><b>${l.demo_mode === 'offline' ? 'Offline (in person)' : 'Online'}</b> demo planned for <b>${fmtDateTime(l.demo_at)}</b>.</p>
          <form class="form" data-post="/presales/lead/${l.id}/demo-done"><div class="grid grid-2">${field('How did it go?', input('remark', { placeholder: 'Who attended, what they liked, what they asked' }))}${field('Follow up on', html`<input class="input" type="date" name="next" min="${today}">`)}</div><div class="row" style="gap:8px">${button('Demo given', { type: 'submit', kind: 'primary' })}</div></form>
          <details style="margin-top:10px"><summary class="small">Change the date or the kind of demo</summary>${demoForm(l, today)}</details>`
          : html`${when(l.demo_done_at, () => html`<p class="small" style="margin:8px 0">Demo given on ${fmtDate(l.demo_done_at)} (${l.demo_mode}).</p>`)}${demoForm(l, today)}`}</section>

      <section class="card"><div class="row between" style="gap:10px;flex-wrap:wrap"><div><h2>4. Pass to field sales</h2><p class="small muted" style="margin-top:4px">When the customer is ready to talk price or wants a visit. It becomes a deal in the pipeline with everything noted here.</p></div>
        <div class="row" style="gap:8px">${button('Pass to field sales', { modal: `/presales/lead/${l.id}/handover`, kind: 'primary' })}${button('Close this lead', { post: `/presales/lead/${l.id}/close`, kind: 'ghost', prompt: 'Why is this lead being closed?', promptKey: 'reason' })}</div></div></section>`)}

      <section class="card"><h2>What has happened</h2><div style="margin-top:8px">${timeline(d.events.map((e) => { const [t, tone] = (EVENT[e.kind] || (() => [e.kind, undefined]))(e); return { at: fmtDateTime(e.at), who: e.actor_name, tone, text: html`${t}${when(e.remark, () => html`<br><span class="small">${e.remark}</span>`)}${when(e.next_follow_up, () => html`<br><span class="xs muted">Follow up on ${fmtDate(e.next_follow_up)}</span>`)}${when(e.lat != null && e.lng != null, () => html`<br><a class="xs" href="https://www.google.com/maps?q=${e.lat},${e.lng}" target="_blank" rel="noopener">Where this was entered (map)</a>`)}` }; }))}</div></section>
    </div><div class="col-side">
      <section class="card"><h2>Details</h2><ul class="list" style="margin-top:6px;font-size:13px">${row('Business', l.name)}${row('Contact', l.contact_name)}${row('Phone', phone(l.phone))}${row('Email', l.email)}${row('Location', [l.area, l.city, l.state, l.pincode].filter(Boolean).join(', '))}${row('Language', l.language)}${row('Business kind', l.segment)}${row('Interested in', l.interest)}${row('Source', l.source)}${row('Added', fmtDate(l.created_at))}</ul>
        ${when(l.notes, () => html`<p class="small" style="margin-top:8px;white-space:pre-wrap">${l.notes}</p>`)}
        ${when(l.lat != null && l.lng != null, () => html`<p class="small" style="margin-top:8px"><a href="https://www.google.com/maps?q=${l.lat},${l.lng}" target="_blank" rel="noopener">Open the shop’s place on the map</a></p>`)}
        ${when(l.photo, () => html`<a href="/presales/lead/${l.id}/photo" target="_blank"><img src="/presales/lead/${l.id}/photo" alt="Photo taken at the visit" style="width:100%;border-radius:6px;margin-top:10px;border:1px solid var(--line2)" loading="lazy"></a>`)}</section>
      ${when(open, () => html`<section class="card"><h2>Follow-up without a call</h2><form class="form" data-post="/presales/lead/${l.id}/follow-up" style="margin-top:8px">${field('Date', html`<input class="input" type="date" name="next" min="${today}" value="${l.next_follow_up && l.next_follow_up >= today ? l.next_follow_up : ''}">`)}${field('Remark', input('remark', { placeholder: 'For example: replied on WhatsApp, wants prices' }))}${button('Save', { type: 'submit', size: 'sm' })}</form></section>`)}
    </div></div>`
  });
}
function demoForm(l: Lead, today: string): Raw {
  return html`<form class="form" data-post="/presales/lead/${l.id}/demo" style="margin-top:8px">${field('Kind of demo', chips('mode', [{ value: 'online', label: 'Online (video call)' }, { value: 'offline', label: 'Offline (in person)' }], l.demo_mode || 'online'))}
    <div class="grid grid-2">${field('Date and time', html`<input class="input" type="datetime-local" name="at" min="${today}T00:00" required>`)}${field('Remark', input('remark', { placeholder: 'Meeting link, address, who will attend' }))}</div><div class="row">${button('Plan the demo', { type: 'submit' })}</div></form>`;
}

export function handoverModal(l: Lead, people: { id: string; full_name: string; designation: string }[]): Raw {
  return modal({ title: `Pass ${l.name} to field sales`, body: html`<form class="form" data-ajax action="/presales/lead/${l.id}/handover">
    <p class="small muted">A deal is opened in the pipeline for the person you choose, with the calls, remarks and demo from here written on it. They are told straight away.</p>
    ${field('Field sales person', select('toId', people.map((p) => ({ value: p.id, label: `${p.full_name} · ${p.designation}` })), { blank: 'Choose a person' }))}
    <div class="grid grid-2">${field('What they want', input('title', { value: l.interest, placeholder: 'For example: RFID tags for 5,000 pieces' }))}${field('Likely value (₹), if known', input('value', { type: 'number', min: 0, step: 1000, placeholder: 'Leave empty if not known' }))}</div>
    ${field('Note for field sales', textarea('note', { rows: 3, placeholder: 'What to do next, best time to call, who decides' }))}
    <div class="row" style="justify-content:flex-end;gap:8px">${button('Pass to field sales', { type: 'submit', kind: 'primary' })}</div></form>` });
}
const detailFields = (l: Partial<Lead>): Raw => html`<div class="grid grid-2">${field('Business name', input('name', { value: l.name || '' }))}${field('Contact person', input('contact_name', { value: l.contact_name || '' }))}</div>
  <div class="grid grid-3">${field('Location (city or town)', input('city', { value: l.city || '', required: true }))}${field('Area or market', input('area', { value: l.area || '' }))}${field('PIN code', input('pincode', { value: l.pincode || '' }))}</div>
  <div class="grid grid-2">${field('State', input('state', { value: l.state || '' }))}${field('Language', input('language', { value: l.language || '', placeholder: 'Hindi, Marathi, Tamil…' }))}</div>
  <div class="grid grid-2">${field('Email', input('email', { type: 'email', value: l.email || '' }))}${field('Kind of business', input('segment', { value: l.segment || '' }))}</div>
  <div class="grid grid-2">${field('Interested in', input('interest', { value: l.interest || '' }))}${field('Source', input('source', { value: l.source || '' }))}</div>
  ${field('Notes', textarea('notes', { rows: 2, value: l.notes || '' }))}`;
export function addLeadModal(): Raw {
  return modal({ title: 'Add a lead', body: html`<form class="form" data-ajax action="/presales/new">${field('Phone (10 digits)', input('phone', { required: true, placeholder: '98765 43210' }))}${detailFields({})}<p class="xs muted">The lead is given to you. For a whole list, use Import from Excel.</p><div class="row" style="justify-content:flex-end">${button('Add lead', { type: 'submit', kind: 'primary' })}</div></form>` });
}
export function editLeadModal(l: Lead): Raw {
  return modal({ title: `Edit ${l.name}`, body: html`<form class="form" data-ajax action="/presales/lead/${l.id}/edit">${when(!l.phone, () => field('Phone (10 digits)', input('phone', { placeholder: '98765 43210' })))}${detailFields(l)}${field('Other phone', input('alt_phone', { value: l.alt_phone }))}<div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form>` });
}

export function importPage(v: View, d: { batches: Batch[]; last: number; history?: { n: number; from: string | null; to: string | null } }): Raw {
  return page(v, { title: 'Import leads from Excel', navTab: 'presales', subtitle: 'Upload the list as it is. LoyalFlow reads the usual column names, skips numbers already on the list, and then takes you to share the new leads out.',
    body: html`${sub(v)}<div class="cols"><div class="col-main">
      <section class="card"><h2>Upload the file</h2><form class="form" data-ajax action="/presales/import" style="margin-top:10px">${field('Your file (.xlsx or .csv)', html`<input class="input" type="file" name="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required style="padding:8px">`)}
        <div class="row" style="gap:8px">${button('Import', { type: 'submit', kind: 'primary' })}${button('Download the sample file', { href: '/presales/template.xlsx', icon: 'download' })}</div></form>
        <p class="small muted" style="margin-top:10px">The <b>Phone</b> and <b>City</b> (location) columns are needed; a row missing either is skipped and counted. A phone number is counted once: if it is already on the list from an earlier file, that row is skipped and counted as a duplicate.</p></section>
      <section class="card"><h2>Earlier files</h2>${d.batches.length ? html`<div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>File</th><th>When</th><th>By</th><th class="num">Rows</th><th class="num">Added</th><th class="num">Duplicates</th><th class="num">No phone</th><th class="num">No location</th><th class="num">Not shared out</th><th></th></tr></thead><tbody>
        ${d.batches.map((b) => html`<tr style="${b.id === d.last ? 'background:var(--accent-soft)' : ''}"><td><b>${b.file_name}</b></td><td>${fmtDateTime(b.created_at)}</td><td>${b.by || ''}</td><td class="num">${b.rows}</td><td class="num"><b>${b.added}</b></td><td class="num">${b.duplicates}</td><td class="num">${b.no_phone}</td><td class="num">${b.no_location}</td><td class="num">${b.unassigned}</td><td>${b.unassigned ? html`<a class="btn btn-sm" href="/presales/share?batch=${b.id}">Share out</a>` : html`<a class="small" href="/presales?who=all&stage=open&batch=${b.id}">See leads</a>`}</td></tr>`)}</tbody></table></div>` : empty('No file has been imported yet.', '📄')}</section>
      <section class="card"><div class="card-head"><h2>The old daily activity log</h2><a class="small" href="/reports/presales-daily">Open the daily log</a></div>
        <p class="small muted" style="margin:6px 0 10px">The Excel sheet with one line per person per day (Date, Pre-sales Member, Calls Made, Potential Clients, Details Shared, Appointments Booked, Deals Closed, Status, Notes). Load it once to keep the history. From now on LoyalFlow fills the same log from what callers record, so nobody types it. ${d.history?.n ? html`<b>${d.history.n} lines are loaded, ${fmtDate(d.history.from)} to ${fmtDate(d.history.to)}.</b> Loading the file again replaces the same days.` : ''}</p>
        <form class="form" data-ajax action="/presales/history">${field('The log file (.csv or .xlsx)', html`<input class="input" type="file" name="file" accept=".xlsx,.csv,text/csv" required style="padding:8px">`)}<div class="row">${button('Load the old log', { type: 'submit' })}</div></form></section>
    </div><div class="col-side"><section class="card"><h2>Columns LoyalFlow understands</h2><ul class="list" style="margin-top:6px;font-size:13px">${COLUMNS.map((c) => html`<li style="display:block"><b>${c.label}</b>${c.key === 'phone' || c.key === 'city' ? ' (needed)' : ''}<br><span class="xs muted">Also read as: ${c.aliases.slice(0, 4).join(', ')}</span></li>`)}</ul></section></div></div>` });
}

export function sharePage(v: View, d: { by: 'random' | 'city' | 'language'; batch: number; batches: Batch[]; callers: { id: string; full_name: string; team: string }[]; groups: Group[]; unassigned: number }): Raw {
  const link = (by: string): string => `/presales/share?by=${by}${d.batch ? `&batch=${d.batch}` : ''}`; const opts = d.callers.map((c) => ({ value: c.id, label: `${c.full_name} · ${c.team}` }));
  return page(v, { title: 'Share out leads', navTab: 'presales', subtitle: `${d.unassigned} lead${d.unassigned === 1 ? '' : 's'} not given to anyone${d.batch ? ' in this file' : ''}.`,
    body: html`${sub(v)}
      <section class="card"><form method="get" action="/presales/share" class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:12px"><input type="hidden" name="by" value="${d.by}"><label class="small muted">From</label><select class="input" name="batch" style="max-width:340px" onchange="this.form.submit()" aria-label="Which file"><option value="">All files</option>${d.batches.filter((b) => b.unassigned || b.id === d.batch).map((b) => html`<option value="${b.id}" ${when(b.id === d.batch, 'selected')}>${b.file_name} · ${b.unassigned} not shared out</option>`)}</select></form>
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:14px"><a class="chip ${d.by === 'random' ? 'on' : ''}" href="${link('random')}">Evenly, at random</a><a class="chip ${d.by === 'city' ? 'on' : ''}" href="${link('city')}">By location</a><a class="chip ${d.by === 'language' ? 'on' : ''}" href="${link('language')}">By language</a></div>
        ${!d.unassigned ? empty('Every lead has been given to someone.', '✅') : d.by === 'random' ? html`<form class="form" data-post="/presales/share"><input type="hidden" name="method" value="random"><input type="hidden" name="batch" value="${d.batch || ''}">
          <p class="small muted">Tick the people. The ${d.unassigned} leads are shuffled and dealt out one each in turn, so everyone gets the same number (give or take one).</p>
          <div class="lead-items">${d.callers.map((c) => html`<label><input type="checkbox" name="people[]" value="${c.id}" ${when(c.team === 'Pre-sales', 'checked')}> <span><b>${c.full_name}</b><span class="xs muted"> · ${c.team}</span></span></label>`)}</div>
          <div class="row" style="margin-top:12px">${button(`Share out ${d.unassigned} leads`, { type: 'submit', kind: 'primary' })}</div></form>`
        : html`<form class="form" data-post="/presales/share"><input type="hidden" name="method" value="${d.by}"><input type="hidden" name="batch" value="${d.batch || ''}"><input type="hidden" name="count" value="${d.groups.length}">
          <p class="small muted">Choose who takes each ${d.by === 'city' ? 'location' : 'language'}. Anything left on “Leave for now” stays unassigned, and you can share it out another way afterwards.</p>
          <div class="table-wrap"><table><thead><tr><th>${d.by === 'city' ? 'Location' : 'Language'}</th><th class="num">Leads</th><th>Give to</th></tr></thead><tbody>${d.groups.map((g, i) => html`<tr><td><b>${g.value || html`<span class="muted">Not filled in</span>`}</b><input type="hidden" name="val_${i}" value="${g.value}"></td><td class="num">${g.n}</td><td>${select(`to_${i}`, opts, { blank: 'Leave for now' })}</td></tr>`)}</tbody></table></div>
          <div class="row" style="margin-top:12px">${button('Share out', { type: 'submit', kind: 'primary' })}</div></form>`}</section>` });
}

export function collateralPage(v: View, d: { items: Collateral[]; message: string; run: boolean; links: Record<number, string> }): Raw {
  return page(v, { title: 'Collateral', navTab: 'presales', subtitle: 'The brochure, price list, videos and website links that callers send to customers on WhatsApp.',
    body: html`${when(d.run, () => sub(v))}<div class="cols"><div class="col-main">
      <section class="card"><h2>What can be sent</h2>${d.items.length ? html`<ul class="list" style="margin-top:6px">${d.items.map((c) => html`<li><span style="flex:1;min-width:0"><b style="font-size:13px">${c.title}</b><br><a class="xs" href="${d.links[c.id]}" target="_blank" rel="noopener" style="overflow-wrap:anywhere">${c.kind === 'file' ? c.file_name : d.links[c.id]}</a></span>${pill(c.kind === 'file' ? 'File' : 'Link', c.kind === 'file' ? 'violet' : 'accent')}${when(d.run, () => button('Remove', { post: `/presales/collateral/${c.id}/remove`, size: 'sm', kind: 'ghost', confirm: `Remove "${c.title}"? Links already sent to customers will stop working.` }))}</li>`)}</ul>` : empty('Nothing has been added yet.', '📎')}</section>
      ${when(d.run, () => html`<section class="card"><h2>The WhatsApp message</h2><form class="form" data-post="/presales/message" style="margin-top:8px">${textarea('message', { rows: 7, value: d.message })}<p class="xs muted">{name} becomes the customer’s name, {me} the caller’s first name, {company} the business name, and {links} the items the caller ticked.</p><div class="row">${button('Save message', { type: 'submit' })}</div></form></section>`)}
    </div><div class="col-side">${when(d.run, () => html`<section class="card"><h2>Add an item</h2><form class="form" data-ajax action="/presales/collateral" style="margin-top:8px">${field('Name', input('title', { required: true, placeholder: 'Product brochure' }))}${field('A file (up to 5 MB)', html`<input class="input" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.ppt,.pptx,.doc,.docx,.mp4" style="padding:8px">`)}${field('or a link', input('url', { placeholder: 'https://…', type: 'url' }), 'For a video on YouTube, a page on the website, or a large file kept on Drive.')}${button('Add', { type: 'submit', kind: 'primary' })}</form></section>`)}
      <section class="card"><h2>How sending works</h2><p class="small muted" style="margin-top:6px">WhatsApp does not let another program attach a file to a chat. So LoyalFlow opens the chat with a message that carries a link to each item; the customer taps the link to open the brochure or video. The caller presses Send in WhatsApp.</p></section></div></div>` });
}

// ---- Quick visit: one screen on the phone ----
export function visitPage(v: View, d: { cities: string[]; today: { id: string; name: string; city: string; outcome: string; at: string }[]; saved: string }): Raw {
  const today = localDateString(new Date()); const plus = (n: number): string => localDateString(new Date(Date.now() + n * 86_400_000)); const last = d.cities[0] || '';
  return page(v, { title: 'Quick visit', navTab: 'presales', subtitle: 'Fill this at the shop door. Three things are needed: the shop name, the location and what happened.',
    actions: button('All leads', { href: '/presales' }),
    body: html`<div class="visit">
      <form class="card form" data-ajax action="/presales/visit" data-gps data-visit>
        ${field('Shop or business name', input('name', { required: true, placeholder: 'Shree Ganesh Jewellers', autocomplete: 'off' }))}
        <div class="grid grid-2">${field('Location (city or town)', html`<input class="input" name="city" value="${last}" required list="visit-cities" autocomplete="off" placeholder="Surat"><datalist id="visit-cities">${d.cities.map((c) => html`<option value="${c}"></option>`)}</datalist>`, d.cities.length > 1 ? html`<span class="lead-quick">${d.cities.slice(0, 4).map((c) => html`<button type="button" data-set-value="city" data-value="${c}">${c}</button>`)}</span>` : undefined)}${field('Area or market', input('area', { placeholder: 'Zaveri Bazaar', autocomplete: 'off' }))}</div>
        <div class="grid grid-2">${field('Person you met', input('contact_name', { placeholder: 'Ramesh Shah', autocomplete: 'off' }))}${field('Phone', html`<input class="input" name="phone" type="tel" inputmode="numeric" autocomplete="off" placeholder="98765 43210">`, 'Leave empty if you did not get it.')}</div>
        ${field('What happened?', chips('outcome', VISIT_OUTCOMES.map((o) => ({ value: o.value, label: o.label })), ''))}
        ${field('Remark', textarea('remark', { rows: 2, placeholder: 'What they need, how many pieces, who decides' }))}
        ${field('Follow up on', html`<input class="input" type="date" name="next" min="${today}">`, html`<span class="lead-quick"><button type="button" data-set-date="${plus(1)}">Tomorrow</button><button type="button" data-set-date="${plus(3)}">In 3 days</button><button type="button" data-set-date="${plus(7)}">In a week</button><button type="button" data-set-date="">None</button></span>`)}
        ${field('Photo of the visiting card or shop board (optional)', html`<input class="input" type="file" name="photo" accept="image/*" capture="environment" data-shrink="1400" style="padding:8px">`)}
        <p class="xs muted visit-gps" data-gps-note>Your phone’s position is saved with the visit when you allow it.</p>
        <button class="btn btn-primary btn-lg visit-save" type="submit">Save visit</button>
      </form>
      <section class="card"><div class="card-head"><h2>Your visits today</h2><b class="num">${d.today.length}</b></div>
        ${d.today.length ? html`<ul class="list" style="margin-top:6px">${d.today.map((t) => html`<li style="${t.id === d.saved ? 'background:var(--good-soft)' : ''}"><a href="/presales/lead/${t.id}" style="flex:1;min-width:0;color:inherit"><b style="font-size:13px">${t.name}</b><br><span class="xs muted">${t.city} · ${VISIT_LABEL[t.outcome] || t.outcome}</span></a><span class="xs muted">${fmtDateTime(t.at).split(', ').pop()}</span></li>`)}</ul>` : html`<p class="small muted" style="margin-top:8px">None yet today.</p>`}</section>
    </div>` });
}
