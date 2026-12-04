// Phone calls: the Call button beside a number, the list of calls, the pop-up for a call that is ringing, and the phone settings.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, type View } from '../layout.ts';
import { button, empty, pill, table, input, field, icon } from '../components.ts';
import { fmtDateTime } from '../../lib/time.ts';
import { canCall, type Call, type CallFilter, type Live, type AgentRow, type CallSettings } from '../../modules/telephony/service.ts';

const show = (n: string): string => { const d = n.replace(/\D/g, ''); return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : n; };
const mins = (s: number): string => (s <= 0 ? '—' : s < 60 ? `${s} sec` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} sec` : ''}`.trim());
const STATUS: Record<string, [string, 'ink' | 'accent' | 'good' | 'warn' | 'crit']> = { dialling: ['Dialling', 'accent'], ringing: ['Ringing', 'accent'], answered: ['On the call', 'good'], ended: ['Answered', 'good'], missed: ['Missed', 'crit'], not_reached: ['Not reached', 'warn'], failed: ['Not placed', 'warn'] };
export const callPill = (c: Call): Raw => (c.status === 'missed' && c.returned_at ? pill('Missed, rung back', 'ink') : pill(STATUS[c.status]?.[0] || c.status, STATUS[c.status]?.[1] || 'ink'));

/** The Call button for a number. It shows only to people who can call from LoyalFlow; others keep the ordinary phone link. */
export function callButton(v: View, number: string, link: { ticketId?: string; leadId?: string; customerId?: string; returns?: number } = {}, opts: { size?: 'sm' | 'lg' | ''; kind?: 'primary' | ''; label?: string } = {}): Raw {
  const d = String(number || '').replace(/\D/g, ''); if (d.length < 10 || !canCall(v.app, v.user)) return html``;
  return button(opts.label || 'Call', { post: '/calls/dial', body: { number: d, ...link }, icon: 'phone', size: opts.size ?? 'sm', kind: opts.kind ?? '', title: 'Your Smartflo phone rings first. Answer it and the customer is called.' });
}

/** The calls of one ticket, lead or customer, as a small card. Nothing is shown when there are none. */
export function callsCard(v: View, calls: Call[], title = 'Phone calls'): Raw {
  if (!calls.length) return html``;
  return html`<section class="card"><div class="card-head"><h2>${title}</h2><span class="small muted">${calls.length} ${calls.length === 1 ? 'call' : 'calls'}</span></div>
    <ul class="list">${calls.map((c) => html`<li style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span>${c.direction === 'in' ? 'Incoming' : 'Outgoing'}</span>${callPill(c)}<span class="small muted">${fmtDateTime(c.started_at)} · ${c.employee_name || 'nobody'} · ${mins(c.seconds)}</span>${when(c.recording_url, () => html`<a class="small" href="/calls/${c.id}/recording" target="_blank" rel="noopener">Recording</a>`)}</li>`)}</ul></section>`;
}

export interface CallsData { calls: Call[]; f: CallFilter; team: boolean; canCall: boolean; on: boolean; hasNumber: boolean; setUp: boolean; today: { total: number; answered: number; missed: number; minutes: number }; people: { id: string; name: string }[] }
export function callsPage(v: View, d: CallsData): Raw {
  const qs = (p: Record<string, string | undefined>): string => { const q = new URLSearchParams(); const all = { show: d.f.show, who: d.f.who, q: d.f.q, ...p }; for (const [k, val] of Object.entries(all)) if (val && val !== 'all') q.set(k, val); const s = q.toString(); return s ? `/calls?${s}` : '/calls'; };
  const party = (c: Call): Raw => (c.customer_id ? html`<a href="/customers/${c.customer_id}"><b>${c.customer_name}</b></a>` : c.lead_id ? html`<a href="/presales/lead/${c.lead_id}"><b>${c.lead_name}</b></a> <span class="xs muted">lead</span>` : html`<span class="muted">Not in LoyalFlow</span>`);
  const act = (c: Call): Raw => html`<div class="row" style="gap:6px;flex-wrap:wrap">${callButton(v, c.number, { customerId: c.customer_id || undefined, leadId: c.lead_id || undefined, ticketId: c.ticket_id || undefined, returns: c.status === 'missed' && !c.returned_at ? c.id : undefined }, { label: c.status === 'missed' && !c.returned_at ? 'Ring back' : 'Call', kind: c.status === 'missed' && !c.returned_at ? 'primary' : '' })}
    ${when(c.status === 'missed' && !c.returned_at, () => button('Mark rung back', { post: `/calls/${c.id}/returned`, size: 'sm', confirm: 'Mark this missed call as rung back?' }))}
    ${c.ticket_id ? html`<a class="btn btn-sm" href="/tickets/${c.ticket_id}">${c.ticket_id}</a>` : when(c.customer_id, () => button('Put on a ticket', { post: `/calls/${c.id}/ticket`, prompt: 'Ticket number, for example T-1024', promptKey: 'ticketId', size: 'sm' }))}
    ${when(c.recording_url, () => html`<a class="btn btn-sm" href="/calls/${c.id}/recording" target="_blank" rel="noopener">Recording</a>`)}</div>`;
  return page(v, {
    title: 'Phone calls', navTab: 'calls', wide: true, subtitle: d.team ? 'Every call of the Support and Pre-sales teams' : 'The calls you made, took or missed',
    actions: html`${when(d.setUp, button('Phone settings', { href: '/calls/settings', icon: 'settings' }))}`,
    body: html`
      ${when(!d.on, () => html`<section class="card"><p><b>Calling from LoyalFlow is not switched on yet.</b> ${d.setUp ? html`Open <a href="/calls/settings">Phone settings</a> to connect Tata Tele Smartflo.` : 'Management switches it on once the Tata Tele Smartflo account is connected.'}</p></section>`)}
      ${when(d.on && !d.hasNumber && !d.team, () => html`<section class="card"><p><b>Your Smartflo number is not saved yet.</b> Ask your team lead to add it, then the Call buttons appear beside phone numbers.</p></section>`)}
      <div class="stats" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px">
        <div class="card"><span class="small muted">Calls in the last 24 hours</span><div style="font-size:26px;font-weight:700">${d.today.total}</div></div>
        <div class="card"><span class="small muted">Answered</span><div style="font-size:26px;font-weight:700">${d.today.answered}</div></div>
        <div class="card"><span class="small muted">Missed, not rung back</span><div style="font-size:26px;font-weight:700;${d.today.missed ? 'color:var(--crit)' : ''}">${d.today.missed}</div></div>
        <div class="card"><span class="small muted">Minutes on calls</span><div style="font-size:26px;font-weight:700">${d.today.minutes}</div></div></div>
      <section class="card">
        <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px">
          ${([['all', 'All calls'], ['missed', 'Missed, to ring back'], ['in', 'Incoming'], ['out', 'Outgoing']] as const).map(([k, label]) => html`<a class="chip ${(d.f.show || 'all') === k ? 'on' : ''}" href="${qs({ show: k })}">${label}</a>`)}
          <form method="get" action="/calls" class="row" style="margin-left:auto;gap:6px">${when(d.f.show && d.f.show !== 'all', () => html`<input type="hidden" name="show" value="${d.f.show}">`)}
            ${when(d.team, () => html`<select class="input" name="who" style="min-height:36px" onchange="this.form.submit()" aria-label="Person"><option value="">Everyone</option>${d.people.map((p) => html`<option value="${p.id}" ${d.f.who === p.id ? 'selected' : ''}>${p.name}</option>`)}</select>`)}
            <input class="input" name="q" value="${d.f.q || ''}" placeholder="Search number or name" style="min-height:36px;width:200px" aria-label="Search"></form></div>
        ${d.calls.length ? table(['When', 'Direction', 'Number', 'Customer or lead', 'Taken by', 'Result', 'Talk time', ''], d.calls.map((c) => [fmtDateTime(c.started_at), c.direction === 'in' ? 'Incoming' : 'Outgoing', html`<span style="white-space:nowrap">${show(c.number) || '—'}</span>`, party(c), c.employee_name || html`<span class="muted">Nobody</span>`, html`${callPill(c)}${when(c.returned_at, () => html`<br><span class="xs muted">by ${c.returned_name || 'someone'} · ${fmtDateTime(c.returned_at)}</span>`)}${when(c.status === 'failed' && c.note, () => html`<br><span class="xs muted">${c.note}</span>`)}`, mins(c.seconds), act(c)]))
          : empty(d.f.show === 'missed' ? 'No missed calls waiting to be rung back.' : d.on ? 'No calls yet. Calls appear here as soon as Smartflo reports them.' : 'No calls yet.', '📞')}
      </section>`
  });
}

/** The pop-up for a call that is ringing or in progress. An empty answer means there is no call. */
export function livePop(l: Live | null): Raw {
  if (!l) return html``;
  return html`<div class="call-pop" data-call="${l.id}" role="status"><div class="call-pop-head">${icon('phone', 18)}<span>${l.state === 'ringing' ? (l.direction === 'in' ? 'Incoming call' : 'Calling') : 'On the call'}</span><button type="button" class="call-pop-x" data-call-hide="${l.id}" aria-label="Hide">×</button></div>
    <b class="call-pop-name">${l.name || 'Number not in LoyalFlow'}</b><span class="call-pop-num">${show(l.number)}</span>
    ${when(l.tickets.length, () => html`<div class="call-pop-list"><span class="xs muted">Open tickets</span>${l.tickets.map((t) => html`<a href="/tickets/${t.id}">${t.id} · ${t.subject}</a>`)}</div>`)}
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:10px">${when(l.customerId, () => html`<a class="btn btn-sm btn-primary" href="/customers/${l.customerId}">Open customer</a><button class="btn btn-sm" type="button" data-modal="/desk/new">New ticket</button>`)}${when(l.leadId, () => html`<a class="btn btn-sm ${l.customerId ? '' : 'btn-primary'}" href="/presales/lead/${l.leadId}">Open lead</a>`)}${when(!l.customerId && !l.leadId, () => html`<span class="small muted">Answer on your Smartflo phone.</span>`)}</div></div>`;
}

export interface CallSetupData { s: CallSettings; agents: AgentRow[]; hook: string; setUp: boolean }
export function callSettingsPage(v: View, d: CallSetupData): Raw {
  const groups = [...new Set(d.agents.map((a) => a.team))];
  const url = (e: string): string => `${d.hook}?event=${e}`;
  return page(v, {
    title: 'Phone settings', navTab: 'calls', subtitle: 'Tata Tele Smartflo', actions: button('Phone calls', { href: '/calls' }),
    body: html`
      ${when(d.setUp, () => html`<section class="card"><div class="card-head"><h2>Connection</h2>${d.s.on ? pill('Switched on', 'good') : pill('Switched off', 'ink')}</div>
        <form class="form" data-ajax action="/calls/settings">
          ${field('Smartflo API key', input('token', { type: 'password', placeholder: d.s.hasToken ? `Saved (ends ${d.s.tokenHint}). Leave empty to keep it.` : 'Paste the key from the Smartflo portal' }), 'From the Smartflo portal: API Connect, then API Token. It is stored encrypted and never shown again. Do not send it by chat or email.')}
          ${field('Number the customer sees', input('callerId', { value: d.s.callerId, placeholder: 'Your Smartflo number (DID), digits only' }), 'Leave empty to let Smartflo use the default number of the account.')}
          <label class="row" style="gap:8px"><input type="checkbox" name="on" value="1" ${d.s.on ? 'checked' : ''}> Calling from LoyalFlow is switched on</label>
          <div class="row"><button class="btn btn-primary" type="submit">Save</button></div></form></section>
      <section class="card"><div class="card-head"><h2>Addresses to give to Smartflo</h2></div>
        <p class="small muted">In the Smartflo portal open API Connect, then Webhook, and add one webhook for each line below (method POST, content type JSON). Ask Tata support to enable webhooks if the menu is missing. Treat these addresses like a password.</p>
        ${d.s.secret ? table(['Smartflo trigger', 'Address'], [['Call received on server (incoming)', url('ringing')], ['Call answered by agent', url('answered')], ['Call missed by agent', url('missed')], ['Call hangup (answered and missed)', url('hangup')], ['Click to call: answered by agent', url('answered')], ['Click to call: hangup', url('hangup')]].map(([a, b]) => [a, html`<code style="overflow-wrap:anywhere">${b}</code> <button type="button" class="btn btn-sm" data-copy="${b}">Copy</button>`]))
          : html`<p>Save the connection once and the addresses appear here.</p>`}
        ${when(d.s.secret, () => html`<div class="row" style="margin-top:12px">${button('Make new addresses', { post: '/calls/settings', body: { newAddress: true }, confirm: 'The old addresses stop working at once and must be replaced in the Smartflo portal. Continue?', size: 'sm' })}</div>`)}</section>`)}
      <section class="card"><div class="card-head"><h2>Each person's Smartflo number</h2><span class="small muted">${d.agents.filter((a) => a.number).length} of ${d.agents.length} saved</span></div>
        <p class="small muted">The number Smartflo rings for this person: the agent number or extension shown against their name in the Smartflo portal. A person without a number sees no Call button.</p>
        <form class="form" data-ajax action="/calls/numbers">${groups.map((g) => html`<h3 style="margin-top:8px">${g}</h3><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px">${d.agents.filter((a) => a.team === g).map((a) => html`<label class="field"><span>${a.name}</span><input class="input" name="n_${a.id}" value="${a.number}" inputmode="numeric" placeholder="Smartflo number"></label>`)}</div>`)}
          <div class="row" style="margin-top:12px"><button class="btn btn-primary" type="submit">Save numbers</button></div></form></section>
      <section class="card"><div class="card-head"><h2>How it works</h2></div><ul class="small" style="margin:0;padding-left:18px;line-height:1.7">
        <li>Each person keeps the Smartflo softphone (Chrome extension or mobile app) open and signed in. The voice goes through it.</li>
        <li>Pressing Call in LoyalFlow rings that person's Smartflo phone first. When they answer, Smartflo calls the customer.</li>
        <li>An incoming call shows a card on the person's LoyalFlow screen with the customer's name and open tickets.</li>
        <li>A missed call stays on the list until someone rings back. Recordings stay with Tata; LoyalFlow keeps only the link.</li></ul></section>`
  });
}
