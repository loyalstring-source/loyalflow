// Stock, BOM, vendors and purchases; the production steps on an order; and the customer's design approval page.
import type { App } from '../app.ts';
import { Router, htmlResponse, redirect, HttpError, type Response } from '../lib/http.ts';
import type { Employee } from '../modules/people/model.ts';
import { isExecutive } from '../lib/scope.ts';
import { localDateString } from '../lib/time.ts';
import * as sp from '../modules/orders/supply.ts';
import * as mk from '../modules/orders/making.ts';
import * as dp from '../modules/orders/dispatch.ts';
import { requireOrder, orderByTrackToken, orderLines } from '../modules/orders/service.ts';
import { decideTask } from '../modules/tasks/service.ts';
import { isAccounts, PAY_MODES } from '../modules/money/service.ts';
import { listProducts, estimateSettings } from '../modules/sales/estimates.ts';
import { stockPage, itemModal, adjustModal, movesModal, needsPage, bomProductsPage, bomPage, vendorsPage, vendorModal, purchasesPage, purchaseFormPage, purchasePage, poPrintPage } from '../ui/pages/supply.ts';
import { designPublicPage, trackPublicPage } from '../ui/pages/orders.ts';
import { done, fail, view, user, str, num } from './helpers.ts';

type Ctx = Parameters<Parameters<Router<Employee>['get']>[1]>[0];
const arr = (b: Record<string, unknown>, k: string): string[] => { const v = b[k] ?? b[`${k}[]`]; return Array.isArray(v) ? v.map((x) => String(x ?? '')) : v == null || v === '' ? [] : [String(v)]; };
const linesOf = (b: Record<string, unknown>): sp.LineInput[] => { const item = arr(b, 'item'), name = arr(b, 'name'), qty = arr(b, 'qty'), rate = arr(b, 'rate'); return qty.map((x, i) => ({ itemId: item[i] || undefined, name: name[i] || '', qty: Number(x) || 0, rate: Number(rate[i]) || 0 })).filter((l) => l.qty > 0 && (l.itemId || l.name.trim())); };

export function registerPublic(r: Router<Employee>, app: App): void {
  const quiet = (res: Response): Response => { res.headers = { ...res.headers, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' }; return res; };
  const show = (token: string, msg: { ok?: string; error?: string } = {}, status = 200): Response => { const o = mk.orderByDesignToken(app, token); return quiet(htmlResponse(designPublicPage(o ? { o, m: mk.making(app, o.id), token, seller: estimateSettings(app).sellerName } : null, msg), o ? status : 404)); };
  r.get('/d/:token', (ctx) => show(ctx.params.token));
  // The customer's tracking page: where the order stands. No login; the link is private to the customer.
  r.get('/t/:token', (ctx) => { const o = orderByTrackToken(app, ctx.params.token); if (!o) return quiet(htmlResponse(trackPublicPage(null), 404)); const m = mk.making(app, o.id); return quiet(htmlResponse(trackPublicPage({ o, lines: orderLines(app, o.id), m, s: dp.shipping(app, o.id), seller: estimateSettings(app).sellerName, designLink: m.design_token ? `/d/${m.design_token}` : '' }))); });
  r.get('/d/:token/file', (ctx) => { const o = mk.orderByDesignToken(app, ctx.params.token); const f = o ? mk.designFile(app, o.id) : null; if (!f) return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' }; return quiet({ status: 200, headers: { 'content-type': f.type, 'content-disposition': `inline; filename="${f.name.replace(/"/g, '')}"`, 'x-content-type-options': 'nosniff' }, body: f.body }); });
  r.post('/d/:token', async (ctx) => {
    const o = mk.orderByDesignToken(app, ctx.params.token); if (!o) return show(ctx.params.token); const b = await ctx.body(); const decision = str(b, 'decision');
    if (decision !== 'approved' && decision !== 'changes') return show(ctx.params.token, { error: 'Please choose Approve or Ask for changes.' }, 400);
    try { await mk.decideDesign(app, o, decision, str(b, 'by'), str(b, 'note')); } catch (e) { if (!(e instanceof HttpError)) throw e; return show(ctx.params.token, { error: e.message }, 400); }
    return show(ctx.params.token, { ok: decision === 'approved' ? 'Thank you. The design is approved and we will start work.' : 'Thank you. We have your changes and will send a new design.' });
  });
}

export function register(r: Router<Employee>, app: App): void {
  const see = (ctx: Ctx): Employee => { const u = user(ctx); if (!sp.canSeeSupply(app, u)) throw new HttpError(403, 'Stock and purchases are open to Production and Accounts.'); return u; };
  const attempt = async (ctx: Ctx, fn: (b: Record<string, unknown>) => Parameters<typeof done>[1] | Promise<Parameters<typeof done>[1]>) => { try { return done(ctx, await fn(await ctx.body())); } catch (e) { if (e instanceof HttpError) return fail(ctx, e.status, e.message); throw e; } };
  const products = () => listProducts(app, { activeOnly: true }).map((p) => ({ id: p.id, name: p.name }));

  // ----- stock and BOM -----
  r.get('/stock', (ctx) => { const u = see(ctx); return htmlResponse(stockPage(view(ctx), { items: sp.listItems(app), canEdit: sp.canKeepStock(app, u) })); });
  r.get('/stock/new', (ctx) => { see(ctx); return htmlResponse(itemModal(null, products())); });
  r.get('/stock/needs', (ctx) => { const u = see(ctx); return htmlResponse(needsPage(view(ctx), { ...sp.consolidated(app), canAsk: sp.canKeepStock(app, u) || sp.canBuy(app, u) })); });
  r.post('/stock/needs/ask', (ctx) => attempt(ctx, (b) => { const item = arr(b, 'item'), qty = arr(b, 'qty'); const p = sp.askToBuy(app, user(ctx), { lines: item.map((id, i) => ({ itemId: id, qty: Number(qty[i]) || 0 })), reason: 'Short for open orders' }); return { redirect: `/purchases/${p.id}`, toast: { title: 'Accounts has been asked', body: 'They add the vendor and rates and send it for approval.', kind: 'success' } }; }));
  r.get('/stock/bom', (ctx) => { see(ctx); return htmlResponse(bomProductsPage(view(ctx), { products: sp.bomProducts(app) })); });
  r.get('/stock/bom/:pid', (ctx) => { const u = see(ctx); const p = products().find((x) => x.id === ctx.params.pid); if (!p) throw new HttpError(404, 'That product is not in the catalogue.'); return htmlResponse(bomPage(view(ctx), { product: p, lines: sp.productBom(app, p.id), items: sp.listItems(app), canEdit: sp.canKeepStock(app, u) })); });
  r.post('/stock/bom/:pid', (ctx) => attempt(ctx, (b) => { sp.setBomLine(app, user(ctx), ctx.params.pid, str(b, 'itemId'), num(b, 'qty') ?? 0); return { reload: true }; }));
  r.post('/stock', (ctx) => attempt(ctx, (b) => { const i = sp.saveItem(app, user(ctx), null, { name: str(b, 'name'), unit: str(b, 'unit'), kind: str(b, 'kind'), productId: str(b, 'productId'), reorderLevel: num(b, 'reorderLevel') ?? 0, notes: str(b, 'notes'), opening: num(b, 'opening') ?? 0 }); return { reload: true, toast: { title: `${i.name} added`, kind: 'success' } }; }));
  r.get('/stock/:id', (ctx) => { see(ctx); const i = sp.getItem(app, ctx.params.id); if (!i) throw new HttpError(404, 'That item is not in the stock list.'); return htmlResponse(movesModal(i, sp.itemMoves(app, i.id))); });
  r.get('/stock/:id/edit', (ctx) => { see(ctx); const i = sp.getItem(app, ctx.params.id); if (!i) throw new HttpError(404, 'That item is not in the stock list.'); return htmlResponse(itemModal(i, products())); });
  r.get('/stock/:id/adjust', (ctx) => { see(ctx); const i = sp.getItem(app, ctx.params.id); if (!i) throw new HttpError(404, 'That item is not in the stock list.'); return htmlResponse(adjustModal(i)); });
  r.post('/stock/:id', (ctx) => attempt(ctx, (b) => { sp.saveItem(app, user(ctx), ctx.params.id, { name: str(b, 'name'), unit: str(b, 'unit'), kind: str(b, 'kind'), productId: str(b, 'productId'), reorderLevel: num(b, 'reorderLevel') ?? 0, notes: str(b, 'notes') }); return { reload: true, toast: { title: 'Saved', kind: 'success' } }; }));
  r.post('/stock/:id/adjust', (ctx) => attempt(ctx, (b) => { sp.adjustStock(app, user(ctx), ctx.params.id, { counted: num(b, 'counted') ?? undefined, note: str(b, 'note') }); return { reload: true, toast: { title: 'Stock updated', kind: 'success' } }; }));

  // ----- vendors -----
  r.get('/vendors', (ctx) => { const u = see(ctx); return htmlResponse(vendorsPage(view(ctx), { vendors: sp.listVendors(app), canEdit: sp.canBuy(app, u) || sp.isProduction(app, u) })); });
  r.get('/vendors/new', (ctx) => { see(ctx); return htmlResponse(vendorModal(null)); });
  r.get('/vendors/:id/edit', (ctx) => { see(ctx); const x = sp.getVendor(app, ctx.params.id); if (!x) throw new HttpError(404, 'That vendor is not on record.'); return htmlResponse(vendorModal(x)); });
  const vend = (b: Record<string, unknown>) => ({ name: str(b, 'name'), contact_name: str(b, 'contact_name'), phone: str(b, 'phone'), email: str(b, 'email'), gstin: str(b, 'gstin'), address: str(b, 'address'), supplies: str(b, 'supplies'), terms: str(b, 'terms'), notes: str(b, 'notes') });
  r.post('/vendors', (ctx) => attempt(ctx, (b) => { const x = sp.saveVendor(app, user(ctx), null, vend(b)); return { reload: true, toast: { title: `${x.name} added`, kind: 'success' } }; }));
  r.post('/vendors/:id', (ctx) => attempt(ctx, (b) => { sp.saveVendor(app, user(ctx), ctx.params.id, vend(b)); return { reload: true, toast: { title: 'Saved', kind: 'success' } }; }));

  // ----- purchases -----
  r.get('/purchases', (ctx) => { const u = see(ctx); const all = ctx.query.get('all') === '1'; return htmlResponse(purchasesPage(view(ctx), { rows: sp.listPurchases(app, !all), all, canBuy: sp.canBuy(app, u) })); });
  r.get('/purchases/new', (ctx) => { const u = see(ctx); if (!sp.canBuy(app, u)) throw new HttpError(403, 'Purchase requests are raised by Accounts.'); return htmlResponse(purchaseFormPage(view(ctx), { p: null, lines: [], vendors: sp.listVendors(app), items: sp.listItems(app), orderId: ctx.query.get('order') || '' })); });
  r.post('/purchases/new', (ctx) => attempt(ctx, (b) => { const p = sp.requestPurchase(app, user(ctx), null, { vendorId: str(b, 'vendorId'), lines: linesOf(b), reason: str(b, 'reason'), neededBy: str(b, 'neededBy'), orderId: str(b, 'orderId') }); return { redirect: `/purchases/${p.id}`, toast: { title: 'Sent for approval', body: 'The COO or CEO will approve it.', kind: 'success' } }; }));
  const one = (ctx: Ctx): sp.Purchase => { see(ctx); const p = sp.getPurchase(app, ctx.params.id); if (!p) throw new HttpError(404, 'That purchase is not on record.'); return p; };
  r.get('/purchases/:id', (ctx) => { const p = one(ctx); const u = user(ctx); return htmlResponse(purchasePage(view(ctx), { p, lines: sp.purchaseLines(app, p.id), vendor: p.vendor_id ? sp.getVendor(app, p.vendor_id) || null : null, can: { buy: sp.canBuy(app, u), approve: isExecutive(u), receive: sp.canKeepStock(app, u) || sp.canBuy(app, u), pay: isAccounts(app, u) }, today: localDateString(new Date()), modes: PAY_MODES })); });
  r.get('/purchases/:id/request', (ctx) => { const p = one(ctx); if (!sp.canBuy(app, user(ctx))) throw new HttpError(403, 'Purchase requests are raised by Accounts.'); if (p.status !== 'draft' && p.status !== 'declined') return redirect(`/purchases/${p.id}`); return htmlResponse(purchaseFormPage(view(ctx), { p, lines: sp.purchaseLines(app, p.id), vendors: sp.listVendors(app), items: sp.listItems(app), orderId: p.order_id || '' })); });
  r.post('/purchases/:id/request', (ctx) => attempt(ctx, (b) => { const p = sp.requestPurchase(app, user(ctx), ctx.params.id, { vendorId: str(b, 'vendorId'), lines: linesOf(b), reason: str(b, 'reason'), neededBy: str(b, 'neededBy') }); return { redirect: `/purchases/${p.id}`, toast: { title: 'Sent for approval', kind: 'success' } }; }));
  r.post('/purchases/:id/decide', (ctx) => attempt(ctx, (b) => { const p = one(ctx); if (!isExecutive(user(ctx))) throw new HttpError(403, 'Purchases are approved by the COO or CEO.'); const d = str(b, 'decision') === 'approved' ? 'approved' : 'declined'; if (d === 'declined' && str(b, 'note').trim().length < 3) throw new HttpError(400, 'Say why it is declined.'); if (!p.task_id) throw new HttpError(409, 'This purchase is not waiting for approval.'); decideTask(app, user(ctx), p.task_id, d, str(b, 'note')); return { reload: true, toast: { title: d === 'approved' ? 'Approved' : 'Declined', kind: d === 'approved' ? 'success' : 'info' } }; }));
  r.post('/purchases/:id/order', (ctx) => attempt(ctx, (b) => { const p = sp.markOrdered(app, user(ctx), ctx.params.id, str(b, 'expectedOn')); return { reload: true, toast: { title: `${p.po_number} made`, body: 'Print it and send it to the vendor.', kind: 'success' } }; }));
  r.post('/purchases/:id/receive', (ctx) => attempt(ctx, (b) => { const got: Record<string, number> = {}; for (const [k, v] of Object.entries(b)) if (k.startsWith('got_')) got[k.slice(4)] = Number(v) || 0; const p = sp.receiveGoods(app, user(ctx), ctx.params.id, got, str(b, 'billNo')); return { reload: true, toast: { title: p.status === 'part_received' ? 'Part of it received' : 'Goods received', body: 'Stock is updated.', kind: 'success' } }; }));
  r.post('/purchases/:id/pay', (ctx) => attempt(ctx, (b) => { sp.payPurchase(app, user(ctx), ctx.params.id, { amount: num(b, 'amount') ?? undefined, date: str(b, 'date'), mode: str(b, 'mode'), ref: str(b, 'ref') }); return { reload: true, toast: { title: 'Payment recorded', body: 'It is in the ledger.', kind: 'success' } }; }));
  r.post('/purchases/:id/cancel', (ctx) => attempt(ctx, (b) => { sp.cancelPurchase(app, user(ctx), ctx.params.id, str(b, 'reason')); return { reload: true }; }));
  r.get('/purchases/:id/po', (ctx) => { const p = one(ctx); if (!p.po_number) throw new HttpError(404, 'The purchase order is made when the purchase is marked as ordered.'); const s = estimateSettings(app); return htmlResponse(poPrintPage({ p, lines: sp.purchaseLines(app, p.id), vendor: p.vendor_id ? sp.getVendor(app, p.vendor_id) || null : null, seller: { name: s.sellerName, address: s.address, gstin: s.gstin } })); });

  // ----- the production steps on an order -----
  const ord = (ctx: Ctx) => requireOrder(app, user(ctx), ctx.params.id);
  r.post('/orders/:id/bom', (ctx) => attempt(ctx, () => { const o = ord(ctx); const out = sp.buildOrderBom(app, user(ctx), o.id); return { reload: true, toast: { title: out.lines ? `BOM made: ${out.lines} item${out.lines === 1 ? '' : 's'}` : 'No BOM could be made', body: out.missing.length ? `No product BOM yet for: ${out.missing.join(', ')}. Add those items by hand or set the product's BOM.` : '', kind: out.lines ? 'success' : 'info' } }; }));
  r.post('/orders/:id/bom/line', (ctx) => attempt(ctx, (b) => { const o = ord(ctx); sp.setOrderBomLine(app, user(ctx), o.id, str(b, 'itemId'), num(b, 'qty') ?? 0, str(b, 'note')); return { reload: true }; }));
  r.post('/orders/:id/start', (ctx) => attempt(ctx, () => { mk.startOrder(app, user(ctx), ord(ctx)); return { reload: true, toast: { title: 'Order taken up', body: 'Send the tag design to the customer next.', kind: 'success' } }; }));
  r.post('/orders/:id/design', (ctx) => attempt(ctx, async (b) => { await mk.sendDesign(app, user(ctx), ord(ctx), str(b, 'file') ? { base64: str(b, 'file'), name: str(b, 'fileName') || 'design.png' } : null, app.cfg.baseUrl); return { reload: true, toast: { title: 'Design sent to the customer', kind: 'success' } }; }));
  r.post('/orders/:id/design/decide', (ctx) => attempt(ctx, async (b) => { await mk.decideDesign(app, ord(ctx), str(b, 'decision') === 'approved' ? 'approved' : 'changes', str(b, 'by'), str(b, 'note'), user(ctx)); return { reload: true, toast: { title: 'Recorded', kind: 'success' } }; }));
  // Steps 11 to 15: payment check, dispatch, shipment status, implementation, delivery.
  const up = (b: Record<string, unknown>, k: string): { base64: string; name: string } | null => (str(b, k) ? { base64: str(b, k), name: str(b, `${k}Name`) || 'photo.jpg' } : null);
  r.post('/orders/:id/pay/confirm', (ctx) => attempt(ctx, (b) => { dp.confirmPayment(app, user(ctx), ord(ctx), str(b, 'note')); return { reload: true, toast: { title: 'Sent to Accounts to verify', kind: 'success' } }; }));
  r.post('/orders/:id/pay/verify', (ctx) => attempt(ctx, () => { dp.verifyPayment(app, user(ctx), ord(ctx), true, ''); return { reload: true, toast: { title: 'Full payment verified', body: 'The order can be dispatched once it is ready.', kind: 'success' } }; }));
  r.post('/orders/:id/pay/back', (ctx) => attempt(ctx, (b) => { dp.verifyPayment(app, user(ctx), ord(ctx), false, str(b, 'reason')); return { reload: true, toast: { title: 'Sent back to the salesperson', kind: 'info' } }; }));
  r.post('/orders/:id/override/ask', (ctx) => attempt(ctx, (b) => { dp.askOverride(app, user(ctx), ord(ctx), str(b, 'reason')); return { reload: true, toast: { title: 'Sent to the COO', body: 'You will be told when it is decided.', kind: 'success' } }; }));
  r.post('/orders/:id/override', (ctx) => attempt(ctx, (b) => { dp.allowDispatch(app, user(ctx), ord(ctx), str(b, 'reason')); return { reload: true, toast: { title: 'Dispatch allowed before full payment', kind: 'success' } }; }));
  r.post('/orders/:id/dispatch', (ctx) => attempt(ctx, async (b) => {
    await dp.dispatchOrder(app, user(ctx), ord(ctx), { mode: str(b, 'mode'), carrier: str(b, 'carrier'), trackingNo: str(b, 'trackingNo'), trackingUrl: str(b, 'trackingUrl'), invoiceNo: str(b, 'invoiceNo'), packages: num(b, 'packages') ?? 1, insured: str(b, 'insured') !== 'no', insuredValue: num(b, 'insuredValue') ?? 0, insurer: str(b, 'insurer'), policyNo: str(b, 'policyNo'), noInsuranceReason: str(b, 'noInsuranceReason'), expectedOn: str(b, 'expectedOn'), note: str(b, 'note') }, up(b, 'photo'));
    return { reload: true, toast: { title: 'Order dispatched', body: 'The customer, Support and the salesperson have been told.', kind: 'success' } };
  }));
  r.post('/orders/:id/ship', (ctx) => attempt(ctx, async (b) => { await dp.shipUpdate(app, user(ctx), ord(ctx), str(b, 'status'), str(b, 'note')); return { reload: true, toast: { title: 'Shipment status recorded', kind: 'success' } }; }));
  r.post('/orders/:id/implementation', (ctx) => attempt(ctx, async (b) => { await dp.planImplementation(app, user(ctx), ord(ctx), { on: str(b, 'on'), mode: str(b, 'mode'), personId: str(b, 'personId'), note: str(b, 'note') }); return { reload: true, toast: { title: 'Implementation planned', kind: 'success' } }; }));
  r.post('/orders/:id/delivered', (ctx) => attempt(ctx, async (b) => { await dp.confirmDelivery(app, user(ctx), ord(ctx), { receivedBy: str(b, 'receivedBy'), on: str(b, 'on'), note: str(b, 'note') }, up(b, 'photo')); return { reload: true, toast: { title: 'Delivered. Order closed.', kind: 'success' }, confetti: true }; }));
  r.get('/orders/:id/file/:which', (ctx) => { const o = ord(ctx); const f = dp.shipFile(app, o.id, ctx.params.which === 'delivery' ? 'delivery' : 'packing'); if (!f) throw new HttpError(404, 'No photo has been attached.'); return { status: 200, headers: { 'content-type': f.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }, body: f.body }; });
  r.get('/orders/:id/design/file', (ctx) => { const o = ord(ctx); const f = mk.designFile(app, o.id); if (!f) throw new HttpError(404, 'No design has been attached.'); return { status: 200, headers: { 'content-type': f.type, 'content-disposition': `inline; filename="${f.name.replace(/"/g, '')}"`, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }, body: f.body }; });
  r.post('/orders/:id/making', (ctx) => attempt(ctx, async () => { const out = await mk.startMaking(app, user(ctx), ord(ctx)); return { reload: true, toast: { title: 'Manufacturing started', body: out.short.length ? `Short in stock: ${out.short.join(', ')}` : 'Materials issued from stock.', kind: out.short.length ? 'info' : 'success' } }; }));
  r.post('/orders/:id/step/:step', (ctx) => attempt(ctx, () => { const step = ctx.params.step === 'binding' ? 'binding' : 'laser'; mk.stepDone(app, user(ctx), ord(ctx), step); return { reload: true, toast: { title: step === 'laser' ? 'Laser marking done' : 'Data binding done: ready to dispatch', kind: 'success' } }; }));
  r.post('/orders/:id/notify', (ctx) => attempt(ctx, (b) => { mk.setNotify(app, user(ctx), ord(ctx), b.on === true || b.on === 'true' || b.on === '1'); return { reload: true }; }));
}
