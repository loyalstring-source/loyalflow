// Orders: the board everyone works from, the payments Accounts uploads and Sales claims, and one page for each order.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { button, pill, field, input, select, empty, avatar, icon, notice } from '../components.ts';
import { fmtDate, fmtDateTime, inr } from '../../lib/time.ts';
import { ESTIMATE_CSS } from './estimates.ts';
import { ORDER_STAGES, STAGE_NAME, handLink, type Order, type OrderLine, type OrderClaim, type OrderMessage, type Payment, type ClaimCustomer, type UnpaidEstimate, type UploadResult, type OrderStage } from '../../modules/orders/service.ts';

const tabs = (on: 'board' | 'payments', open: number): Raw => html`<div class="tabs"><a href="/orders" class="${on === 'board' ? 'active' : ''}">Orders</a><a href="/orders/payments" class="${on === 'payments' ? 'active' : ''}">Payments to claim${when(open, () => html` <span class="tab-count">${open}</span>`)}</a></div>`;
const age = (iso: string): string => { const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000); return d <= 0 ? 'Today' : d === 1 ? '1 day' : `${d} days`; };
const payPill = (o: Order): Raw => (o.balance <= 0 ? pill('Paid in full', 'good') : o.received > 0 ? pill(`${inr(o.balance)} to come`, 'warn') : pill('No payment yet', 'crit'));

export function ordersPage(v: View, d: { orders: Order[]; q: string; mode: string; pay: { open: number; openAmount: number }; canClaim: boolean }): Raw {
  const open = d.orders.filter((o) => o.stage !== 'closed' && o.stage !== 'delivered'); const cols = ORDER_STAGES.filter((s) => s !== 'closed');
  const card = (o: Order): Raw => html`<a class="ob-card" href="/orders/${o.id}"><span class="ob-top"><b>${o.customer}</b><span class="xs muted">${o.id}</span></span><span class="small muted ob-title">${o.deal_title}</span>
    <span class="ob-row"><b class="num">${inr(o.value)}</b>${payPill(o)}</span><span class="ob-row xs muted"><span class="row" style="gap:5px;flex-wrap:nowrap">${avatar(o.owner, o.owner_id)}${o.owner.split(' ')[0]}</span><span>${age(o.created_at)}</span></span>
    ${when(!o.welcome_call_at, () => html`<span class="xs ob-flag">Welcome call not made yet</span>`)}</a>`;
  return page(v, { title: 'Orders', navTab: 'orders', wide: true, subtitle: 'Every order from the day the payment is claimed to the day it is delivered. An order is made when a salesperson claims a payment against an estimate.',
    actions: html`${when(d.canClaim, () => button('Claim a payment', { href: '/orders/payments', kind: 'primary', icon: 'rupee' }))}`,
    body: html`${tabs('board', d.pay.open)}
      <div class="kpis kpis-colour"><div class="kpi kpi-c1"><span class="kpi-label">Orders in hand</span><b class="kpi-value num">${open.length}</b></div><div class="kpi kpi-c2"><span class="kpi-label">Value in hand</span><b class="kpi-value num">${inr(open.reduce((n, o) => n + o.value, 0))}</b></div>
        <div class="kpi kpi-c5"><span class="kpi-label">Still to be paid</span><b class="kpi-value num">${inr(open.reduce((n, o) => n + o.balance, 0))}</b></div><a class="kpi kpi-c4" href="/orders/payments" style="text-decoration:none;color:inherit"><span class="kpi-label">Payments nobody has claimed</span><b class="kpi-value num">${d.pay.open}</b><span class="kpi-sub">${d.pay.open ? inr(d.pay.openAmount) : 'All claimed'}</span></a></div>
      <form class="row ob-bar" method="get" action="/orders"><input class="input" type="search" name="q" value="${d.q}" placeholder="Search customer or order number" style="max-width:320px"><input type="hidden" name="mode" value="${d.mode}"><button class="btn" type="submit">Search</button>
        <span class="seg" style="margin-left:auto"><a class="${d.mode === 'board' ? 'on' : ''}" href="/orders?mode=board${d.q ? `&q=${encodeURIComponent(d.q)}` : ''}">Board</a><a class="${d.mode === 'list' ? 'on' : ''}" href="/orders?mode=list${d.q ? `&q=${encodeURIComponent(d.q)}` : ''}">List</a></span></form>
      ${!d.orders.length ? html`<section class="card">${empty(d.q ? 'No order matches that search.' : 'No orders yet. The first one appears when a salesperson claims a payment against an estimate.', '📦')}</section>`
        : d.mode === 'list' ? html`<section class="card"><div class="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Stage</th><th>Salesperson</th><th class="num">Value</th><th class="num">Received</th><th>Payment</th><th>Placed</th></tr></thead><tbody>
          ${d.orders.map((o) => html`<tr><td><a href="/orders/${o.id}"><b>${o.id}</b></a></td><td>${o.customer}<br><span class="small muted">${o.deal_title}</span></td><td>${pill(STAGE_NAME[o.stage], o.stage === 'delivered' || o.stage === 'closed' ? 'good' : 'accent')}</td><td>${o.owner}</td><td class="num">${inr(o.value)}</td><td class="num">${inr(o.received)}</td><td>${payPill(o)}</td><td>${fmtDate(o.created_at)}</td></tr>`)}</tbody></table></div></section>`
        : html`<div class="ob-board">${cols.map((s) => { const xs = d.orders.filter((o) => o.stage === s); return html`<section class="ob-col"><h2>${STAGE_NAME[s]} <span class="muted">${xs.length}</span></h2>${xs.length ? xs.map(card) : html`<p class="xs muted ob-none">Nothing here</p>`}</section>`; })}</div>`}` });
}

export function paymentsPage(v: View, d: { payments: Payment[]; tab: string; q: string; pay: { open: number; openAmount: number }; canUpload: boolean; canClaim: boolean; result?: UploadResult | null }): Raw {
  const r = d.result;
  return page(v, { title: 'Payments to claim', navTab: 'orders', wide: true, subtitle: 'Accounts uploads the bank\'s list of money received. The bank does not say who paid, so each salesperson claims a payment by choosing the customer and the estimate it is for. The first claim creates the order.',
    actions: html`${when(d.canUpload, () => button('Upload payments sheet', { modal: '/orders/payments/upload', kind: 'primary', icon: 'download' }))}`,
    body: html`${tabs('payments', d.pay.open)}
      ${when(r, () => notice(r!.added ? 'good' : 'accent', html`<b>${r!.added}</b> payment${r!.added === 1 ? '' : 's'} added (${inr(r!.amount)}). ${r!.duplicates ? `${r!.duplicates} already loaded and skipped. ` : ''}${r!.skipped ? `${r!.skipped} line${r!.skipped === 1 ? '' : 's'} left out because no money came in on ${r!.skipped === 1 ? 'it' : 'them'} (money paid out, or no date).` : ''}`))}
      <form class="row ob-bar" method="get" action="/orders/payments"><span class="seg">${[['open', 'To claim'], ['claimed', 'Claimed'], ['ignored', 'Set aside'], ['all', 'All']].map(([k, l]) => html`<a class="${d.tab === k ? 'on' : ''}" href="/orders/payments?tab=${k}">${l}</a>`)}</span>
        <input type="hidden" name="tab" value="${d.tab}"><input class="input" type="search" name="q" value="${d.q}" placeholder="Search payer, reference or description" style="max-width:340px;margin-left:auto"><button class="btn" type="submit">Search</button></form>
      <section class="card">${d.payments.length ? html`<div class="table-wrap"><table><thead><tr><th>Date</th><th>From</th><th>How</th><th>Reference</th><th class="num">Amount</th><th class="num">Left to claim</th><th></th></tr></thead><tbody>
        ${d.payments.map((p) => html`<tr><td style="white-space:nowrap">${fmtDate(p.paid_on)}</td><td><b>${p.payer || 'Not named by the bank'}</b><br><span class="xs muted">${p.description}</span></td><td>${p.mode || '—'}</td><td class="xs">${p.reference || '—'}</td><td class="num"><b>${inr(p.amount)}</b></td>
          <td class="num">${p.status === 'ignored' ? html`<span class="muted">Set aside</span>` : p.left > 0 ? inr(p.left) : pill('Claimed', 'good')}</td>
          <td><span class="row" style="gap:6px;justify-content:flex-end;flex-wrap:nowrap">${when(p.status !== 'ignored' && p.left > 0 && d.canClaim, () => button('Claim', { href: `/orders/payments/${p.id}/claim`, size: 'sm', kind: 'primary' }))}
            ${when(p.status === 'unclaimed' && d.canUpload, () => button('Not a customer payment', { post: `/orders/payments/${p.id}/ignore`, size: 'sm', kind: 'ghost', prompt: 'What is this money? (refund, loan, own transfer...)', promptKey: 'reason' }))}
            ${when(p.status === 'ignored' && d.canUpload, () => html`<span class="xs muted">${p.ignore_reason}</span>${button('Put back', { post: `/orders/payments/${p.id}/restore`, size: 'sm' })}`)}</span></td></tr>`)}</tbody></table></div>`
        : empty(d.tab === 'open' ? 'Nothing is waiting to be claimed.' : 'Nothing here.', '✅')}</section>
      <p class="xs muted">One payment can be shared between deals: claim part of it, and the rest stays here. A deal can take several payments. Accounts can undo a wrong claim from the order.</p>` });
}
export function uploadModal(): Raw {
  return modal({ title: 'Upload payments sheet', body: html`<form class="form" data-ajax action="/orders/payments/upload">
    <p style="margin:0">Choose the bank statement as downloaded from the bank (Excel or CSV). It needs columns for the date, the description and the credit amount, for example <b>Value Date</b>, <b>Description</b> and <b>Credit Amount (INR)</b>.</p>
    ${field('File', html`<input class="input" type="file" name="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required style="padding:8px">`)}
    <p class="small muted" style="margin:0">Only money coming in is taken. Money paid out is left out. A line that was loaded before is skipped, so the same statement can be uploaded again safely.</p>
    <div class="row" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Upload</button></div></form>` });
}
/** Claiming a payment: choose the customer, then scroll through that customer's unpaid estimates with each one shown in full, and claim against the right one. */
export function claimPage(v: View, d: { p: Payment; customers: ClaimCustomer[]; customerId: string; estimates: UnpaidEstimate[]; at: number; doc: Raw | null }): Raw {
  const p = d.p; const cur = d.estimates[d.at]; const many = d.estimates.length > 1; const likely = d.customers.filter((c) => c.likely);
  const link = (i: number): string => `/orders/payments/${p.id}/claim?customer=${encodeURIComponent(d.customerId)}&est=${encodeURIComponent(d.estimates[i].id)}`;
  const amount = cur ? Math.min(p.left, cur.balance) : p.left;
  return page(v, { title: `Claim ${inr(p.left)}`, navTab: 'orders', wide: true, headExtra: ESTIMATE_CSS, subtitle: html`<b>${p.payer || 'Payer not named by the bank'}</b> · ${fmtDate(p.paid_on)} · ${p.mode || 'Bank'}${p.reference ? ` · ${p.reference}` : ''}`,
    actions: button('Back to payments', { href: '/orders/payments' }),
    body: html`<div class="cl"><div class="cl-side">
        <section class="card"><span class="xs muted">From the bank</span><p class="small" style="margin:4px 0 0;word-break:break-word">${p.description || 'No description'}</p></section>
        <section class="card"><h2><span class="cl-n">1</span>Which customer paid this?</h2>
          ${d.customers.length ? html`<form method="get" action="/orders/payments/${p.id}/claim" style="margin-top:8px">${select('customer', d.customers.map((c) => ({ value: c.id, label: `${c.likely ? '★ ' : ''}${c.name} (${c.estimates} unpaid estimate${c.estimates === 1 ? '' : 's'})`, selected: c.id === d.customerId })), { blank: 'Choose the customer', auto: true })}<noscript><button class="btn" type="submit">Show</button></noscript></form>
            <p class="xs muted" style="margin:6px 0 0">${likely.length ? '★ marks a customer whose name looks like the payer.' : 'The bank does not say who paid. Choose the customer you know sent this money.'} Only customers with an unpaid estimate are listed.</p>`
            : notice('warn', 'None of your customers has an unpaid estimate. Make and send the estimate first, then come back to claim.')}</section>
        ${when(d.customerId && !d.estimates.length, () => html`<section class="card">${notice('warn', 'This customer has no unpaid estimate with you.')}</section>`)}
        ${when(cur, () => html`<section class="card"><h2><span class="cl-n">2</span>Which estimate is it for?</h2>
          <form method="get" action="/orders/payments/${p.id}/claim" style="margin-top:8px"><input type="hidden" name="customer" value="${d.customerId}">${select('est', d.estimates.map((e) => ({ value: e.id, label: `${e.number} · ${fmtDate(e.estimate_date)} · ${inr(e.total)}${e.paid ? ` · ${inr(e.balance)} to come` : ''}`, selected: e.id === cur!.id })), { auto: true })}</form>
          <p class="xs muted" style="margin:6px 0 0">${many ? `${d.estimates.length} unpaid estimates. Check the picture on the right and use Next if it is not the one.` : 'This is the customer\'s only unpaid estimate.'}</p></section>
        <section class="card"><h2><span class="cl-n">3</span>Claim</h2>
          <form class="form" data-ajax data-wide action="/orders/payments/${p.id}/claim" style="margin-top:8px"><input type="hidden" name="estimateId" value="${cur!.id}">
            <dl class="cl-dl"><div><dt>Estimate</dt><dd>${cur!.number}</dd></div><div><dt>Total</dt><dd>${inr(cur!.total)}</dd></div>${when(cur!.paid > 0, () => html`<div><dt>Already received</dt><dd>${inr(cur!.paid)}</dd></div>`)}<div><dt>Still to come</dt><dd>${inr(cur!.balance)}</dd></div></dl>
            ${field('Amount of this payment for this estimate (₹)', input('amount', { type: 'number', min: 1, max: p.left, step: 0.01, value: String(amount), required: true }), amount < p.left ? `The payment is ${inr(p.left)}. The rest stays in the list to be claimed for another estimate.` : amount < cur!.balance ? 'This is a part payment. The estimate will still show a balance.' : '')}
            ${field('Note (optional)', input('note', { placeholder: 'Advance, balance, invoice number' }))}
            ${when(many, () => html`<label class="cl-ok"><input type="checkbox" name="confirmed" required> <span>Yes, <b>${cur!.number}</b> (${inr(cur!.total)}) is the estimate this customer paid for.</span></label>`)}
            <button class="btn btn-primary" type="submit" style="width:100%">Claim for ${cur!.number}</button>
            <p class="xs muted" style="margin:0">${cur!.deal_stage === 'won' ? '' : 'The deal is still open: claiming marks it as won. '}The first claim creates the order and tells the customer.</p></form></section>`)}
      </div>
      <div class="cl-main">${cur ? html`<div class="cl-nav">${d.at > 0 ? html`<a class="btn" href="${link(d.at - 1)}">‹ Previous estimate</a>` : html`<span class="btn" aria-disabled="true" style="opacity:.4">‹ Previous estimate</span>`}<b>${cur.number} · estimate ${d.at + 1} of ${d.estimates.length}</b>${d.at < d.estimates.length - 1 ? html`<a class="btn" href="${link(d.at + 1)}">Next estimate ›</a>` : html`<span class="btn" aria-disabled="true" style="opacity:.4">Next estimate ›</span>`}</div>
          <div class="cl-doc">${d.doc}</div>`
        : html`<section class="card cl-empty">${empty(d.customers.length ? 'Choose the customer to see their unpaid estimates here.' : 'Nothing to show yet.', '🧾')}</section>`}</div></div>` });
}

const STEPS: [number, string][] = [[1, 'Deal closed'], [2, 'Payment received'], [3, 'Payment claimed'], [4, 'Order placed, customer told'], [5, 'With Production and Support'], [6, 'Order BOM'], [7, 'Stock checked'], [8, 'Production started'], [9, 'Design approved by customer'], [10, 'Manufacturing'], [11, 'Full payment verified'], [12, 'Dispatched with insurance'], [13, 'Shipment status sent'], [14, 'Implementation planned'], [15, 'Delivery confirmed']];
const RANK: Record<OrderStage, number> = { placed: 0, design: 1, production: 2, ready: 3, dispatched: 4, delivered: 5, closed: 6 };
export function orderPage(v: View, d: { o: Order; lines: OrderLine[]; claims: OrderClaim[]; messages: OrderMessage[]; jobs: { id: string; product: string; qty: number; stage: string; promised_date: string | null }[]; canUndo: boolean; canAct: boolean }): Raw {
  const o = d.o; const rk = RANK[o.stage]; const told = d.messages.some((m) => m.status === 'sent');
  const done = (n: number): boolean => n <= 3 || n === 5 || (n === 4 && !!o.welcome_call_at && told) || (n === 8 && rk >= 2) || (n === 10 && rk >= 3) || (n === 12 && rk >= 4) || (n === 15 && rk >= 5);
  const now = STEPS.find(([n]) => !done(n))?.[0] ?? 16;
  const msgTone = (m: OrderMessage): Raw => (m.status === 'sent' ? pill('Sent', 'good') : m.status === 'to_send' ? pill('To be sent', 'warn') : m.status === 'no_address' ? pill('No address', 'ink') : pill('Failed', 'crit'));
  return page(v, { title: `${o.customer}`, navTab: 'orders', wide: true, subtitle: html`Order ${o.id} · ${pill(STAGE_NAME[o.stage], 'accent')} ${payPill(o)} · ${o.estimate_number ? html`<a href="/estimates/${o.estimate_id}">Estimate ${o.estimate_number}</a> · ` : ''}${o.deal_title} · placed ${fmtDate(o.created_at)}`,
    actions: html`${button('All orders', { href: '/orders' })}<a class="btn" href="/deals/${o.deal_id}">Open the deal</a>`,
    body: html`<section class="card"><div class="os">${STEPS.map(([n, l]) => html`<div class="os-step ${done(n) ? 'os-done' : n === now ? 'os-now' : ''}"><span class="os-n">${done(n) ? icon('check', 13) : n}</span><span class="os-l">${l}</span></div>`)}</div>
        <p class="xs muted" style="margin:10px 0 0">Steps 6, 7, 9, 11, 13 and 14 are entered on this page in the next releases. Production, dispatch and delivery already follow the production jobs below.</p></section>
      <div class="cols"><div class="col-main">
        ${when(!o.welcome_call_at, () => html`<section class="card ob-call"><div class="card-head"><h2>Welcome call</h2>${pill('Not made yet', 'warn')}</div><p style="margin:6px 0 10px">Call <b>${o.contact_name || o.customer}</b>${o.phone ? html` on <a href="tel:${o.phone}"><b>${o.phone}</b></a>` : html` (no phone number on the customer)`} to welcome them and confirm the order.</p>
          ${when(d.canAct, () => html`<form class="row" data-post="/orders/${o.id}/welcome-call" style="gap:8px"><input class="input" name="note" placeholder="Anything the customer said (optional)" style="flex:1;min-width:220px"><button class="btn btn-primary" type="submit">Welcome call done</button></form>`)}</section>`)}
        <section class="card"><div class="card-head"><h2>What was ordered</h2><span class="small muted">${d.lines.length} line${d.lines.length === 1 ? '' : 's'}</span></div><div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Quantity</th><th class="num">Rate</th></tr></thead><tbody>${d.lines.map((l) => html`<tr><td><b>${l.name}</b></td><td class="num">${l.qty} ${l.unit}</td><td class="num">${l.price ? inr(l.price) : '—'}</td></tr>`)}</tbody></table></div></section>
        <section class="card"><div class="card-head"><h2>Payments</h2><span class="small muted">${inr(o.received)} received of ${inr(o.value)}${o.balance > 0 ? ` · ${inr(o.balance)} to come` : ''}</span></div>
          <div class="hm-bigbar" style="margin:8px 0 10px"><i style="width:${o.value ? Math.min(100, (o.received / o.value) * 100).toFixed(1) : 0}%"></i></div>
          <div class="table-wrap"><table><thead><tr><th>Paid on</th><th>From</th><th>How</th><th class="num">Amount</th><th>Claimed by</th><th></th></tr></thead><tbody>${d.claims.map((c) => html`<tr class="${c.undone_at ? 'ob-undone' : ''}"><td>${fmtDate(c.paid_on)}</td><td>${c.payer || '—'}<br><span class="xs muted">${c.estimate_number ? `Estimate ${c.estimate_number} · ` : ''}${c.reference}${c.note ? ` · ${c.note}` : ''}</span></td><td>${c.mode || '—'}</td><td class="num"><b>${inr(c.amount)}</b></td><td>${c.by}<br><span class="xs muted">${fmtDate(c.claimed_at)}</span></td>
            <td>${c.undone_at ? html`<span class="xs muted">Undone: ${c.undo_reason}</span>` : when(d.canUndo, () => button('Undo', { post: `/orders/claims/${c.id}/undo`, size: 'sm', kind: 'ghost', prompt: 'Why is this claim wrong?', promptKey: 'reason' }))}</td></tr>`)}</tbody></table></div>
          ${when(o.balance > 0, () => html`<p class="small" style="margin:10px 0 0"><a href="/orders/payments">Claim another payment for this order</a></p>`)}</section>
        <section class="card"><div class="card-head"><h2>Production</h2><a class="small" href="/production">Open production</a></div>${d.jobs.length ? html`<ul class="list" style="margin-top:6px">${d.jobs.map((j) => html`<li><a href="/work-orders/${j.id}" style="flex:1;color:inherit"><b style="font-size:13px">${j.product}</b> <span class="small muted">× ${j.qty} · ${j.id}${j.promised_date ? ` · promised ${fmtDate(j.promised_date)}` : ''}</span></a>${pill(j.stage.replace('_', ' '), 'accent')}</li>`)}</ul>` : html`<p class="small muted" style="margin-top:8px">No production job is linked yet. Production adds it from the Production board.</p>`}</section>
      </div><div class="col-side">
        <section class="card"><h2>Customer</h2><dl class="dl" style="margin-top:6px"><dt>Name</dt><dd><a href="/customers/${o.customer_id}">${o.customer}</a></dd><dt>Contact</dt><dd>${o.contact_name || '—'}</dd><dt>Phone</dt><dd>${o.phone || '—'}</dd><dt>Email</dt><dd>${o.email || '—'}</dd><dt>City</dt><dd>${o.city || '—'}</dd><dt>Salesperson</dt><dd>${o.owner}</dd>
          ${when(o.welcome_call_at, () => html`<dt>Welcome call</dt><dd>${o.caller || ''} · ${fmtDateTime(o.welcome_call_at)}</dd>`)}${when(o.notes, () => html`<dt>Note</dt><dd>${o.notes}</dd>`)}</dl></section>
        <section class="card"><h2>Messages to the customer</h2>${d.messages.length ? html`<ul class="ob-msgs">${d.messages.map((m) => html`<li><span class="row" style="justify-content:space-between;gap:8px"><b style="font-size:13px">${m.channel === 'email' ? 'Email' : 'WhatsApp'}: order placed</b>${msgTone(m)}</span><span class="xs muted">${m.to_addr || ''}${m.sent_at ? ` · ${fmtDateTime(m.sent_at)}` : ''}</span>
            ${when(m.detail && m.status !== 'sent', () => html`<span class="xs muted">${m.detail}</span>`)}
            ${when(m.channel === 'whatsapp' && (m.status === 'to_send' || m.status === 'failed') && m.to_addr && d.canAct, () => html`<span class="row" style="gap:6px;margin-top:4px"><a class="btn btn-sm btn-primary" href="${handLink(m)}" target="_blank" rel="noopener">Open WhatsApp to send</a>${button('I have sent it', { post: `/orders/${o.id}/messages/${m.id}/sent`, size: 'sm' })}</span>`)}</li>`)}</ul>` : html`<p class="small muted" style="margin-top:8px">Nothing has been sent yet.</p>`}</section>
      </div></div>` });
}
