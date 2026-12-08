// Shopify follows the CRM (lib/shopifySync.js): fulfilled with the courier's tracking, Delivered, Paid, and the
// "Confirmed" tag on import. Shopify is never called: fetch is replaced by a fake store that records what
// was asked. Runs ONLY on koko_finance_dev. Run: npm run test:finance
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

const devUrl = process.env.FINANCE_DEV_DATABASE_URL
if (!devUrl || new URL(devUrl).pathname !== '/koko_finance_dev') throw new Error('FINANCE_DEV_DATABASE_URL must point at koko_finance_dev')
process.env.DATABASE_URL = devUrl
process.env.SHOPIFY_SHOP = 'koko-test.myshopify.com'
process.env.SHOPIFY_CLIENT_ID = 'test-id'
process.env.SHOPIFY_CLIENT_SECRET = 'test-secret'

const { neon } = await import('@neondatabase/serverless')
const db = await import('../../lib/db.js')
const ship = await import('../../lib/shipments.js')
const sync = await import('../../lib/shopifySync.js')
const sql = neon(devUrl)
const RUN = Date.now().toString(36)
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const SHOP_ID = String(9000000000000 + Math.floor(Math.random() * 1e9))
let owner, product, order

// ── Fake Shopify store ──
let scopes = ['read_orders']
const store = { financial: 'PENDING', fulfillments: [], fulfillmentOrders: [{ id: 'gid://shopify/FulfillmentOrder/1', status: 'OPEN' }], tags: [] }
const calls = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.host !== 'koko-test.myshopify.com') return realFetch(url, init)
  const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
  if (u.pathname.endsWith('/access_token')) return json({ access_token: 'tok', expires_in: 86400 })
  const { query, variables } = JSON.parse(init.body)
  const op = (query.match(/(currentAppInstallation|fulfillmentTrackingInfoUpdate|fulfillmentCreate|fulfillmentEventCreate|orderMarkAsPaid|tagsAdd|order\()/) || [])[1]
  calls.push({ op, variables })
  switch (op) {
    case 'currentAppInstallation': return json({ data: { currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } } })
    case 'order(': return json({ data: { order: { displayFinancialStatus: store.financial, canMarkAsPaid: store.financial !== 'PAID',
      fulfillments: store.fulfillments, fulfillmentOrders: { nodes: store.fulfillmentOrders } } } })
    case 'fulfillmentCreate': {
      const f = { id: 'gid://shopify/Fulfillment/7', displayStatus: 'FULFILLED', createdAt: new Date().toISOString(), trackingInfo: [variables.f.trackingInfo] }
      store.fulfillments.push(f); store.fulfillmentOrders = []
      return json({ data: { fulfillmentCreate: { fulfillment: f, userErrors: [] } } })
    }
    case 'fulfillmentTrackingInfoUpdate': {
      const f = store.fulfillments.find((x) => x.id === variables.id); f.trackingInfo = [variables.t]
      return json({ data: { fulfillmentTrackingInfoUpdate: { fulfillment: f, userErrors: [] } } })
    }
    case 'fulfillmentEventCreate': {
      store.fulfillments.find((x) => x.id === variables.e.fulfillmentId).displayStatus = 'DELIVERED'
      return json({ data: { fulfillmentEventCreate: { fulfillmentEvent: { id: 'e1' }, userErrors: [] } } })
    }
    case 'orderMarkAsPaid': store.financial = 'PAID'; return json({ data: { orderMarkAsPaid: { order: { displayFinancialStatus: 'PAID' }, userErrors: [] } } })
    case 'tagsAdd': store.tags.push(...variables.tags); return json({ data: { tagsAdd: { userErrors: [] } } })
  }
  return json({ errors: [{ message: `fake store: unknown query` }] })
}
after(async () => {
  globalThis.fetch = realFetch
  await sql`DELETE FROM audit_log WHERE entity = 'order' AND entity_id = ${order?.id ?? ''} AND action LIKE 'shopify.%'`
})

before(async () => {
  await sql`INSERT INTO users (username, name, role, password_hash) SELECT 'fin_test_owner', 'fin_test_owner', 'owner', 'x' WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(username) = 'fin_test_owner')`
  ;[owner] = await sql`SELECT id, username, name, role FROM users WHERE username = 'fin_test_owner'`
  ;[product] = await sql`INSERT INTO products (name, price_pkr) VALUES (${`TEST ShopSync ${RUN}`}, 14500) RETURNING id`
  // Earlier runs' test orders let go of the test Shopify number, so this run can use it
  await sql`UPDATE orders SET shopify_order_number = NULL, shopify_order_id = NULL WHERE shopify_order_number = '#9998'
    AND customer_id IN (SELECT id FROM customers WHERE name LIKE 'TEST ShopSync %')`
  // …and its test tracking numbers (each courier takes a number once)
  await sql`UPDATE shipments SET tracking_number = tracking_number || '-run' || id, cancelled_at = coalesce(cancelled_at, now())
    WHERE tracking_number IN ('22300000000001', '22300000000002')
      AND order_id IN (SELECT o.id FROM orders o JOIN customers c ON c.id = o.customer_id WHERE c.name LIKE 'TEST ShopSync %')`
  order = await db.createOrder({ customer: `TEST ShopSync ${RUN}`, channel: 'Shopify', orderDate: TODAY, shopifyOrderId: SHOP_ID, shopifyOrderNumber: '#9998',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 14500 }], amount: 14500, advancePaid: 0 }, owner)
})

test('without write access nothing is sent to Shopify and the CRM carries on', async () => {
  await ship.setTracking(order.id, '22300000000001', owner, 'trax'); await db.updateOrder(order.id, { trackingNumber: '22300000000001' }, owner)
  const r = await sync.syncShipment(order.id, owner)
  assert.match(r.skipped, /no fulfilment access/)
  assert.match((await sync.markPaid(order.id, owner)).skipped, /no order write access/)
  assert.ok(!calls.some((c) => /Create|Update|MarkAsPaid|tagsAdd/.test(c.op || '')), 'no writes')
})

test('with access: fulfilled with Trax tracking and the customer link, no customer email; then Delivered once', async () => {
  scopes = ['read_orders', 'write_merchant_managed_fulfillment_orders', 'write_orders', 'write_fulfillments']; sync.resetAccessCache()
  const r = await sync.syncShipment(order.id, owner)
  assert.deepEqual(r.done, ['fulfilled'])
  const c = calls.find((x) => x.op === 'fulfillmentCreate').variables.f
  assert.equal(c.notifyCustomer, false)
  assert.equal(c.trackingInfo.company, 'Trax'); assert.equal(c.trackingInfo.number, '22300000000001')
  assert.match(c.trackingInfo.url, /\/t\/[A-Za-z0-9_-]{30}$|^https:\/\/track\./)
  // Nothing new to do: Shopify isn't asked again
  const before = calls.length
  assert.match((await sync.syncShipment(order.id, owner)).skipped, /already in step/)
  assert.equal(calls.length, before)
  // Trax says Delivered
  await sql`UPDATE shipments SET status = 'Shipment - Delivered', status_at = now(), stage = 'Delivered' WHERE order_id = ${order.id} AND cancelled_at IS NULL`
  assert.deepEqual((await sync.syncShipment(order.id, owner)).done, ['delivered'])
  assert.equal(store.fulfillments[0].displayStatus, 'DELIVERED')
  assert.match((await sync.syncShipment(order.id, owner)).skipped, /already in step/)
})

test('an order fulfilled by hand in Shopify gets the tracking number added instead of a second fulfilment', async () => {
  store.fulfillments = [{ id: 'gid://shopify/Fulfillment/8', displayStatus: 'FULFILLED', createdAt: new Date().toISOString(), trackingInfo: [] }]
  store.fulfillmentOrders = []
  await ship.setTracking(order.id, '22300000000002', owner, 'trax'); await db.updateOrder(order.id, { trackingNumber: '22300000000002' }, owner)
  await sql`UPDATE shipments SET status = 'Shipment - In Transit', stage = 'In transit' WHERE order_id = ${order.id} AND cancelled_at IS NULL`
  assert.deepEqual((await sync.syncShipment(order.id, owner)).done, ['tracking added'])
  assert.equal(store.fulfillments.length, 1)
  assert.equal(store.fulfillments[0].trackingInfo[0].number, '22300000000002')
})

test('marked Paid in the CRM → paid in Shopify, once', async () => {
  assert.deepEqual((await sync.markPaid(order.id, owner)).done, ['paid'])
  assert.equal(store.financial, 'PAID')
  assert.match((await sync.markPaid(order.id, owner)).skipped, /already paid/)
})

test('imported order → tagged Confirmed; a Shopify failure never stops the CRM', async () => {
  assert.deepEqual((await sync.tagConfirmed(SHOP_ID)).done, ['tagged Confirmed'])
  assert.deepEqual(store.tags, ['Confirmed'])
  const r = await sync.quietly('test', order.id, async () => { throw new Error('Shopify down') }, owner)
  assert.equal(r.failed, 'Shopify down')
  const [a] = await sql`SELECT changes FROM audit_log WHERE action = 'shopify.sync_failed' AND entity_id = ${order.id}`
  assert.equal(a.changes.error, 'Shopify down')
})
