// The last five steps on the order page: full payment, dispatch with insurance, shipment status, implementation, delivery.
import { html, when, type Raw } from '../../lib/html.ts';
import { button, pill, field, notice } from '../components.ts';
import { fmtDate, fmtDateTime, inr, localDateString } from '../../lib/time.ts';
import type { Order } from '../../modules/orders/service.ts';
import { SHIP_MODES, SHIP_STATUS, IMPL_MODES, payCleared, type Shipping, type ShipUpdate } from '../../modules/orders/dispatch.ts';

export interface ClosingData { s: Shipping; updates: ShipUpdate[]; block: string; support: { id: string; name: string }[]; carriers: string[]; can: { confirm: boolean; verify: boolean; override: boolean; make: boolean; ship: boolean; plan: boolean } }
const opt = (map: Record<string, string>, on = ''): Raw => html`${Object.entries(map).map(([k, l]) => html`<option value="${k}" ${when(k === on, 'selected')}>${l}</option>`)}`;
const row = (label: string, value: unknown): Raw => html`<dt>${label}</dt><dd>${value as Raw}</dd>`;

export function closingCards(o: Order, d: ClosingData): Raw {
  const s = d.s; const today = localDateString(new Date()); const open = !s.delivered_at;
  const payPill = s.pay_verified_at ? pill('Verified by Accounts', 'good') : s.override_at ? pill('Dispatch allowed before payment', 'warn') : s.pay_confirmed_at ? pill('Waiting for Accounts', 'warn') : pill('Not confirmed yet', 'ink');
  return html`
    <section class="card" id="payment-check"><div class="card-head"><h2>Full payment</h2>${payPill}</div>
      <p class="small" style="margin:6px 0 0">${inr(o.received)} claimed of ${inr(o.value)}${o.balance > 0.5 ? html` · <b style="color:var(--crit)">${inr(o.balance)} to come</b>` : ' · nothing left to come'}. The salesperson confirms, Accounts verifies, and only then can the order be dispatched.</p>
      ${when(s.pay_back_note && !s.pay_confirmed_at, () => html`<div style="margin-top:10px">${notice('crit', html`<b>Accounts sent it back.</b> ${s.pay_back_note}`)}</div>`)}
      <ol class="mk">
        <li class="${s.pay_confirmed_at || s.pay_verified_at ? 'mk-done' : 'mk-now'}"><b>Salesperson confirms full payment</b>
          ${s.pay_confirmed_at ? html`<span class="small muted">${s.confirmer || ''} · ${fmtDateTime(s.pay_confirmed_at)}${s.pay_note ? ` · ${s.pay_note}` : ''}</span>`
            : when(d.can.confirm && !s.pay_verified_at, () => html`<form class="row" data-post="/orders/${o.id}/pay/confirm" style="gap:8px;flex-wrap:wrap;align-items:center">
                ${when(o.balance > 0.5, () => html`<input class="input" name="note" required minlength="5" placeholder="Why it is settled without ${inr(o.balance)} (TDS, credit note…)" style="flex:1;min-width:260px">`)}
                <button class="btn btn-primary btn-sm" type="submit">Confirm full payment received</button>${when(o.balance > 0.5, () => html`<a class="small" href="/orders/payments">or claim the remaining payment</a>`)}</form>`)}</li>
        <li class="${s.pay_verified_at ? 'mk-done' : s.pay_confirmed_at ? 'mk-now' : ''}"><b>Accounts verifies</b>
          ${s.pay_verified_at ? html`<span class="small muted">${s.verifier || ''} · ${fmtDateTime(s.pay_verified_at)}</span>`
            : when(d.can.verify && s.pay_confirmed_at, () => html`<span class="row" style="gap:8px">${button('Payment verified', { post: `/orders/${o.id}/pay/verify`, kind: 'good', size: 'sm', icon: 'check' })}${button('Not settled', { post: `/orders/${o.id}/pay/back`, size: 'sm', prompt: 'What is not settled? The salesperson will see this.', promptKey: 'reason' })}</span>`)}</li>
      </ol>
      ${when(s.override_at, () => notice('warn', html`<b>Dispatch allowed before full payment</b> by ${s.overrider || ''} on ${fmtDateTime(s.override_at)}. ${s.override_reason}`))}
      ${when(!payCleared(s) && !s.dispatched_at, () => html`<details class="small" style="margin-top:10px"><summary style="cursor:pointer">${d.can.override ? 'Allow dispatch before full payment' : s.override_asked ? 'Asked: waiting for the COO to allow dispatch before full payment' : 'Need to dispatch before full payment? Ask the COO'}</summary>
        ${when(d.can.override, () => html`<form class="row" data-post="/orders/${o.id}/override" style="gap:8px;margin-top:8px;flex-wrap:wrap"><input class="input" name="reason" required minlength="5" placeholder="Why this order may go before full payment" style="flex:1;min-width:260px"><button class="btn btn-sm" type="submit">Allow dispatch</button></form>`)}
        ${when(!d.can.override && !s.override_asked, () => html`<form class="row" data-post="/orders/${o.id}/override/ask" style="gap:8px;margin-top:8px;flex-wrap:wrap"><input class="input" name="reason" required minlength="10" placeholder="Why this order should go before full payment" style="flex:1;min-width:260px"><button class="btn btn-sm" type="submit">Ask the COO</button></form>`)}</details>`)}
    </section>

    <section class="card" id="dispatch"><div class="card-head"><h2>Dispatch</h2>${s.dispatched_at ? pill(`Dispatched ${fmtDate(s.dispatched_at)}`, 'good') : d.block ? pill('Not yet', 'ink') : pill('Ready to go', 'accent')}</div>
      ${s.dispatched_at ? html`<dl class="dl dl-grid" style="margin-top:8px">
          ${row('Sent by', SHIP_MODES[s.ship_mode] || s.ship_mode)}${when(s.carrier, () => row(s.ship_mode === 'cha' ? 'CHA' : 'Courier', s.carrier))}
          ${when(s.tracking_no, () => row(s.ship_mode === 'cha' ? 'Shipping reference' : 'Tracking number', s.tracking_url ? html`<a href="${s.tracking_url}" target="_blank" rel="noopener">${s.tracking_no}</a>` : s.tracking_no))}
          ${row('Invoice', s.invoice_no)}${row('Packages', s.packages)}
          ${row('Insurance', s.insured ? html`${inr(s.insured_value)} · ${s.insurer}${s.policy_no ? ` · policy ${s.policy_no}` : ''}` : html`<b style="color:var(--crit)">Not insured.</b> ${s.no_insurance_reason}`)}
          ${when(s.expected_on, () => row('Expected', fmtDate(s.expected_on)))}${row('Dispatched by', `${s.dispatcher || ''} · ${fmtDateTime(s.dispatched_at)}`)}
          ${when(s.pack_photo, () => row('Packing photo', html`<a href="/orders/${o.id}/file/packing" target="_blank" rel="noopener">Open</a>`))}${when(s.ship_note, () => row('Note', s.ship_note))}</dl>`
        : d.block ? html`<p class="small muted" style="margin:8px 0 0">${d.block}</p>`
        : d.can.make ? html`<form data-ajax data-wide action="/orders/${o.id}/dispatch" style="margin-top:10px">
            <div class="grid grid-3">
              ${field('Going by', html`<select class="input" name="mode" required>${opt(SHIP_MODES, 'courier')}</select>`)}
              ${field('Courier or CHA', html`<input class="input" name="carrier" list="carriers" placeholder="DTDC" autocomplete="off"><datalist id="carriers">${d.carriers.map((c) => html`<option value="${c}"></option>`)}</datalist>`)}
              ${field('Tracking number', html`<input class="input" name="trackingNo" placeholder="Consignment or airway bill number" autocomplete="off">`)}
              ${field('Invoice number', html`<input class="input" name="invoiceNo" required autocomplete="off">`)}
              ${field('Packages', html`<input class="input" type="number" name="packages" min="1" step="1" value="1">`)}
              ${field('Expected to reach on', html`<input class="input" type="date" name="expectedOn" min="${today}">`)}
            </div>
            <div class="grid grid-3" style="margin-top:4px">
              ${field('Insurance', html`<select class="input" name="insured"><option value="yes">Insured</option><option value="no">Going without insurance</option></select>`)}
              ${field('Insured for (₹)', html`<input class="input" type="number" name="insuredValue" min="0" step="any" value="${Math.round(o.value)}">`)}
              ${field('Insurance company', html`<input class="input" name="insurer" placeholder="Insurer, or the courier" autocomplete="off">`)}
              ${field('Policy or certificate number', html`<input class="input" name="policyNo" autocomplete="off">`, 'If there is one')}
              ${field('Tracking link', html`<input class="input" type="url" name="trackingUrl" placeholder="https://">`, 'If the courier gives one')}
              ${field('Packing photo', html`<input class="input" type="file" name="photo" accept="image/*" data-shrink="1600" style="padding:7px">`, 'Optional')}
            </div>
            ${field('If going without insurance, why', html`<input class="input" name="noInsuranceReason" placeholder="Leave empty when insured">`)}
            ${field('Note', html`<input class="input" name="note" placeholder="Anything Support or the salesperson should know (optional)">`)}
            <div class="row" style="gap:10px;margin-top:10px;align-items:center"><button class="btn btn-primary" type="submit">Dispatch the order</button><span class="xs muted">The customer, Support and the salesperson are told at once.</span></div></form>`
        : html`<p class="small muted" style="margin:8px 0 0">Ready to go. Production enters the dispatch.</p>`}
    </section>

    ${when(s.dispatched_at, () => html`
    <section class="card" id="shipment"><div class="card-head"><h2>Shipment status</h2>${pill(SHIP_STATUS[s.ship_status] || 'In transit', s.ship_status === 'delivered' ? 'good' : s.ship_status === 'held' || s.ship_status === 'returned' ? 'crit' : 'accent')}</div>
      <ul class="list" style="margin-top:6px">${d.updates.map((u) => html`<li><span style="flex:1"><b style="font-size:13px">${u.status === 'dispatched' ? 'Dispatched' : SHIP_STATUS[u.status] || u.status}</b>${u.note ? html` <span class="small muted">· ${u.note}</span>` : ''}</span><span class="xs muted">${u.by || ''} · ${fmtDateTime(u.at)}</span></li>`)}</ul>
      ${when(d.can.ship && open, () => html`<form class="row" data-post="/orders/${o.id}/ship" style="gap:8px;margin-top:10px;flex-wrap:wrap"><select class="input" name="status" required style="max-width:210px">${opt(SHIP_STATUS, 'out_for_delivery')}</select><input class="input" name="note" placeholder="Note (needed when held up or coming back)" style="flex:1;min-width:200px"><button class="btn" type="submit">Record and tell the customer</button></form>`)}
    </section>

    <section class="card" id="implementation"><div class="card-head"><h2>Implementation</h2>${s.impl_planned_at ? pill(`Planned for ${fmtDate(s.impl_on)}`, 'good') : pill('To be planned with the customer', 'warn')}</div>
      ${when(s.impl_planned_at, () => html`<dl class="dl dl-grid" style="margin-top:8px">${row('Date', fmtDate(s.impl_on))}${row('Where', IMPL_MODES[s.impl_mode] || s.impl_mode)}${row('From Support', s.impl_name || '—')}${when(s.impl_note, () => row('Note', s.impl_note))}${row('Planned by', `${s.impl_planner || ''} · ${fmtDateTime(s.impl_planned_at)}`)}</dl>`)}
      ${when(d.can.plan, () => html`${when(s.impl_planned_at, () => html`<p class="xs muted" style="margin:10px 0 0">Changed the date with the customer? Enter the new plan.</p>`)}<form data-post="/orders/${o.id}/implementation" style="margin-top:8px"><div class="grid grid-3">
          ${field('Date agreed with the customer', html`<input class="input" type="date" name="on" required min="${today}" value="${s.impl_on && s.impl_on >= today ? s.impl_on : ''}">`)}
          ${field('Where', html`<select class="input" name="mode" required>${opt(IMPL_MODES, s.impl_mode || 'onsite')}</select>`)}
          ${field('Who from Support', html`<select class="input" name="personId" required><option value="">Choose</option>${d.support.map((p) => html`<option value="${p.id}" ${when(p.id === s.impl_person, 'selected')}>${p.name}</option>`)}</select>`)}</div>
          <div class="row" style="gap:8px;margin-top:4px"><input class="input" name="note" value="${s.impl_note}" placeholder="What was agreed (optional)" style="flex:1"><button class="btn ${s.impl_planned_at ? '' : 'btn-primary'}" type="submit">${s.impl_planned_at ? 'Change the plan' : 'Save the plan'}</button></div></form>`)}
    </section>

    <section class="card" id="delivery"><div class="card-head"><h2>Delivery</h2>${s.delivered_at ? pill('Delivered · order closed', 'good') : pill('Not confirmed yet', 'ink')}</div>
      ${s.delivered_at ? html`<dl class="dl dl-grid" style="margin-top:8px">${row('Delivered on', fmtDate(s.delivered_at))}${row('Received by', s.received_by)}${row('Confirmed by', s.deliverer || '')}${when(s.delivery_note, () => row('Note', s.delivery_note))}${when(s.delivery_photo, () => row('Proof of delivery', html`<a href="/orders/${o.id}/file/delivery" target="_blank" rel="noopener">Open</a>`))}</dl>
          ${when(o.balance > 0.5 && !s.pay_verified_at, () => html`<div style="margin-top:10px">${notice('warn', html`<b>${inr(o.balance)} is still to be collected</b> on this order.`)}</div>`)}`
        : d.can.make ? html`<form data-ajax data-wide action="/orders/${o.id}/delivered" style="margin-top:8px"><div class="grid grid-3">
            ${field('Received by (at the customer)', html`<input class="input" name="receivedBy" required maxlength="80">`)}
            ${field('Delivered on', html`<input class="input" type="date" name="on" value="${today}" max="${today}">`)}
            ${field('Proof of delivery', html`<input class="input" type="file" name="photo" accept="image/*,application/pdf" data-shrink="1600" style="padding:7px">`, 'Optional')}</div>
            <div class="row" style="gap:8px;margin-top:4px"><input class="input" name="note" placeholder="Note (optional)" style="flex:1"><button class="btn btn-primary" type="submit">Confirm delivery and close the order</button></div></form>`
        : html`<p class="small muted" style="margin:8px 0 0">Production confirms the delivery, and that closes the order.</p>`}
    </section>`)}`;
}
