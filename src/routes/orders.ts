// Orders, and the payments that create them.
import type { App } from '../app.ts';
import { Router, htmlResponse, redirect, HttpError } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import * as os from '../modules/orders/service.ts';
import { ordersPage, paymentsPage, uploadModal, claimPage, orderPage } from '../ui/pages/orders.ts';
import { estimateDocument } from '../ui/pages/estimates.ts';
import { requireEstimate, estimateItems, estimateSettings } from '../modules/sales/estimates.ts';
import { done, fail, view, user, str, num } from './helpers.ts';
import { making, canMake } from '../modules/orders/making.ts';
import { orderBom, listItems, canSeeSupply } from '../modules/orders/supply.ts';
import * as dp from '../modules/orders/dispatch.ts';

export function register(r: Router<Employee>, app: App): void {
  const see = (ctx: Parameters<Parameters<typeof r.get>[1]>[0]): Employee => { const u = user(ctx); if (!os.canSeeOrders(app, u)) throw new HttpError(403, 'Orders are open to Sales, Production, Support and Accounts.'); return u; };
  const attempt = async (ctx: Parameters<Parameters<typeof r.get>[1]>[0], fn: (b: Record<string, unknown>) => Parameters<typeof done>[1] | Promise<Parameters<typeof done>[1]>) => { try { return done(ctx, await fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  let lastUpload: { by: string; result: os.UploadResult } | null = null;

  r.get('/orders', (ctx) => { const u = see(ctx); const q = (ctx.query.get('q') || '').trim(); return htmlResponse(ordersPage(view(ctx), { orders: os.listOrders(app, u, { q }), q, mode: ctx.query.get('mode') === 'list' ? 'list' : 'board', pay: os.paymentTotals(app), canClaim: os.canClaim(app, u) })); });
  r.get('/orders/payments', (ctx) => {
    const u = see(ctx); const tab = ['open', 'claimed', 'ignored', 'all'].includes(ctx.query.get('tab') || '') ? ctx.query.get('tab')! : 'open'; const q = (ctx.query.get('q') || '').trim();
    const result = ctx.query.get('uploaded') && lastUpload?.by === u.id ? lastUpload.result : null;
    return htmlResponse(paymentsPage(view(ctx), { payments: os.listPayments(app, { status: tab as 'open', q }), tab, q, pay: os.paymentTotals(app), canUpload: os.canUpload(app, u), canClaim: os.canClaim(app, u), result }));
  });
  r.get('/orders/payments/upload', (ctx) => { if (!os.canUpload(app, user(ctx))) throw new HttpError(403, 'Only Accounts can upload the payments sheet.'); return htmlResponse(uploadModal()); });
  r.post('/orders/payments/upload', (ctx) => attempt(ctx, (b) => {
    const data = str(b, 'file'); if (!data) throw new HttpError(400, 'Choose the file to upload.');
    const result = os.uploadPayments(app, user(ctx), str(b, 'fileName') || 'payments.xlsx', Buffer.from(data.includes(',') ? data.slice(data.indexOf(',') + 1) : data, 'base64'));
    lastUpload = { by: user(ctx).id, result }; return { redirect: '/orders/payments?uploaded=1' };
  }));
  r.get('/orders/payments/:id/claim', (ctx) => {
    const u = see(ctx); if (!os.canClaim(app, u)) throw new HttpError(403, 'Payments are claimed by the sales team.'); const p = os.getPayment(app, ctx.params.id); if (!p) throw new HttpError(404, 'That payment is not on record.');
    if (p.status === 'ignored' || p.left <= 0) return redirect('/orders/payments');
    const customers = os.claimCustomers(app, u, p.payer || p.description); const likely = customers.filter((c) => c.likely);
    // With one clear match the customer is chosen already; the salesperson can still change it.
    const customerId = ctx.query.get('customer') ?? (likely.length === 1 ? likely[0].id : customers.length === 1 ? customers[0].id : '');
    const estimates = customerId ? os.unpaidEstimates(app, u, customerId) : []; const at = Math.max(0, estimates.findIndex((e) => e.id === ctx.query.get('est'))); const cur = estimates[at];
    const doc = cur ? estimateDocument(requireEstimate(app, cur.id), estimateItems(app, cur.id), estimateSettings(app), `/estimates/${cur.id}/img`) : null;
    return htmlResponse(claimPage(view(ctx), { p, customers, customerId, estimates, at, doc }));
  });
  r.post('/orders/payments/:id/claim', (ctx) => attempt(ctx, async (b) => {
    const out = os.claimPayment(app, user(ctx), ctx.params.id, { estimateId: str(b, 'estimateId'), amount: num(b, 'amount') ?? undefined, note: str(b, 'note'), confirmed: b.confirmed === true || b.confirmed === 'on' || b.confirmed === 'true' }); await out.pending;
    return { redirect: `/orders/${out.order.id}`, toast: { title: out.created ? `Order ${out.order.id} created` : 'Payment claimed', body: out.created ? 'The customer has been told, and Production and Support can see it.' : `Added to order ${out.order.id}.`, kind: 'success' }, confetti: out.created };
  }));
  r.post('/orders/payments/:id/ignore', (ctx) => attempt(ctx, (b) => { os.ignorePayment(app, user(ctx), ctx.params.id, str(b, 'reason')); return { reload: true, toast: { title: 'Set aside', kind: 'info' } }; }));
  r.post('/orders/payments/:id/restore', (ctx) => attempt(ctx, () => { os.restorePayment(app, user(ctx), ctx.params.id); return { reload: true }; }));
  r.post('/orders/claims/:id/undo', (ctx) => attempt(ctx, (b) => { os.undoClaim(app, user(ctx), ctx.params.id, str(b, 'reason')); return { reload: true, toast: { title: 'Claim undone', body: 'The money is back in the list to be claimed.', kind: 'info' } }; }));

  r.get('/orders/:id', (ctx) => {
    const u = see(ctx); const o = os.requireOrder(app, u, ctx.params.id);
    return htmlResponse(orderPage(view(ctx), { o, lines: os.orderLines(app, o.id), claims: os.orderClaims(app, o.id), messages: os.orderMessages(app, o.id), jobs: os.orderJobs(app, o.id), canUndo: os.canUpload(app, u), canAct: os.canClaim(app, u) || isExecutive(u), m: making(app, o.id), bom: orderBom(app, o.id), items: listItems(app).map((i) => ({ id: i.id, name: i.name, unit: i.unit })), canMake: canMake(app, u), canSupply: canSeeSupply(app, u), trackUrl: `/t/${os.trackToken(app, o.id)}`,
      closing: { s: dp.shipping(app, o.id), updates: dp.shipUpdates(app, o.id), block: dp.dispatchBlock(app, o), support: dp.supportPeople(app), carriers: dp.carriers(app), can: { confirm: dp.canConfirmPay(app, u, o), verify: dp.canVerify(app, u), override: dp.canOverride(app, u), make: canMake(app, u), ship: dp.canShipNote(app, u, o), plan: dp.canPlan(app, u) } } }));
  });
  r.post('/orders/:id/welcome-call', (ctx) => attempt(ctx, (b) => { const u = see(ctx); const o = os.requireOrder(app, u, ctx.params.id); if (!os.canClaim(app, u)) throw new HttpError(403, 'The welcome call is made by the sales team.'); os.welcomeCallDone(app, u, o, str(b, 'note')); return { reload: true, toast: { title: 'Welcome call recorded', kind: 'success' } }; }));
  r.post('/orders/:id/messages/:mid/sent', (ctx) => attempt(ctx, () => { const u = see(ctx); const o = os.requireOrder(app, u, ctx.params.id); os.markSentByHand(app, u, o, ctx.params.mid); return { reload: true }; }));
}
