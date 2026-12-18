// Keeps the Shopify order in step with the CRM, for website orders (orders with a Shopify id):
//   - booked with a courier (or a tracking number added) → Shopify fulfilled, with the courier's tracking number and the
//     customer's tracking link; an order fulfilled by hand in Shopify just gets the tracking added
//   - the courier says Delivered → Shopify shows Delivered
//   - marked Paid in the CRM → Shopify marked as paid
//   - imported into the CRM → tagged "Confirmed"
// Shopify sends the customer nothing (Koko messages them on WhatsApp). Each step needs write access on the
// Shopify app; without it the step is skipped quietly, so nothing in the CRM waits on Shopify. What was done
// is kept in the audit log (shopify.*), which is also how a step is never repeated.
import { neon } from '@neondatabase/serverless'
import { gql } from './shopify.js'
import { getOrder } from './db.js'
import { audit } from './auth.js'

const sql = neon(process.env.DATABASE_URL)
const FULFIL = 'write_merchant_managed_fulfillment_orders', ORDERS = 'write_orders'
const gidOf = (id) => (String(id).startsWith('gid://') ? String(id) : `gid://shopify/Order/${id}`)
const errorsOf = (r) => (r?.userErrors || []).map((e) => e.message).join('; ')

// The app's access, read once every 10 minutes
let scopes = null
async function access() {
  if (scopes && scopes.until > Date.now()) return scopes.set
  const d = await gql('{ currentAppInstallation { accessScopes { handle } } }')
  scopes = { set: new Set(d.currentAppInstallation.accessScopes.map((s) => s.handle)), until: Date.now() + 600e3 }
  return scopes.set
}
export const resetAccessCache = () => { scopes = null }

const doneBefore = async (orderId, action, detail) => {
  const [r] = await sql`SELECT 1 FROM audit_log WHERE action = ${action} AND entity = 'order' AND entity_id = ${String(orderId)}
    AND (${detail ?? null}::text IS NULL OR changes->>'tracking' = ${detail ?? null}) LIMIT 1`
  return !!r
}
// The parcel's stage, as the courier's connector worked it out
const delivered = (o) => o.shipment?.stage === 'Delivered'

// Fulfilled with tracking, then Delivered when the courier says so. Safe to call often: it asks Shopify only when
// there is something left to do.
export async function syncShipment(orderId, user = null) {
  const o = await getOrder(orderId)
  if (!o.shopifyOrderId || !o.trackingNumber) return { skipped: 'not a website order with a tracking number' }
  const needFulfil = !(await doneBefore(o.id, 'shopify.fulfilled', o.trackingNumber))
  const needDelivered = delivered(o) && !(await doneBefore(o.id, 'shopify.delivered', o.trackingNumber))
  if (!needFulfil && !needDelivered) return { skipped: 'already in step' }
  if (!(await access()).has(FULFIL)) return { skipped: 'the Shopify app has no fulfilment access yet' }

  const d = await gql(`query($id: ID!) { order(id: $id) {
      fulfillments(first: 10) { id displayStatus createdAt trackingInfo { number } }
      fulfillmentOrders(first: 10) { nodes { id status } } } }`, { id: gidOf(o.shopifyOrderId) })
  if (!d.order) return { skipped: 'Shopify order not found' }
  const done = []
  let f = d.order.fulfillments.find((x) => x.trackingInfo.some((t) => t.number === o.trackingNumber))
  const { shareUrl } = await import('./orderShare.js')
  const info = { company: o.shipment?.courierName || 'Courier', number: o.trackingNumber, url: shareUrl(o.id, `https://${process.env.CRM_HOST || 'crm.kokoatelier.com'}`) }

  if (!f) {
    // Fulfilled by hand in Shopify without tracking: add the tracking to that fulfilment
    const bare = d.order.fulfillments.filter((x) => !x.trackingInfo.length).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    if (bare) {
      const r = (await gql(`mutation($id: ID!, $t: FulfillmentTrackingInput!) {
          fulfillmentTrackingInfoUpdate(fulfillmentId: $id, trackingInfoInput: $t, notifyCustomer: false) { fulfillment { id displayStatus } userErrors { message } } }`,
        { id: bare.id, t: info })).fulfillmentTrackingInfoUpdate
      if (errorsOf(r)) throw new Error(`Shopify: ${errorsOf(r)}`)
      f = { ...bare, displayStatus: r.fulfillment.displayStatus }
      done.push('tracking added')
    } else {
      const open = d.order.fulfillmentOrders.nodes.filter((x) => ['OPEN', 'IN_PROGRESS', 'SCHEDULED'].includes(x.status))
      if (!open.length) return { skipped: 'nothing left to fulfil in Shopify' }
      const r = (await gql(`mutation($f: FulfillmentInput!) {
          fulfillmentCreate(fulfillment: $f) { fulfillment { id displayStatus } userErrors { message } } }`,
        { f: { lineItemsByFulfillmentOrder: open.map((x) => ({ fulfillmentOrderId: x.id })), trackingInfo: info, notifyCustomer: false } })).fulfillmentCreate
      if (errorsOf(r)) throw new Error(`Shopify: ${errorsOf(r)}`)
      f = r.fulfillment
      done.push('fulfilled')
    }
  }
  if (needFulfil) await audit(user, 'shopify.fulfilled', 'order', o.id, { tracking: o.trackingNumber, shopify: o.shopifyOrderNumber, done })

  if (delivered(o) && f.displayStatus !== 'DELIVERED' && needDelivered) {
    const r = (await gql(`mutation($e: FulfillmentEventInput!) { fulfillmentEventCreate(fulfillmentEvent: $e) { fulfillmentEvent { id } userErrors { message } } }`,
      { e: { fulfillmentId: f.id, status: 'DELIVERED', happenedAt: o.shipment?.statusAt || new Date().toISOString() } })).fulfillmentEventCreate
    if (errorsOf(r)) throw new Error(`Shopify: ${errorsOf(r)}`)
    done.push('delivered')
  }
  if (needDelivered) await audit(user, 'shopify.delivered', 'order', o.id, { tracking: o.trackingNumber, shopify: o.shopifyOrderNumber })
  return { done }
}

// Collected from the studio or hand-delivered (lib/handover.js): fulfilled in Shopify with no tracking number,
// once, and without emailing the customer
export async function fulfilWithoutTracking(orderId, user = null) {
  const o = await getOrder(orderId)
  if (!o.shopifyOrderId || !o.handedOverOn) return { skipped: 'not a website order handed over in the studio' }
  if (await doneBefore(o.id, 'shopify.fulfilled', 'handover')) return { skipped: 'already in step' }
  if (!(await access()).has(FULFIL)) return { skipped: 'the Shopify app has no fulfilment access yet' }
  const d = await gql(`query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status } } } }`, { id: gidOf(o.shopifyOrderId) })
  if (!d.order) return { skipped: 'Shopify order not found' }
  const open = d.order.fulfillmentOrders.nodes.filter((x) => ['OPEN', 'IN_PROGRESS', 'SCHEDULED'].includes(x.status))
  if (open.length) {
    const r = (await gql(`mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { fulfillment { id displayStatus } userErrors { message } } }`,
      { f: { lineItemsByFulfillmentOrder: open.map((x) => ({ fulfillmentOrderId: x.id })), notifyCustomer: false } })).fulfillmentCreate
    if (errorsOf(r)) throw new Error(`Shopify: ${errorsOf(r)}`)
  }
  await audit(user, 'shopify.fulfilled', 'order', o.id, { tracking: 'handover', shopify: o.shopifyOrderNumber, done: open.length ? ['fulfilled'] : ['already fulfilled'] })
  return { done: open.length ? ['fulfilled'] : [] }
}

// Marked Paid in the CRM → paid in Shopify
export async function markPaid(orderId, user = null) {
  const o = await getOrder(orderId)
  if (!o.shopifyOrderId) return { skipped: 'not a website order' }
  if (!(await access()).has(ORDERS)) return { skipped: 'the Shopify app has no order write access yet' }
  const d = await gql('query($id: ID!) { order(id: $id) { displayFinancialStatus canMarkAsPaid } }', { id: gidOf(o.shopifyOrderId) })
  if (!d.order) return { skipped: 'Shopify order not found' }
  if (d.order.displayFinancialStatus === 'PAID' || !d.order.canMarkAsPaid) return { skipped: `already ${d.order.displayFinancialStatus.toLowerCase()}` }
  const r = (await gql('mutation($i: OrderMarkAsPaidInput!) { orderMarkAsPaid(input: $i) { order { displayFinancialStatus } userErrors { message } } }',
    { i: { id: gidOf(o.shopifyOrderId) } })).orderMarkAsPaid
  if (errorsOf(r)) throw new Error(`Shopify: ${errorsOf(r)}`)
  await audit(user, 'shopify.paid', 'order', o.id, { shopify: o.shopifyOrderNumber })
  return { done: ['paid'] }
}

// Imported into the CRM → tagged "Confirmed" in Shopify
export async function tagConfirmed(shopifyOrderId) {
  if (!(await access()).has(ORDERS)) return { skipped: 'the Shopify app has no order write access yet' }
  const r = (await gql('mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { message } } }',
    { id: gidOf(shopifyOrderId), tags: ['Confirmed'] })).tagsAdd
  if (errorsOf(r)) throw new Error(`Shopify: ${errorsOf(r)}`)
  return { done: ['tagged Confirmed'] }
}

// Never lets a Shopify problem stop the CRM action that triggered it: the problem goes to the audit log
export async function quietly(what, orderId, fn, user = null) {
  try { return await fn() } catch (err) {
    await audit(user, 'shopify.sync_failed', 'order', orderId, { what, error: String(err.message || err).slice(0, 300) }).catch(() => {})
    return { failed: err.message }
  }
}
