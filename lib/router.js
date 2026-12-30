// All API routes, served by a single Vercel function (api/index.js) and by server.js in dev.
// Each route declares the permission it needs; requests without a valid session get 401,
// and logged-in users without the permission get 403.
import * as db from './db.js'
import * as auth from './auth.js'
import * as mail from './mail.js'
import * as customers from './customers.js'
import * as catalog from './catalog.js'
import * as resellers from './resellers.js'
import * as shopify from './shopify.js'
import * as inventory from './inventory.js'
import { dashboard } from './dashboard.js'
import * as ledger from './finance/ledger.js'
import * as finFiles from './finance/files.js'
import * as finReports from './finance/reports.js'
import * as finExpenses from './finance/expenses.js'
import * as finPayroll from './finance/payroll.js'
import * as finIntake from './finance/intake.js'
import * as finSales from './finance/sales.js'
import * as docs from './docs.js'
import * as finBank from './finance/bank.js'
import * as finCosting from './finance/costing.js'
import * as finStock from './finance/stock.js'
import * as finAssets from './finance/assets.js'
import * as finClose from './finance/close.js'
import * as finNotes from './finance/notes.js'
import * as finTax from './finance/tax.js'
import * as finTrax from './finance/trax.js'
import * as shipments from './shipments.js'
import * as couriers from './couriers/index.js'
import * as courierManage from './courierManage.js'
import * as customerMessages from './customerMessages.js'
import * as orderShare from './orderShare.js'
import * as reports from './reports.js'
import * as meta from './meta.js'

const route = (method, path, permission, fn) => {
  const keys = []
  const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)' }) + '/?$')
  return { method, pattern, keys, permission, fn }
}

// A finance write: run it, then audit (CNICs never go into the audit log)
const finWrite = (method, path, permission, action, entity, fn) => route(method, path, permission, async (ctx) => {
  const r = await fn(ctx)
  const { cnic, ...details } = ctx.body || {}
  await auth.audit(ctx.user, action, entity, r?.id ?? ctx.params?.id ?? null, details)
  return r
})

const ROUTES = [
  // ── Public ────────────────────────────────────────────────
  route('GET',  '/board', 'public', () => db.listBoard()),     // the studio wall: no amounts or contact details
  route('GET',  '/lookbook', 'public', () => catalog.lookbook()),
  route('POST', '/auth/login', 'public', async ({ req, res, body }) => {
    const ip = auth.clientIp(req)
    if (await auth.tooManyFromIp(ip)) throw new auth.AuthError(429, 'Too many sign-in attempts from this network. Please wait 15 minutes and try again.')
    let session
    try { session = await auth.login(body.username, body.password) } catch (err) {
      // Failed sign-ins are kept (who was tried, from where) for the per-network limit and the audit log
      if (err.status === 401 || err.status === 429) await auth.audit(null, 'auth.login_failed', 'user', null, { ip, username: String(body.username || '').trim().toLowerCase().slice(0, 60) })
      throw err
    }
    const { token, user } = session
    res.setHeader('Set-Cookie', auth.sessionCookie(req, token))
    await auth.audit(user, 'auth.login', 'user', user.id)
    return user
  }),
  // "Forgot password?": the same answer whether or not the login exists, so usernames and emails can't be probed
  route('POST', '/auth/forgot', 'public', async ({ req, body }) => {
    const r = await auth.requestPasswordReset(body.identifier, auth.clientIp(req))
    if (r) {
      try {
        await mail.sendMail({ to: r.user.email, ...mail.resetEmail({ name: r.user.name, token: r.token, minutes: auth.RESET_MINUTES }) })
        await auth.audit(null, 'auth.reset_sent', 'user', r.user.id)
      } catch (err) { console.error('[forgot]', err.message) }
    }
    return { ok: true }
  }),
  route('POST', '/auth/reset', 'public', async ({ body }) => {
    const r = await auth.resetPassword(body.token, body.password)
    await auth.audit({ id: r.userId }, 'auth.password_reset', 'user', r.userId)
    return { ok: true }
  }),
  route('POST', '/auth/logout', 'public', async ({ req, res }) => {
    await auth.logout(auth.readCookie(req))
    res.setHeader('Set-Cookie', auth.sessionCookie(req, null))
    return { ok: true }
  }),

  // ── Any logged-in user ────────────────────────────────────
  route('GET',  '/auth/me', 'login', ({ user }) => user),
  route('POST', '/auth/sign-out-others', 'login', async ({ req, user }) => {
    const r = await auth.signOutOthers(user, auth.readCookie(req))
    await auth.audit(user, 'auth.sign_out_others', 'user', user.id, r)
    return r
  }),
  route('POST', '/auth/password', 'login', async ({ req, user, body }) => {
    await auth.changeOwnPassword(user, body.currentPassword, body.newPassword, auth.readCookie(req))
    await auth.audit(user, 'auth.password_change', 'user', user.id)
    return { ok: true }
  }),

  // ── Retail ────────────────────────────────────────────────
  route('GET',    '/orders', 'orders:read', () => db.listOrders()),
  route('POST',   '/orders', 'orders:write', async ({ user, body }) => {
    let order = await db.createOrder(body, user)
    if (body.trackingNumber) { await shipments.setTracking(order.id, body.trackingNumber, user, body.courier); order = await db.getOrder(order.id) }
    await auth.audit(user, 'order.create', 'order', order.id, { orderNumber: order.orderNumber, ...body })
    await finSales.afterOrderChange(order.id, user)
    return order
  }),
  route('GET',    '/orders/next-numbers', 'orders:write', () => db.nextNumbers()),
  route('GET',    '/orders/website', 'orders:write', () => shopify.pendingWebsiteOrders()),
  route('POST',   '/orders/website/import', 'orders:write', async ({ user, body }) => {
    const r = await shopify.importWebsiteOrders(body.ids, user)
    for (const c of r.created) {
      await auth.audit(user, 'order.import_website', 'order', c.id, { shopifyOrderNumber: c.shopifyOrderNumber })
      await finSales.afterOrderChange(c.id, user)
    }
    return r
  }),
  route('GET',    '/orders/:id', 'orders:read', ({ params }) => db.getOrder(params.id)),
  route('GET',    '/orders/:id/history', 'orders:read', ({ params }) => db.orderHistory(params.id)),
  // Customer payments (one row each; the advance on the order is their sum). Entry numbers only for finance users
  route('GET',    '/orders/:id/payments', 'orders:read', ({ user, params }) => finSales.orderFinance(params.id, { withEntries: auth.can(user, 'finance:read') })),
  route('POST',   '/orders/:id/payments', 'orders:write', async ({ user, params, body }) => {
    const r = await finSales.addPayment(params.id, body, user)
    await auth.audit(user, 'order.payment_add', 'order', params.id, body)
    // The balance paid: a Payment Pending order (collected, delivered) becomes Paid on this payment's date
    await (await import('./handover.js')).settleIfPaid(params.id, user)
    return r
  }),
  // Collected from the studio or hand-delivered: the day, who, and any money received then
  route('POST',   '/orders/:id/handover', 'orders:write', async ({ user, params, body }) => (await import('./handover.js')).handOver(params.id, body, user)),
  // The studio's address and timings, for the "ready for pickup" message
  route('GET',    '/settings/studio', 'orders:read', async () => (await import('./handover.js')).studioDetails()),
  route('PUT',    '/settings/studio', 'users:manage', async ({ user, body }) => (await import('./handover.js')).saveStudioDetails(body, user)),
  route('PATCH',  '/payments/:id', 'orders:write', async ({ user, params, body }) => {
    const r = await finSales.updatePayment(params.id, body, user)
    await auth.audit(user, 'order.payment_update', 'customer_payment', params.id, body)
    return r
  }),
  // Receipts on a payment (the file bytes go to Vercel Blob when connected; read back only through here)
  route('POST',   '/payments/:id/files', 'orders:write', async ({ user, params, body }) => {
    const r = await finSales.addPaymentFile(params.id, body, user)
    await auth.audit(user, 'payment.file_add', 'customer_payment', params.id, { name: body.name, mime: body.mime })
    return r
  }),
  route('GET',    '/payments/:id/files/:fileId', 'orders:read', ({ params }) => finSales.getPaymentFile(params.id, params.fileId)),
  route('DELETE', '/payments/:id/files/:fileId', 'orders:write', async ({ user, params }) => {
    const r = await finSales.removePaymentFile(params.id, params.fileId)
    await auth.audit(user, 'payment.file_remove', 'customer_payment', params.id, { fileId: params.fileId })
    return r
  }),
  route('DELETE', '/payments/:id', 'orders:write', async ({ user, params }) => {
    const r = await finSales.deletePayment(params.id, user)
    await auth.audit(user, 'order.payment_delete', 'customer_payment', params.id, null)
    return r
  }),
  route('PATCH',  '/orders/:id', 'orders:write', async ({ user, params, body }) => {
    // A tracking number typed in, changed or cleared: the order's parcel follows (body.courier: whose number)
    if (body.trackingNumber !== undefined) await shipments.setTracking(params.id, body.trackingNumber, user, body.courier)
    const order = await db.updateOrder(params.id, body, user)
    await auth.audit(user, 'order.update', 'order', params.id, body)
    await finSales.afterOrderChange(params.id, user)
    // Website orders follow in Shopify: Paid → marked paid; a tracking number typed in → fulfilled
    if (order.shopifyOrderId && (body.status === 'Paid' || body.trackingNumber)) {
      const sync = await import('./shopifySync.js')
      if (body.status === 'Paid') await sync.quietly('mark paid', params.id, () => sync.markPaid(params.id, user), user)
      if (body.trackingNumber) await sync.quietly('fulfil', params.id, () => sync.syncShipment(params.id, user), user)
    }
    return order
  }),
  // The customer's tracking page: public, by a signed link made for the order
  route('GET',    '/public/track/:token', 'public', ({ params }) => orderShare.publicOrder(params.token)),
  // Customer WhatsApp messages (lib/customerMessages.js): written here, sent by the studio in one click
  route('GET',    '/messages/pending', 'orders:read', () => customerMessages.pending()),
  route('GET',    '/messages/count', 'orders:read', () => customerMessages.pendingCount()),
  // The bell: events and to-dos for this login; asking the couriers and the website (at sign-in, then every 5 hours)
  route('GET',    '/notifications', 'login', async ({ user }) => (await import('./notifications.js')).forUser(user)),
  route('POST',   '/notifications/seen', 'login', async ({ user }) => { await (await import('./notifications.js')).markSeen(user); return { ok: true } }),
  route('POST',   '/notifications/check', 'login', async ({ user, body }) => {
    if (!auth.can(user, 'orders:read') && !auth.can(user, 'finance:read')) return { skipped: true }
    return (await import('./notifications.js')).runCheck({ force: !!body?.force })
  }),
  route('GET',    '/orders/:id/messages', 'orders:read', ({ req, params }) => customerMessages.forOrder(params.id, `https://${req.headers['x-forwarded-host'] || req.headers.host}`)),
  route('POST',   '/orders/:id/messages/:step', 'orders:read', ({ user, params }) => customerMessages.markSent(params.id, params.step, user, auth.audit)),
  route('GET',    '/orders/:id/share-link', 'orders:read', ({ req, params }) => ({ url: orderShare.shareUrl(params.id, `https://${req.headers['x-forwarded-host'] || req.headers.host}`) })),
  // Marketing › Meta ads (lib/meta.js): read-only copy of the Meta ad accounts. The token never leaves the server
  route('GET',    '/marketing/overview', 'marketing:read', ({ query }) => meta.overview(query)),
  route('GET',    '/marketing/campaigns', 'marketing:read', ({ query }) => meta.campaigns(query)),
  route('GET',    '/marketing/campaigns/:id', 'marketing:read', ({ params, query }) => meta.campaign(params.id, query)),
  route('POST',   '/marketing/sync', 'marketing:read', ({ user, body }) => meta.sync({ user, continuing: !!body.continuing })),
  route('GET',    '/marketing/settings', 'marketing:settings', () => meta.getSettings()),
  route('PATCH',  '/marketing/settings', 'marketing:settings', async ({ user, body }) => {
    const r = await meta.saveSettings(body)
    await auth.audit(user, 'marketing.settings', 'meta_settings', 1, body)
    return r
  }),
  route('PUT',    '/marketing/token', 'marketing:settings', async ({ user, body }) => {
    const r = await meta.setToken(body.token, user)
    await auth.audit(user, 'marketing.token_set', 'meta_settings', 1, { last4: r.tokenLast4, tokenUser: r.tokenUser })
    return r
  }),
  route('DELETE', '/marketing/token', 'marketing:settings', async ({ user }) => {
    const r = await meta.clearToken()
    await auth.audit(user, 'marketing.token_removed', 'meta_settings', 1, {})
    return r
  }),
  route('GET',    '/marketing/accounts', 'marketing:settings', () => meta.availableAccounts()),
  route('PUT',    '/marketing/accounts', 'marketing:settings', async ({ user, body }) => {
    const r = await meta.chooseAccounts(body.accountIds)
    await auth.audit(user, 'marketing.accounts', 'meta_settings', 1, { accountIds: body.accountIds })
    return r
  }),
  route('POST',   '/marketing/test', 'marketing:settings', () => meta.testConnection()),
  route('POST',   '/marketing/pixel', 'marketing:settings', () => meta.pixelCheck()),
  // Couriers (lib/couriers/*: one connector per courier's API; Admin › Couriers switches them on) and
  // shipping for any of them (lib/shipments.js)
  route('GET',    '/couriers', 'orders:read', () => couriers.list()),
  route('PATCH',  '/couriers/:code', 'users:manage', async ({ user, params, body }) => {
    const r = await couriers.update(params.code, body, user)
    await auth.audit(user, 'courier.update', 'courier', params.code, body)
    return r
  }),
  route('GET',    '/couriers/:code/diagnose', 'users:manage', async ({ params }) => {
    const { connectors } = await import('./couriers/index.js')
    const c = connectors()[params.code]
    if (!c?.diagnose) throw Object.assign(new Error('No connection check for this courier'), { status: 400 })
    return c.diagnose()
  }),
  route('GET',    '/couriers/:code/cities', 'orders:write', ({ params }) => shipments.cities(params.code)),
  route('POST',   '/couriers/:code/quote', 'orders:write', ({ params, body }) => shipments.quote(params.code, body)),
  route('POST',   '/shipments/refresh', 'orders:write', () => shipments.refreshAll()),
  route('POST',   '/shipments/airway-bills', 'orders:read', ({ user, body }) => shipments.airwayBills(body.ids, user)),
  route('GET',    '/orders/:id/shipment', 'orders:write', ({ params, query }) => shipments.preview(params.id, query.courier)),
  route('POST',   '/orders/:id/shipment/book', 'orders:write', async ({ user, params, body }) => {
    const r = await shipments.book(params.id, body, user)
    await auth.audit(user, 'order.courier_book', 'order', params.id, { courier: r.courier, trackingNumber: r.trackingNumber, courierRef: r.orderId, cityId: r.body.consignee_city_id, amount: r.body.amount, weight: r.body.estimated_weight })
    // Handed to the courier: Ready moves to Out for Delivery when the studio ticked it
    if (body.moveStatus) {
      const o = await db.getOrder(params.id)
      if (o.status === 'Ready') { await db.updateOrder(params.id, { status: 'Out for Delivery' }, user); await finSales.afterOrderChange(params.id, user) }
    }
    return { ...r, body: undefined, order: await db.getOrder(params.id) }
  }),
  route('GET',    '/orders/:id/shipment/airway-bill', 'orders:read', ({ user, params }) => shipments.airwayBill(params.id, user)),
  route('POST',   '/orders/:id/shipment/cancel', 'orders:write', async ({ user, params }) => {
    const r = await shipments.cancel(params.id, user)
    await auth.audit(user, 'order.courier_cancel', 'order', params.id, r)
    return { ...r, order: await db.getOrder(params.id) }
  }),
  route('GET',    '/orders/:id/shipment/details', 'orders:read', ({ params }) => shipments.details(params.id)),
  route('POST',   '/orders/:id/shipment/refresh', 'orders:read', async ({ params }) => ({ ...(await shipments.refresh(params.id)), order: await db.getOrder(params.id) })),
  // Courier screens (lib/courierManage.js): bookings for anyone who sees orders (amounts only with money
  // access), payouts and the overview with money access
  route('GET',    '/courier/bookings', 'orders:read', async ({ user }) => {
    const list = await courierManage.listBookings()
    if (auth.can(user, 'dashboard:money')) return list
    return list.map(({ collect, charges, chargesFinal, expected, paidIn, payoutComing, chargedIn, ...b }) => b)
  }),
  route('GET',    '/courier/overview', 'dashboard:money', ({ query }) => courierManage.overview({ courier: query.courier || null })),
  route('GET',    '/courier/payouts', 'dashboard:money', ({ query }) => courierManage.listPayouts(query)),
  route('GET',    '/courier/payouts/:courier/:id', 'dashboard:money', ({ params }) => courierManage.getPayout(params.courier, params.id)),
  route('POST',   '/courier/payouts', 'dashboard:money', async ({ user, body }) => {
    const r = await courierManage.addPayouts(body.courier, body.ids, user, body.rows && typeof body.rows === 'object' ? body.rows : {})
    await auth.audit(user, 'courier.payouts_add', 'courier_payouts', body.courier || null, { added: r.added.map((x) => x.paymentId), failed: r.failed.length })
    return r
  }),
  // A payout into the books by hand (when it couldn't post by itself), and whether it is there
  route('GET',    '/courier/payouts/:courier/:id/books', 'finance:read', async ({ params }) => (await import('./courierSettle.js')).settlementState(params.courier, params.id)),
  route('POST',   '/courier/payouts/:courier/:id/books', 'finance:post', async ({ user, params }) => {
    const r = await (await import('./courierSettle.js')).settlePayout(params.courier, params.id, user)
    if (r.error) throw Object.assign(new Error(r.error), { status: 400 })
    return r
  }),
  route('POST',   '/courier/sync', 'orders:read', async ({ user }) => {
    const statuses = await shipments.refreshAll()
    const payouts = auth.can(user, 'dashboard:money') ? await courierManage.findNewPayouts(user) : null
    return { statuses, payouts }
  }),
  route('DELETE', '/orders/:id', 'orders:delete', async ({ user, params }) => {
    const order = await db.getOrder(params.id)
    await db.deleteOrder(params.id)
    await auth.audit(user, 'order.delete', 'order', params.id, { orderNumber: order.orderNumber, customer: order.customer, amount: order.amount })
  }),
  route('GET', '/search', 'login', ({ user, query }) => db.search(query.q, user)),
  // The order form's quick search (q) vs the Customers page list (all=1, sort)
  route('GET', '/customers', 'customers:read', ({ query }) =>
    query.all ? customers.customerList({ q: query.q || '', sort: query.sort }) : db.listCustomers(query.q || '')),
  route('GET', '/customers/insights', 'customers:read', () => customers.customerInsights()),
  route('GET', '/customers/:id', 'customers:read', ({ params }) => customers.customerProfile(params.id)),
  route('PATCH', '/customers/:id', 'customers:write', async ({ user, params, body }) => {
    const c = await customers.updateCustomer(params.id, body)
    await auth.audit(user, 'customer.update', 'customer', params.id, body)
    return c
  }),
  route('POST', '/customers/:id/merge', 'customers:merge', async ({ user, params, body }) => {
    const r = await customers.mergeCustomers(params.id, body.intoId)
    await auth.audit(user, 'customer.merge', 'customer', body.intoId, { mergedFrom: params.id, name: r.merged, ordersMoved: r.ordersMoved })
    return r
  }),

  route('GET', '/collections', 'products:read', () => catalog.listCollections()),
  route('POST', '/collections', 'catalog:write', async ({ user, body }) => {
    const c = await catalog.createCollection(body.name)
    await auth.audit(user, 'collection.create', 'collection', c.id, body)
    return c
  }),
  route('GET', '/products/:id', 'products:read', ({ user, params }) => catalog.productDetail(params.id, user)),
  route('PATCH', '/products/:id', 'catalog:write', async ({ user, params, body }) => {
    const p = await catalog.updateProduct(params.id, body, user)
    await auth.audit(user, 'product.update', 'product', params.id, body)
    return p
  }),
  route('POST', '/catalogue/import', 'catalog:write', async ({ user, body }) => {
    const r = await catalog.importShopify(body.products)
    await auth.audit(user, 'catalogue.import', 'catalogue', null, { updated: r.updated, added: r.added.length, skipped: r.skipped.length })
    return r
  }),
  route('GET', '/catalogue/store-sync', 'catalog:write', () => catalog.syncFromStore()),
  route('POST', '/catalogue/store-sync', 'catalog:write', async ({ user, body }) => {
    const r = await catalog.syncFromStore({ apply: true, include: body.include || [] })
    await auth.audit(user, 'catalogue.store_sync', 'catalogue', null, { collections: r.collectionsCreated, added: r.added.length, placed: r.placed.length, updated: r.updated })
    return r
  }),
  route('GET', '/products', 'products:read', () => db.listProducts()),
  route('GET', '/catalogue/insights', 'products:read', () => catalog.catalogueInsights()),
  route('GET', '/catalogue/prices', 'products:read', () => catalog.priceList()),
  route('POST', '/catalogue/prices', 'catalog:write', async ({ user, body }) => {
    const r = await catalog.savePrices(body.prices, user)
    await auth.audit(user, 'catalogue.prices', 'product', null, { count: r.saved })
    return r
  }),
  route('GET', '/dashboard', 'orders:read', ({ user, query }) => dashboard(user, query)),
  // Reports: each one checks its own permission (lib/reports.js)
  route('GET', '/reports', 'login', async ({ user }) => ({ reports: reports.catalogue(user), options: await reports.options(user) })),
  route('GET', '/reports/:id', 'login', ({ user, params, query }) => reports.runReport(params.id, query, user)),

  // ── B2B consignment ───────────────────────────────────────
  route('GET',   '/resellers', 'fc:read', ({ user }) => db.listResellers(user)),
  route('POST',  '/resellers', 'resellers:manage', async ({ user, body }) => {
    const r = await resellers.createReseller(body)
    await auth.audit(user, 'reseller.create', 'reseller', r.id, body)
    return r
  }),
  route('GET',   '/resellers/:id/codes', 'resellers:manage', ({ params }) => resellers.listDesignCodes(params.id)),
  // A confirmed code typed in, or cleared
  route('PUT',   '/resellers/:id/codes/:productId', 'resellers:manage', async ({ user, params, body }) => {
    const r = await resellers.setDesignCode(params.id, params.productId, body.code)
    await auth.audit(user, 'reseller.code', 'reseller', params.id, r)
    return r
  }),
  // A new design: the next number in the series
  route('POST',  '/resellers/:id/codes/:productId/next', 'resellers:manage', async ({ user, params }) => {
    const [r] = await resellers.assignCodes(params.id, [params.productId])
    if (!r) throw Object.assign(new Error('Set a code prefix first, or this design already has a code'), { status: 400 })
    await auth.audit(user, 'reseller.code', 'reseller', params.id, r)
    return r
  }),
  route('PATCH', '/resellers/:id', 'resellers:manage', async ({ user, params, body }) => {
    const r = await resellers.updateReseller(params.id, body)
    await auth.audit(user, 'reseller.update', 'reseller', params.id, body)
    return r
  }),
  route('POST',  '/resellers/:id/statement', 'fc:write', async ({ user, params, body }) => {
    const r = await resellers.enterStatement(params.id, body.lines, user)
    await auth.audit(user, 'reseller.statement', 'reseller', params.id, { lines: body.lines })
    await finSales.afterResellerChange(params.id, user)
    return r
  }),
  route('GET',   '/resellers/:id/payments', 'fc:money', ({ user, params }) => {
    if (user.role === 'reseller' && String(user.resellerId) !== String(params.id)) throw Object.assign(new Error("You don't have access to this"), { status: 403 })
    return resellers.listPayments(params.id, user)
  }),
  route('POST',  '/resellers/:id/payments', 'fc:write', async ({ user, params, body }) => {
    const r = await resellers.recordPayment(params.id, body, user)
    await auth.audit(user, 'reseller.payment', 'reseller', params.id, body)
    await finSales.afterResellerChange(params.id, user)
    return r
  }),
  route('PATCH',  '/resellers/:id/payments/:paymentId', 'fc:write', async ({ user, params, body }) => {
    const r = await resellers.updatePayment(params.id, params.paymentId, body)
    await auth.audit(user, 'reseller.payment_update', 'reseller', params.id, { paymentId: params.paymentId, ...body })
    await finSales.afterResellerChange(params.id, user)
    return r
  }),
  route('POST',   '/resellers/:id/payments/:paymentId/files', 'fc:write', async ({ user, params, body }) => {
    const f = await resellers.addPaymentFile(params.id, params.paymentId, body, user)
    await auth.audit(user, 'reseller.payment_file', 'reseller', params.id, { paymentId: params.paymentId, file: f.name, size: f.size })
    return f
  }),
  route('GET',    '/resellers/:id/payments/:paymentId/files/:fileId', 'fc:money', ({ user, params }) => {
    // Payment proof (bank screenshots, statements) is Koko's own record, never shown to reseller logins
    if (user.role === 'reseller') throw Object.assign(new Error("You don't have access to this"), { status: 403 })
    return resellers.getPaymentFile(params.id, params.paymentId, params.fileId)
  }),
  route('DELETE', '/resellers/:id/payments/:paymentId/files/:fileId', 'fc:write', async ({ user, params }) => {
    const f = await resellers.deletePaymentFile(params.id, params.paymentId, params.fileId)
    await auth.audit(user, 'reseller.payment_file_delete', 'reseller', params.id, { paymentId: params.paymentId, file: f.name })
  }),
  route('DELETE', '/resellers/:id/payments/:paymentId', 'fc:write', async ({ user, params }) => {
    await resellers.deletePayment(params.id, params.paymentId)
    await auth.audit(user, 'reseller.payment_delete', 'reseller', params.id, { paymentId: params.paymentId })
    await finSales.afterResellerChange(params.id, user)
  }),
  route('POST',  '/resellers/:id/returns', 'fc:write', async ({ user, params, body }) => {
    const r = await resellers.recordReturns(params.id, body, user)
    await auth.audit(user, 'reseller.returns', 'reseller', params.id, body)
    await finSales.afterResellerChange(params.id, user)
    return r
  }),
  route('GET',   '/consignments', 'fc:read', ({ user, query }) => db.getConsignments(user, { resellerId: query.resellerId })),
  route('POST',  '/consignments', 'fc:write', async ({ user, body }) => {
    const result = await db.createConsignment(body, user)
    await auth.audit(user, 'consignment.create', 'consignment', result.id, body)
    // New designs that will need a code once the reseller approves the shipment (nothing assigned yet)
    try { result.needCodes = await resellers.codesNeededForHandover(result.id) }
    catch (err) { console.error('codes after handover', result.id, err); result.needCodes = [] }
    return result
  }),
  route('PATCH', '/consignment-items/:id', 'fc:write', async ({ user, params, body }) => {
    const piece = await db.updateConsignmentItem(params.id, body, user)
    await auth.audit(user, 'piece.update', 'piece', params.id, body)
    await finSales.afterPieceChange(params.id, user)
    return piece
  }),

  // ── Studio inventory ──────────────────────────────────────
  route('GET',    '/inventory', 'inventory:read', () => inventory.overview()),
  route('GET',    '/inventory/available', 'fc:write', () => inventory.availableStock()),
  route('GET',    '/inventory/for-order', 'orders:write', ({ query }) => inventory.piecesForOrder(query)),
  route('GET',    '/inventory/pieces', 'inventory:read', ({ query }) => inventory.listPieces(query)),
  route('POST',   '/inventory/pieces', 'inventory:write', async ({ user, body }) => {
    const r = await inventory.addPieces(body, user)
    await auth.audit(user, 'stock.add', 'product', body.productId, { ...body, created: r.created })
    return r
  }),
  route('POST',   '/inventory/pieces/bulk', 'inventory:write', async ({ user, body }) => {
    const r = await inventory.addPiecesBulk(body, user)
    await auth.audit(user, 'stock.add_bulk', 'stock', null, { created: r.created, outfits: r.outfits, status: body.status })
    return r
  }),
  route('POST',   '/inventory/pieces/damage', 'inventory:write', async ({ user, body }) => {
    const r = await inventory.markDamaged(body, user)
    await auth.audit(user, 'stock.damage', 'stock', null, body)
    return r
  }),
  route('POST',   '/inventory/pieces/move', 'inventory:write', async ({ user, body }) => {
    const r = await inventory.movePieces(body, user)
    await auth.audit(user, 'stock.move', 'stock_piece', null, { ...body, moved: r.moved })
    return r
  }),
  route('PATCH',  '/inventory/pieces/:id', 'inventory:write', async ({ user, params, body }) => {
    const piece = await inventory.updatePiece(params.id, body, user)
    await auth.audit(user, 'stock.update', 'stock_piece', params.id, body)
    return piece
  }),
  route('GET',    '/inventory/pieces/:id/history', 'inventory:read', ({ params }) => inventory.pieceHistory(params.id)),
  route('DELETE', '/inventory/pieces/:id', 'inventory:write', async ({ user, params }) => {
    const piece = await inventory.deletePiece(params.id)
    await auth.audit(user, 'stock.delete', 'stock_piece', params.id, { product: piece.product, size: piece.size, kind: piece.kind })
  }),

  // ── Finance (owner only: finance:* permissions; docs/finance-module.mdx) ──
  route('GET',   '/finance/settings', 'finance:read', () => ledger.getSettings()),
  route('PATCH', '/finance/settings', 'finance:close', async ({ user, body }) => {
    const r = await ledger.updateSettings(body)
    await auth.audit(user, 'finance.settings', 'fin_settings', null, body)
    return r
  }),
  route('GET',   '/finance/accounts', 'finance:read', () => ledger.listAccounts()),
  route('POST',  '/finance/accounts', 'finance:close', async ({ user, body }) => {
    const a = await ledger.createAccount(body)
    await auth.audit(user, 'finance.account_create', 'fin_account', a.id, body)
    return a
  }),
  route('PATCH', '/finance/accounts/:id', 'finance:close', async ({ user, params, body }) => {
    const a = await ledger.updateAccount(params.id, body)
    await auth.audit(user, 'finance.account_update', 'fin_account', params.id, body)
    return a
  }),
  route('GET',   '/finance/periods', 'finance:read', () => ledger.listPeriods()),
  route('POST',  '/finance/periods/:id/status', 'finance:close', async ({ user, params, body }) => {
    const p = await ledger.setPeriodStatus(params.id, body, user)
    await auth.audit(user, 'finance.period_status', 'fin_period', params.id, { status: body.status, reason: body.reason, period: p.name })
    return p
  }),
  route('POST',  '/finance/years', 'finance:close', async ({ user }) => {
    const r = await ledger.addFiscalYear()
    await auth.audit(user, 'finance.year_add', 'fin_period', null, r)
    return r
  }),
  route('GET',   '/finance/entries', 'finance:read', ({ query }) => ledger.listEntries(query)),
  route('GET',   '/finance/entries/:id', 'finance:read', ({ params }) => ledger.getEntry(params.id)),
  route('POST',  '/finance/entries', 'finance:write', async ({ user, body }) => {
    if (body.post && !auth.can(user, 'finance:post')) throw Object.assign(new Error("You can save drafts but not post"), { status: 403 })
    const e = await ledger.createEntry({ ...body, entryType: 'JV', source: null }, user)   // manual journals only from the screen
    await auth.audit(user, e.status === 'Posted' ? 'finance.entry_post' : 'finance.entry_draft', 'fin_entry', e.id, { entryNo: e.entryNo, total: e.total, memo: e.memo })
    return e
  }),
  route('PATCH', '/finance/entries/:id', 'finance:write', async ({ user, params, body }) => {
    if (body.post && !auth.can(user, 'finance:post')) throw Object.assign(new Error("You can save drafts but not post"), { status: 403 })
    const e = await ledger.updateDraft(params.id, body, user)
    await auth.audit(user, e.status === 'Posted' ? 'finance.entry_post' : 'finance.entry_draft', 'fin_entry', e.id, { entryNo: e.entryNo, total: e.total, memo: e.memo })
    return e
  }),
  route('DELETE', '/finance/entries/:id', 'finance:write', async ({ user, params }) => {
    await ledger.deleteDraft(params.id)
    await auth.audit(user, 'finance.entry_delete_draft', 'fin_entry', params.id, null)
  }),
  route('POST',  '/finance/entries/:id/post', 'finance:post', async ({ user, params, body }) => {
    const e = await ledger.postDraft(params.id, body, user)
    await auth.audit(user, 'finance.entry_post', 'fin_entry', e.id, { entryNo: e.entryNo, total: e.total, overrideReason: body.overrideReason })
    return e
  }),
  route('POST',  '/finance/entries/:id/reverse', 'finance:post', async ({ user, params, body }) => {
    const r = await ledger.reverseEntry(params.id, body, user)
    await auth.audit(user, 'finance.entry_reverse', 'fin_entry', params.id, { reversal: r.entryNo, reason: body.reason, date: r.date })
    return r
  }),
  route('POST',  '/finance/entries/:id/files', 'finance:write', async ({ user, params, body }) => {
    const f = await finFiles.saveFile(body, user, 'Journals')
    await finFiles.attachToEntry(params.id, f.id)
    await auth.audit(user, 'finance.entry_file', 'fin_entry', params.id, { file: f.name, size: f.size })
    return f
  }),
  route('POST',  '/finance/files', 'finance:write', async ({ user, body }) => {
    const f = await finFiles.saveFile(body, user, body.folder || null)
    await auth.audit(user, 'finance.file', 'fin_file', f.id, { file: f.name, size: f.size })
    return f
  }),
  // Where files are kept, and moving the ones still in the database to Blob (owner only, a batch per call)
  route('GET',   '/finance/files/storage', 'users:manage', () => finFiles.storageStatus()),
  route('POST',  '/finance/files/move-to-blob', 'users:manage', () => finFiles.moveToBlob()),
  route('GET',   '/finance/files/:id', 'finance:read', ({ params }) => finFiles.getFile(params.id)),
  route('GET',   '/finance/ledger/:accountId', 'finance:read', ({ params, query }) => finReports.ledger(params.accountId, query)),
  route('GET',   '/finance/reports/trial-balance', 'finance:read', ({ query }) => finReports.trialBalance(query)),
  route('GET',   '/finance/reports/profit-loss', 'finance:read', ({ query }) => finReports.profitLoss(query)),
  route('GET',   '/finance/reports/balance-sheet', 'finance:read', ({ query }) => finReports.balanceSheet(query)),
  route('GET',   '/finance/reports/cash-flow', 'finance:read', ({ query }) => finReports.cashFlow(query)),
  route('GET',   '/finance/reports/equity', 'finance:read', ({ query }) => finReports.changesInEquity(query)),
  route('GET',   '/finance/opening', 'finance:read', () => ledger.getOpening()),
  route('POST',  '/finance/opening', 'finance:close', async ({ user, body }) => {
    const e = await ledger.postOpening(body, user)
    await auth.audit(user, 'finance.opening', 'fin_entry', e.id, { entryNo: e.entryNo, total: e.total })
    return e
  }),
  route('GET',   '/finance/reports/expenses', 'finance:read', ({ query }) => finReports.expenseReport(query)),
  route('GET',   '/finance/statement/:type/:id', 'finance:read', ({ params, query }) => finReports.partyStatement(params.type, params.id, query)),

  // ── Finance F2a: suppliers, expenses, recurring bills, claims, staff, payroll, staff payments ──
  route('GET',   '/finance/collections', 'finance:read', () => finExpenses.listCollectionNames()),
  route('GET',   '/finance/suppliers', 'finance:read', () => finExpenses.listSuppliers()),
  finWrite('POST',  '/finance/suppliers', 'finance:write', 'finance.supplier_create', 'fin_supplier', ({ body }) => finExpenses.createSupplier(body)),
  finWrite('PATCH', '/finance/suppliers/:id', 'finance:write', 'finance.supplier_update', 'fin_supplier', ({ params, body }) => finExpenses.updateSupplier(params.id, body)),
  route('GET',   '/finance/expenses', 'finance:read', ({ query }) => finExpenses.listExpenses(query)),
  route('GET',   '/finance/expenses/:id', 'finance:read', ({ params }) => finExpenses.getExpense(params.id)),
  finWrite('POST',  '/finance/expenses', 'finance:post', 'finance.expense_post', 'fin_expense', ({ user, body }) => finExpenses.createExpense(body, user)),
  finWrite('PATCH', '/finance/expenses/:id', 'finance:post', 'finance.expense_update', 'fin_expense', ({ user, params, body }) => finExpenses.updateExpense(params.id, body, user)),
  finWrite('POST',  '/finance/expenses/:id/void', 'finance:post', 'finance.expense_void', 'fin_expense', ({ user, params, body }) => finExpenses.voidExpense(params.id, body, user)),
  finWrite('POST',  '/finance/expenses/:id/pay', 'finance:post', 'finance.bill_pay', 'fin_expense', ({ user, params, body }) => finExpenses.payBill(params.id, body, user)),
  finWrite('POST',  '/finance/expenses/:id/unpay', 'finance:post', 'finance.bill_unpay', 'fin_expense', ({ user, params, body }) => finExpenses.unpayBill(params.id, body, user)),
  finWrite('POST',  '/finance/expenses/:id/files', 'finance:write', 'finance.expense_file', 'fin_expense', ({ params, body }) => finExpenses.addExpenseFiles(params.id, body.fileIds)),
  route('GET',   '/finance/recurring', 'finance:read', () => finExpenses.listRecurring()),
  finWrite('POST',  '/finance/recurring/generate', 'finance:post', 'finance.recurring_generate', 'fin_recurring', ({ user, body }) => finExpenses.generateRecurring(body, user)),
  finWrite('POST',  '/finance/recurring', 'finance:write', 'finance.recurring_save', 'fin_recurring', ({ body }) => finExpenses.saveRecurring(null, body)),
  finWrite('PATCH', '/finance/recurring/:id', 'finance:write', 'finance.recurring_save', 'fin_recurring', ({ params, body }) => finExpenses.saveRecurring(params.id, body)),
  route('GET',   '/finance/claims', 'finance:read', ({ query }) => finExpenses.listClaims(query)),
  route('GET',   '/finance/claims/:id', 'finance:read', ({ params }) => finExpenses.getClaim(params.id)),
  finWrite('POST',  '/finance/claims', 'finance:write', 'finance.claim_create', 'fin_claim', ({ user, body }) => finExpenses.createClaim(body, user)),
  finWrite('PATCH', '/finance/claims/:id', 'finance:write', 'finance.claim_update', 'fin_claim', ({ params, body }) => finExpenses.updateClaim(params.id, body)),
  finWrite('POST',  '/finance/claims/:id/approve', 'finance:post', 'finance.claim_approve', 'fin_claim', ({ user, params }) => finExpenses.approveClaim(params.id, user)),
  finWrite('POST',  '/finance/claims/:id/unapprove', 'finance:post', 'finance.claim_unapprove', 'fin_claim', ({ user, params, body }) => finExpenses.undoClaimApproval(params.id, body, user)),
  finWrite('POST',  '/finance/claims/:id/reject', 'finance:post', 'finance.claim_reject', 'fin_claim', ({ params, body }) => finExpenses.rejectClaim(params.id, body)),
  finWrite('POST',  '/finance/claims/:id/files', 'finance:write', 'finance.claim_file', 'fin_claim', ({ params, body }) => finExpenses.addClaimFiles(params.id, body.fileIds)),
  route('GET',   '/finance/staff', 'finance:read', () => finPayroll.listStaff()),
  route('GET',   '/finance/staff/:id', 'finance:read', ({ params }) => finPayroll.getStaff(params.id)),
  route('GET',   '/finance/staff/:id/owed', 'finance:read', ({ params }) => finPayroll.staffOwed(params.id)),
  finWrite('POST',  '/finance/staff', 'finance:write', 'finance.staff_create', 'fin_staff', ({ body }) => finPayroll.createStaff(body)),
  finWrite('PATCH', '/finance/staff/:id', 'finance:write', 'finance.staff_update', 'fin_staff', ({ params, body }) => finPayroll.updateStaff(params.id, body)),
  finWrite('POST',  '/finance/staff/:id/salary', 'finance:post', 'finance.staff_salary', 'fin_staff', ({ params, body }) => finPayroll.setSalary(params.id, body)),
  route('GET',   '/finance/payroll', 'finance:read', () => finPayroll.listRuns()),
  route('GET',   '/finance/payroll/:id', 'finance:read', ({ params }) => finPayroll.getRun(params.id)),
  finWrite('POST',  '/finance/payroll', 'finance:write', 'finance.payroll_create', 'fin_payroll', ({ user, body }) => finPayroll.createRun(body, user)),
  finWrite('PATCH', '/finance/payroll/:id', 'finance:write', 'finance.payroll_save', 'fin_payroll', ({ params, body }) => finPayroll.saveRun(params.id, body)),
  finWrite('DELETE', '/finance/payroll/:id', 'finance:write', 'finance.payroll_delete', 'fin_payroll', async ({ params }) => { await finPayroll.deleteRun(params.id); return { ok: true } }),
  finWrite('POST',  '/finance/payroll/:id/post', 'finance:post', 'finance.payroll_post', 'fin_payroll', ({ user, params }) => finPayroll.postRun(params.id, user)),
  finWrite('POST',  '/finance/payroll/:id/unpost', 'finance:post', 'finance.payroll_unpost', 'fin_payroll', ({ user, params, body }) => finPayroll.unpostRun(params.id, body, user)),
  route('GET',   '/finance/staff-payments', 'finance:read', ({ query }) => finPayroll.listStaffPayments(query)),
  finWrite('POST',  '/finance/staff-payments', 'finance:post', 'finance.staff_payment', 'fin_staff_payment', ({ user, body }) => finPayroll.createStaffPayment(body, user)),
  finWrite('POST',  '/finance/staff-payments/:id/void', 'finance:post', 'finance.staff_payment_void', 'fin_staff_payment', ({ user, params, body }) => finPayroll.voidStaffPayment(params.id, body, user)),
  // ── Finance F3: sales, receipts, resellers ──
  route('GET',   '/finance/receivables', 'finance:read', () => finSales.receivables()),
  route('GET',   '/finance/sync/exceptions', 'finance:read', () => finSales.listExceptions()),
  route('POST',  '/finance/sync', 'finance:post', ({ user, body }) => finSales.syncBatch(body, user)),
  finWrite('POST',  '/finance/sync/retry', 'finance:post', 'finance.sync_retry', 'fin_sync', ({ user, body }) => finSales.retryException(body.type, body.id, user)),
  finWrite('POST',  '/finance/orders/:id/keep-advance', 'finance:post', 'finance.keep_advance', 'order', ({ user, params, body }) => finSales.keepAdvance(params.id, body, user)),
  route('GET',   '/finance/fx-rates', 'finance:read', () => finSales.listRates()),
  finWrite('POST',  '/finance/fx-rates', 'finance:post', 'finance.fx_rate', 'fin_fx_rate', async ({ user, body }) => {
    const r = await finSales.setRate(body)
    await finSales.afterRatesChange(user)
    return r
  }),
  finWrite('POST',  '/finance/fx-rates/delete', 'finance:post', 'finance.fx_rate_delete', 'fin_fx_rate', ({ body }) => finSales.deleteRate(body)),

  // ── Finance F5a: costing and pricing ──
  route('GET',   '/finance/costing/designs', 'finance:read', ({ query }) => finCosting.listDesigns(query)),
  route('GET',   '/finance/costing/designs/:productId', 'finance:read', ({ params }) => finCosting.getDesign(params.productId)),
  finWrite('POST',  '/finance/costing/designs/:productId/cards', 'finance:write', 'finance.cost_card', 'fin_cost_card', ({ user, params, body }) => finCosting.saveCard(params.productId, body, user)),
  finWrite('POST',  '/finance/costing/cards/:id/activate', 'finance:post', 'finance.cost_card_activate', 'fin_cost_card', ({ user, params }) => finCosting.activateCard(params.id, user)),
  finWrite('POST',  '/finance/costing/designs/:productId/price', 'finance:post', 'finance.price_confirm', 'product', ({ user, params, body }) => finCosting.confirmPrice(params.productId, body, user)),
  route('GET',   '/finance/costing/lots', 'finance:read', ({ query }) => finCosting.listLots(query)),
  finWrite('POST',  '/finance/costing/lots', 'finance:write', 'finance.fabric_lot', 'fin_fabric_lot', ({ body }) => finCosting.saveLot(null, body)),
  finWrite('PATCH', '/finance/costing/lots/:id', 'finance:write', 'finance.fabric_lot', 'fin_fabric_lot', ({ params, body }) => finCosting.saveLot(params.id, body)),
  route('GET',   '/finance/costing/lots/:id/moves', 'finance:read', ({ params }) => finCosting.lotMoves(params.id)),
  finWrite('POST',  '/finance/costing/lots/:id/moves', 'finance:write', 'finance.fabric_move', 'fin_fabric_lot', ({ user, params, body }) => finCosting.addFabricMove(params.id, body, user)),
  route('GET',   '/finance/costing/policies', 'finance:read', () => finCosting.listPolicies()),
  finWrite('POST',  '/finance/costing/policies', 'finance:post', 'finance.pricing_policy', 'fin_pricing_policy', ({ body }) => finCosting.savePolicy(body)),
  finWrite('DELETE', '/finance/costing/policies/:collectionId', 'finance:post', 'finance.pricing_policy_delete', 'fin_pricing_policy', ({ params }) => finCosting.deletePolicy(params.collectionId)),
  route('GET',   '/finance/costing/profit', 'finance:read', ({ query }) => finCosting.profitReport(query)),
  // F5b: month-end stock valuation and standard vs actual
  route('GET',   '/finance/costing/stock', 'finance:read', ({ query }) => finStock.stockAt(query.asOf)),
  route('GET',   '/finance/costing/stock/valuations', 'finance:read', () => finStock.listValuations()),
  finWrite('POST',  '/finance/costing/stock/valuations', 'finance:post', 'finance.stock_valuation', 'fin_stock_valuation', ({ user, body }) => finStock.postValuation(body, user)),
  route('GET',   '/finance/costing/variance', 'finance:read', ({ query }) => finStock.standardVsActual(query)),

  // ── Finance F6: close, fixed assets, provisions, overview, notes ──
  // ── Trax settlements ──
  route('GET',   '/finance/trax', 'finance:read', () => finTrax.listSettlements()),
  route('GET',   '/finance/trax/:id', 'finance:read', ({ params }) => finTrax.getSettlement(params.id)),
  route('POST',  '/finance/trax/preview', 'finance:write', ({ body }) => finTrax.previewSettlement(body)),
  route('POST',  '/finance/trax', 'finance:post', async ({ user, body }) => {
    const r = await finTrax.importSettlement(body, user)
    await auth.audit(user, 'finance.trax_import', 'fin_courier_settlement', r.id, { invoiceNo: r.invoiceNo, date: r.date, payable: r.payable, shipments: r.lines.length })
    return r
  }),
  finWrite('POST',  '/finance/trax/:id/void', 'finance:post', 'finance.trax_void', 'fin_courier_settlement', ({ user, params, body }) => finTrax.voidSettlement(params.id, body, user)),
  // ── Finance F7: Pakistan tax ──
  route('GET',   '/finance/tax/settings', 'finance:read', () => finTax.taxSettings()),
  finWrite('PATCH', '/finance/tax/settings', 'finance:tax', 'finance.tax_profile', 'fin_settings', ({ body }) => finTax.updateTaxProfile(body)),
  finWrite('POST',  '/finance/tax/switch', 'finance:tax', 'finance.tax_switch', 'fin_settings', ({ user, body }) => finTax.switchTax(body, user)),
  route('GET',   '/finance/tax/rates', 'finance:read', () => finTax.listTaxRates()),
  finWrite('POST',  '/finance/tax/rates', 'finance:tax', 'finance.tax_rate', 'fin_tax_rate', ({ user, body }) => finTax.addTaxRate(body, user)),
  finWrite('DELETE', '/finance/tax/rates/:id', 'finance:tax', 'finance.tax_rate_delete', 'fin_tax_rate', ({ params }) => finTax.deleteTaxRate(params.id)),
  route('GET',   '/finance/tax/codes', 'finance:read', () => finTax.listTaxCodes()),
  route('GET',   '/finance/tax/wht-suggestion', 'finance:read', ({ query }) => finTax.whtSuggestion(query)),
  route('GET',   '/finance/tax/sales-tax/:month', 'finance:read', ({ params }) => finTax.salesTaxReturn(params.month)),
  finWrite('POST',  '/finance/tax/sales-tax/:month/book', 'finance:tax', 'finance.sales_tax_return', 'fin_tax', ({ user, params }) => finTax.bookSalesTaxReturn({ month: params.month }, user)),
  route('GET',   '/finance/tax/sales-register/:month', 'finance:read', ({ params }) => finTax.salesRegister(params.month)),
  route('GET',   '/finance/tax/purchase-register/:month', 'finance:read', ({ params }) => finTax.purchaseRegister(params.month)),
  route('GET',   '/finance/tax/wht/:month', 'finance:read', ({ params }) => finTax.whtRegister(params.month)),
  route('GET',   '/finance/tax/suffered', 'finance:read', ({ query }) => finTax.listSuffered(query)),
  finWrite('POST',  '/finance/tax/suffered', 'finance:tax', 'finance.tax_suffered', 'fin_tax', ({ user, body }) => finTax.addSuffered(body, user)),
  finWrite('POST',  '/finance/tax/suffered/:id/void', 'finance:tax', 'finance.tax_suffered_void', 'fin_tax', ({ user, params, body }) => finTax.voidSuffered(params.id, body, user)),
  route('GET',   '/finance/tax/payments', 'finance:read', () => finTax.listTaxPayments()),
  finWrite('POST',  '/finance/tax/payments', 'finance:tax', 'finance.tax_payment', 'fin_tax', ({ user, body }) => finTax.payTax(body, user)),
  finWrite('POST',  '/finance/tax/payments/:id/void', 'finance:tax', 'finance.tax_payment_void', 'fin_tax', ({ user, params, body }) => finTax.voidTaxPayment(params.id, body, user)),
  route('GET',   '/finance/tax/income/:fy', 'finance:read', ({ params }) => finTax.incomeTaxEstimate(params.fy)),
  finWrite('POST',  '/finance/tax/income/:fy/adjustments', 'finance:tax', 'finance.tax_adjustments', 'fin_settings', ({ params, body }) => finTax.saveTaxAdjustments(params.fy, body)),
  finWrite('POST',  '/finance/tax/income/:fy/book', 'finance:tax', 'finance.income_tax_book', 'fin_tax', ({ user, params }) => finTax.bookIncomeTax(params.fy, user)),
  route('GET',   '/finance/tax/calendar', 'finance:read', ({ query }) => finTax.listCalendar(query)),
  finWrite('POST',  '/finance/tax/calendar/generate', 'finance:tax', 'finance.tax_calendar', 'fin_tax', ({ body }) => finTax.generateCalendar(body.fy)),
  finWrite('PATCH', '/finance/tax/calendar/:id', 'finance:tax', 'finance.tax_calendar', 'fin_tax', ({ params, body }) => finTax.updateCalendar(params.id, body)),
  route('GET',   '/finance/overview', 'finance:read', () => finNotes.overview()),
  route('GET',   '/finance/notes', 'finance:read', ({ query }) => finNotes.notesPack(query)),
  route('GET',   '/finance/close', 'finance:read', () => finClose.closeOverview()),
  route('GET',   '/finance/close/:month', 'finance:read', ({ params }) => finClose.checklist(params.month)),
  finWrite('POST',  '/finance/close/:month/tick', 'finance:post', 'finance.close_tick', 'fin_close', ({ user, params, body }) => finClose.tick(params.month, body, user)),
  finWrite('POST',  '/finance/close/:month/run', 'finance:post', 'finance.month_end_jobs', 'fin_close', ({ user, params, body }) => finClose.runMonthEnd({ month: params.month, jobs: body.jobs }, user)),
  finWrite('POST',  '/finance/close/:month/close', 'finance:close', 'finance.month_close', 'fin_close', ({ user, params, body }) => finClose.closeMonth(params.month, body, user)),
  route('GET',   '/finance/close/:month/depreciation', 'finance:read', ({ params }) => finAssets.depreciationState(params.month)),
  route('GET',   '/finance/close/:month/revaluation', 'finance:read', ({ params }) => finClose.revaluationFor(params.month)),
  route('GET',   '/finance/close/:month/allowance', 'finance:read', ({ params }) => finClose.allowanceFor(params.month)),
  finWrite('POST',  '/finance/loss-rates', 'finance:close', 'finance.loss_rates', 'fin_settings', ({ body }) => finClose.setLossRates(body)),
  route('GET',   '/finance/years/:fy', 'finance:read', ({ params }) => finClose.yearState(params.fy)),
  finWrite('POST',  '/finance/years/:fy/close', 'finance:close', 'finance.year_close', 'fin_period', ({ user, params }) => finClose.closeYear(params.fy, user)),
  finWrite('POST',  '/finance/years/:fy/reopen', 'finance:close', 'finance.year_reopen', 'fin_period', ({ user, params, body }) => finClose.reopenYear(params.fy, body, user)),
  route('GET',   '/finance/recurring-journals', 'finance:read', () => finClose.listRecurringJournals()),
  finWrite('POST',  '/finance/recurring-journals', 'finance:post', 'finance.recurring_journal', 'fin_recurring_journal', ({ user, body }) => finClose.saveRecurringJournal(null, body, user)),
  finWrite('PATCH', '/finance/recurring-journals/:id', 'finance:post', 'finance.recurring_journal', 'fin_recurring_journal', ({ user, params, body }) => finClose.saveRecurringJournal(params.id, body, user)),
  route('GET',   '/finance/assets', 'finance:read', ({ query }) => finAssets.listAssets(query)),
  route('GET',   '/finance/assets/suggestions', 'finance:read', () => finAssets.assetSuggestions()),
  finWrite('POST',  '/finance/assets/suggestions/:id/dismiss', 'finance:write', 'finance.asset_not_asset', 'fin_expense', ({ params }) => finAssets.dismissSuggestion(params.id)),
  route('GET',   '/finance/assets/:id', 'finance:read', ({ params }) => finAssets.getAsset(params.id)),
  finWrite('POST',  '/finance/assets', 'finance:post', 'finance.asset_add', 'fin_asset', ({ user, body }) => finAssets.createAsset(body, user)),
  finWrite('PATCH', '/finance/assets/:id', 'finance:post', 'finance.asset_edit', 'fin_asset', ({ params, body }) => finAssets.updateAsset(params.id, body)),
  finWrite('POST',  '/finance/assets/:id/delete', 'finance:post', 'finance.asset_remove', 'fin_asset', ({ user, params, body }) => finAssets.deleteAsset(params.id, body, user)),
  finWrite('POST',  '/finance/assets/:id/dispose', 'finance:post', 'finance.asset_dispose', 'fin_asset', ({ user, params, body }) => finAssets.disposeAsset(params.id, body, user)),
  finWrite('POST',  '/finance/assets/:id/undo-disposal', 'finance:post', 'finance.asset_undo_disposal', 'fin_asset', ({ user, params, body }) => finAssets.undoDisposal(params.id, body, user)),
  route('GET',   '/finance/provisions', 'finance:read', () => finClose.listProvisions()),
  finWrite('POST',  '/finance/provisions', 'finance:post', 'finance.provision', 'fin_provision', ({ body }) => finClose.saveProvision(null, body)),
  finWrite('PATCH', '/finance/provisions/:id', 'finance:post', 'finance.provision', 'fin_provision', ({ params, body }) => finClose.saveProvision(params.id, body)),
  finWrite('POST',  '/finance/provisions/:id/moves', 'finance:post', 'finance.provision_move', 'fin_provision', ({ user, params, body }) => finClose.addProvisionMove(params.id, body, user)),
  finWrite('POST',  '/finance/provision-moves/:id/void', 'finance:post', 'finance.provision_move_void', 'fin_provision', ({ user, params, body }) => finClose.voidProvisionMove(params.id, body, user)),

  // ── Finance F4: bank reconciliation (statements are read in the browser; text only reaches this API) ──
  route('GET',   '/finance/bank/statements', 'finance:read', () => finBank.listStatements()),
  route('POST',  '/finance/bank/preview', 'finance:write', ({ body }) => finBank.previewStatement(body)),
  // Audited as a summary: the statement text carries full account numbers and never goes into the audit log
  route('POST',  '/finance/bank/statements', 'finance:post', async ({ user, body }) => {
    const r = await finBank.importStatement(body, user)
    await auth.audit(user, 'finance.bank_import', 'fin_bank_statement', r.id, { account: r.account, from: r.from, to: r.to, lines: r.lines.length, autoMatched: r.autoMatched, source: body.source })
    return r
  }),
  route('GET',   '/finance/bank/statements/:id', 'finance:read', ({ params }) => finBank.getStatement(params.id)),
  finWrite('DELETE', '/finance/bank/statements/:id', 'finance:post', 'finance.bank_delete', 'fin_bank_statement', ({ params }) => finBank.deleteStatement(params.id)),
  finWrite('POST',  '/finance/bank/statements/:id/auto-match', 'finance:post', 'finance.bank_automatch', 'fin_bank_statement', async ({ params }) => {
    const n = await finBank.autoMatch(params.id)
    return { ...(await finBank.getStatement(params.id)), autoMatched: n }
  }),
  finWrite('POST',  '/finance/bank/statements/:id/reconcile', 'finance:post', 'finance.bank_reconcile', 'fin_bank_statement', ({ user, params, body }) => finBank.setReconciled(params.id, body, user)),
  finWrite('POST',  '/finance/bank/lines/:id/match', 'finance:post', 'finance.bank_match', 'fin_bank_line', ({ user, params, body }) => finBank.matchLine(params.id, body.entryId, user)),
  finWrite('POST',  '/finance/bank/lines/:id/unmatch', 'finance:post', 'finance.bank_unmatch', 'fin_bank_line', ({ user, params }) => finBank.unmatchLine(params.id, user)),
  finWrite('POST',  '/finance/bank/lines/:id/ignore', 'finance:post', 'finance.bank_ignore', 'fin_bank_line', ({ user, params, body }) => finBank.ignoreLine(params.id, body, user)),
  finWrite('POST',  '/finance/bank/lines/:id/book', 'finance:post', 'finance.bank_book', 'fin_bank_line', ({ user, params, body }) => finBank.bookLine(params.id, body, user)),
  route('GET',   '/finance/bank/rules', 'finance:read', () => finBank.listRules()),
  finWrite('DELETE', '/finance/bank/rules/:id', 'finance:post', 'finance.bank_rule_delete', 'fin_bank_rule', ({ params }) => finBank.deleteRule(params.id)),
  route('GET',   '/finance/bank/orders', 'finance:read', ({ query }) => finBank.findOrders(query)),

  // ── Finance F2b: receipt and screenshot inbox ──
  route('GET',   '/finance/intake', 'finance:read', ({ query }) => finIntake.listItems(query)),
  route('GET',   '/finance/intake/:id', 'finance:read', ({ params }) => finIntake.getItem(params.id)),
  finWrite('POST',  '/finance/intake', 'finance:write', 'finance.intake_add', 'fin_intake', async ({ user, body }) => ({ items: await finIntake.addFiles(body.files || body.fileIds || [], user) })),
  route('POST',  '/finance/intake/known', 'finance:read', ({ body }) => finIntake.knownHashes(body.hashes)),
  finWrite('POST',  '/finance/intake/approve-ready', 'finance:post', 'finance.intake_bulk_approve', 'fin_intake', ({ user, body }) => finIntake.approveReady(body, user)),
  route('POST',  '/finance/intake/:id/read', 'finance:write', ({ params }) => finIntake.readItem(params.id)),
  finWrite('PATCH', '/finance/intake/:id', 'finance:write', 'finance.intake_edit', 'fin_intake', ({ params, body }) => finIntake.saveItem(params.id, body)),
  finWrite('POST',  '/finance/intake/:id/approve', 'finance:post', 'finance.intake_approve', 'fin_intake', ({ user, params, body }) => finIntake.approveItem(params.id, body, user)),
  finWrite('POST',  '/finance/intake/:id/reject', 'finance:write', 'finance.intake_reject', 'fin_intake', ({ user, params, body }) => finIntake.setItemStatus(params.id, 'Rejected', body, user)),
  finWrite('POST',  '/finance/intake/:id/park', 'finance:write', 'finance.intake_park', 'fin_intake', ({ user, params, body }) => finIntake.setItemStatus(params.id, 'Parked', body, user)),
  finWrite('POST',  '/finance/intake/:id/reopen', 'finance:write', 'finance.intake_reopen', 'fin_intake', ({ params }) => finIntake.reopenItem(params.id)),
  route('GET',   '/finance/intake-labels', 'finance:read', () => finIntake.listLabels()),
  finWrite('POST',  '/finance/intake-labels', 'finance:write', 'finance.intake_label', 'fin_intake_label', ({ body }) => finIntake.saveLabel(null, body)),
  finWrite('PATCH', '/finance/intake-labels/:id', 'finance:write', 'finance.intake_label', 'fin_intake_label', ({ params, body }) => finIntake.saveLabel(params.id, body)),

  // ── Product docs (owner only: docs:read is in no role but the owner's '*') ──
  route('GET',   '/docs', 'docs:read', () => docs.listDocs()),
  route('GET',   '/docs/:slug', 'docs:read', ({ params }) => docs.getDoc(params.slug)),

  // ── Staff accounts (owner) ────────────────────────────────
  route('GET',   '/users', 'users:manage', () => auth.listUsers()),
  route('POST',  '/users', 'users:manage', async ({ user, body }) => {
    const { user: created, tempPassword } = await auth.createUser(body)
    await auth.audit(user, 'user.create', 'user', created.id, body)
    return { ...created, invite: await sendTempPassword(created, tempPassword) }
  }),
  // A new temporary password by email: a lost invite, an expired one, or a forgotten password the owner resets
  route('POST',  '/users/:id/temp-password', 'users:manage', async ({ user, params }) => {
    const target = await auth.getUser(params.id)
    if (target.deleted) throw new auth.AuthError(404, 'User not found')
    if (target.id === user.id) throw new auth.AuthError(400, 'Change your own password from the menu under your name')
    if (!target.email) throw new auth.AuthError(400, 'Add an email for this login first')
    const temp = await auth.issueTempPassword(target.id)
    await auth.audit(user, 'user.temp_password', 'user', target.id)
    return { ...(await auth.getUser(target.id)), invite: await sendTempPassword(target, temp) }
  }),
  route('PATCH', '/users/:id', 'users:manage', async ({ user, params, body }) => {
    const updated = await auth.updateUser(params.id, body, user)
    await auth.audit(user, 'user.update', 'user', params.id, body)
    return updated
  }),
  route('DELETE', '/users/:id', 'users:manage', async ({ user, params }) => {
    const out = await auth.deleteUser(params.id, user)
    await auth.audit(user, 'user.delete', 'user', params.id, { name: out.name })
    return out
  }),
  // Roles: what each kind of login may open (Users › Roles)
  route('GET',    '/roles', 'users:manage', () => auth.listRoles()),
  route('POST',   '/roles', 'users:manage', async ({ user, body }) => {
    const created = await auth.createRole(body)
    await auth.audit(user, 'role.create', 'role', created.key, body)
    return created
  }),
  route('PATCH',  '/roles/:key', 'users:manage', async ({ user, params, body }) => {
    const updated = await auth.updateRole(params.key, body)
    await auth.audit(user, 'role.update', 'role', params.key, body)
    return updated
  }),
  route('DELETE', '/roles/:key', 'users:manage', async ({ user, params }) => {
    const out = await auth.deleteRole(params.key)
    await auth.audit(user, 'role.delete', 'role', params.key, null)
    return out
  }),
]

// Emails a login its temporary password. If email isn't set up or the send fails, the owner gets the password once
// on screen to pass on, so adding a login never depends on email working.
async function sendTempPassword(u, tempPassword) {
  if (!mail.mailConfigured()) return { emailed: false, tempPassword, reason: 'Email is not set up yet' }
  try {
    await mail.sendMail({ to: u.email, ...mail.inviteEmail({ name: u.name, username: u.username, tempPassword, hours: auth.TEMP_HOURS }) })
    return { emailed: true, to: u.email }
  } catch (err) {
    return { emailed: false, tempPassword, reason: err.message }
  }
}

// A login on a temporary password may only choose its own (and see who it is) until it has
const BEFORE_NEW_PASSWORD = ['/auth/me', '/auth/password']

const CLIENT_ERRORS = ['23514', '23505', '23503', '22P02']

const trackHost = () => { try { return new URL(process.env.PUBLIC_TRACK_URL).host.toLowerCase() } catch { return null } }
export const onTrackingSite = (req) => {
  const h = trackHost()
  return !!h && String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase().split(',')[0].trim() === h
}

export async function handleApi(req, res) {
  const url = new URL(req.url, 'http://local')
  const path = url.pathname.replace(/^\/api/, '') || '/'
  const send = (status, data) => (data === undefined ? res.status(status).end() : res.status(status).json(data))
  res.setHeader('Cache-Control', 'no-store')

  let match, params
  const sameVerb = []
  for (const r of ROUTES) {
    const m = r.pattern.exec(path)
    if (!m) continue
    if (r.method !== req.method) { sameVerb.push(r.method); continue }
    match = r
    params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]))
    break
  }
  if (!match) return sameVerb.length ? send(405, { error: 'Method not allowed' }) : send(404, { error: 'Not found' })
  // The customers' tracking address (PUBLIC_TRACK_URL) only serves the tracking page: no login, no CRM data
  if (onTrackingSite(req) && !path.startsWith('/public/track/')) return send(404, { error: 'Not found' })

  // Cross-site form posts can't send JSON, so requiring it blocks CSRF on cookie-authenticated writes
  if (req.method !== 'GET' && !(req.headers['content-type'] || '').includes('application/json'))
    return send(415, { error: 'Content-Type must be application/json' })

  try {
    let user = null
    if (match.permission !== 'public') {
      user = await auth.userFromToken(auth.readCookie(req))
      if (!user) return send(401, { error: 'Please log in' })
      if (user.mustChangePassword && !BEFORE_NEW_PASSWORD.includes(path))
        return send(403, { error: 'Choose your own password first' })
      if (match.permission !== 'login' && !auth.can(user, match.permission))
        return send(403, { error: "You don't have access to this" })
    }
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
    const query = Object.fromEntries(url.searchParams)
    const result = await match.fn({ req, res, user, params, body, query })
    return send(result === undefined ? 204 : req.method === 'POST' && !path.startsWith('/auth') ? 201 : 200, result)
  } catch (err) {
    if (err.code === '23514' && /discounts_within_price/.test(err.message)) err.message = 'Discounts cannot be more than the price'
    const status = err.status || (CLIENT_ERRORS.includes(err.code) ? 400 : 500)
    if (status >= 500) console.error(`[api ${req.method} ${path}]`, err)
    // Messages we raise on purpose (HttpError) are safe to show, even for 5xx like "Shopify refused the connection"
    const expose = status < 500 || err instanceof db.HttpError
    return send(status, { error: expose ? err.message : 'Something went wrong on the server' })
  }
}
