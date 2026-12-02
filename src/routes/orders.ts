// Orders, and the payments that create them.
import type { App } from '../app.ts';
import { Router, htmlResponse, HttpError } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import * as os from '../modules/orders/service.ts';
import { ordersPage, paymentsPage, uploadModal, claimModal, orderPage } from '../ui/pages/orders.ts';
import { done, fail, view, user, str, num } from './helpers.ts';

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
  r.get('/orders/payments/:id/claim', (ctx) => { const u = see(ctx); if (!os.canClaim(app, u)) throw new HttpError(403, 'Payments are claimed by the sales team.'); const p = os.getPayment(app, ctx.params.id); if (!p) throw new HttpError(404, 'That payment is not on record.'); return htmlResponse(claimModal(p, os.claimableDeals(app, u, p.payer || p.description))); });
  r.post('/orders/payments/:id/claim', (ctx) => attempt(ctx, async (b) => {
    const out = os.claimPayment(app, user(ctx), ctx.params.id, { dealId: str(b, 'dealId'), amount: num(b, 'amount') ?? undefined, note: str(b, 'note') }); await out.pending;
    return { redirect: `/orders/${out.order.id}`, toast: { title: out.created ? `Order ${out.order.id} created` : 'Payment claimed', body: out.created ? 'The customer has been told, and Production and Support can see it.' : `Added to order ${out.order.id}.`, kind: 'success' }, confetti: out.created };
  }));
  r.post('/orders/payments/:id/ignore', (ctx) => attempt(ctx, (b) => { os.ignorePayment(app, user(ctx), ctx.params.id, str(b, 'reason')); return { reload: true, toast: { title: 'Set aside', kind: 'info' } }; }));
  r.post('/orders/payments/:id/restore', (ctx) => attempt(ctx, () => { os.restorePayment(app, user(ctx), ctx.params.id); return { reload: true }; }));
  r.post('/orders/claims/:id/undo', (ctx) => attempt(ctx, (b) => { os.undoClaim(app, user(ctx), ctx.params.id, str(b, 'reason')); return { reload: true, toast: { title: 'Claim undone', body: 'The money is back in the list to be claimed.', kind: 'info' } }; }));

  r.get('/orders/:id', (ctx) => {
    const u = see(ctx); const o = os.requireOrder(app, u, ctx.params.id);
    return htmlResponse(orderPage(view(ctx), { o, lines: os.orderLines(app, o.id), claims: os.orderClaims(app, o.id), messages: os.orderMessages(app, o.id), jobs: os.orderJobs(app, o.id), canUndo: os.canUpload(app, u), canAct: os.canClaim(app, u) || isExecutive(u) }));
  });
  r.post('/orders/:id/welcome-call', (ctx) => attempt(ctx, (b) => { const u = see(ctx); const o = os.requireOrder(app, u, ctx.params.id); if (!os.canClaim(app, u)) throw new HttpError(403, 'The welcome call is made by the sales team.'); os.welcomeCallDone(app, u, o, str(b, 'note')); return { reload: true, toast: { title: 'Welcome call recorded', kind: 'success' } }; }));
  r.post('/orders/:id/messages/:mid/sent', (ctx) => attempt(ctx, () => { const u = see(ctx); const o = os.requireOrder(app, u, ctx.params.id); os.markSentByHand(app, u, o, ctx.params.mid); return { reload: true }; }));
}
