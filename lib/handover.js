// Orders that don't go by courier: the customer collects from the studio (pickup), or the studio's own rider or
// staff take it (hand delivery). Handing over is one step, payment another, because the money often comes later:
//   handOver   the day it was collected or delivered and who by; the money received then, if any (a customer
//              payment, recorded as on the Payments card). Fully paid → Paid; anything still owed → Payment Pending.
//   settleIfPaid  a Payment Pending order whose last payment clears the balance becomes Paid on that payment's
//              date (called after a payment is recorded, for any order).
// The studio's address and timings for the "ready for pickup" message are kept here too (Settings › Studio details).
import { neon } from '@neondatabase/serverless'
import { HttpError, updateOrder, getOrder, blank } from './db.js'
import { audit } from './auth.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')
export const FULFILMENTS = ['courier', 'pickup', 'hand_delivery']

export async function handOver(id, body = {}, user) {
  const o = await getOrder(id)
  if (['Cancelled', 'Returned'].includes(o.status)) throw new HttpError(400, `The order is ${o.status.toLowerCase()}`)
  if (o.handedOverOn) throw new HttpError(400, `Already handed over on ${o.handedOverOn}`)
  if (o.shipment?.bookedAt) throw new HttpError(400, 'This order is booked with a courier: the courier delivers it')
  const fulfilment = body.fulfilment && body.fulfilment !== 'courier' ? body.fulfilment : o.fulfilment !== 'courier' ? o.fulfilment : 'pickup'
  if (!FULFILMENTS.includes(fulfilment)) throw new HttpError(400, 'Collected from the studio, or hand-delivered')
  const on = blank(body.on) || today()
  if (!isDate(on)) throw new HttpError(400, 'Choose the day it was handed over')
  if (on > today()) throw new HttpError(400, 'That date is in the future')
  const by = blank(body.by)

  // The money received at hand-over, if any: a customer payment like any other
  const pay = body.payment && Number(body.payment.amount) > 0 ? body.payment : null
  if (pay) {
    if (o.orderType === 'PR') throw new HttpError(400, 'A PR / gift order takes no payment')
    if (Number(pay.amount) > Number(o.balanceDue) + 0.5) throw new HttpError(400, `That is more than the ${o.balanceDue} still owed`)
    const { addPayment } = await import('./finance/sales.js')
    await addPayment(o.id, { paidOn: blank(pay.paidOn) || on, amount: pay.amount, method: pay.method, reference: pay.reference,
      notes: blank(pay.notes) || `Received at ${fulfilment === 'pickup' ? 'pickup' : 'hand delivery'}` }, user)
  }

  await sql`UPDATE orders SET fulfilment = ${fulfilment}, handed_over_on = ${on}::date, handed_over_by = ${by}, updated_by = ${user?.id ?? null} WHERE id = ${o.id}`
  const now = await getOrder(o.id)
  // Fully paid: Paid on the day the last money came in (or the hand-over day). Anything owed: Payment Pending.
  const owed = o.orderType !== 'PR' && Number(now.balanceDue) > 0
  const paidOn = pay ? blank(pay.paidOn) || on : (await lastPaymentDate(o.id)) || on
  const next = owed ? { status: 'Payment Pending' } : { status: 'Paid', paidOn: paidOn > on ? paidOn : on }
  if (now.status !== next.status) await updateOrder(o.id, next, user)
  await audit(user, 'order.handover', 'order', o.id, { fulfilment, on, by, ...(pay ? { payment: { amount: pay.amount, method: pay.method } } : {}), status: next.status }).catch(() => {})
  await afterChange(o.id, next.status, user)
  return getOrder(o.id)
}

const lastPaymentDate = async (orderId) => {
  const [r] = await sql`SELECT max(paid_on)::text AS d FROM customer_payments WHERE order_id = ${orderId} AND amount > 0`
  return r?.d || null
}

// The books, and a website order in Shopify: fulfilled (no tracking number), and paid once Paid
async function afterChange(orderId, status, user) {
  const { afterOrderChange } = await import('./finance/sales.js')
  await afterOrderChange(orderId, user)
  const o = await getOrder(orderId)
  if (!o.shopifyOrderId) return
  const sync = await import('./shopifySync.js')
  await sync.quietly('fulfil', orderId, () => sync.fulfilWithoutTracking(orderId, user), user)
  if (status === 'Paid') await sync.quietly('mark paid', orderId, () => sync.markPaid(orderId, user), user)
}

// After a payment is recorded: a Payment Pending order now fully paid becomes Paid, on that payment's date
export async function settleIfPaid(orderId, user) {
  const [o] = await sql`SELECT id, status, order_type, balance_due_pkr FROM orders WHERE id = ${orderId}`
  if (!o || o.status !== 'Payment Pending' || o.order_type === 'PR' || Number(o.balance_due_pkr) > 0) return null
  const paidOn = (await lastPaymentDate(o.id)) || today()
  await updateOrder(o.id, { status: 'Paid', paidOn: paidOn > today() ? today() : paidOn }, user)
  await audit(user, 'order.update', 'order', o.id, { status: 'Paid', paidOn, via: 'balance paid' }).catch(() => {})
  await afterChange(o.id, 'Paid', user)
  return { status: 'Paid', paidOn }
}

// ── Studio details (Settings › Studio details) ─────────────────────────
export async function studioDetails() {
  const [r] = await sql`SELECT value FROM app_state WHERE key = 'studio_details'`
  return { address: r?.value?.address || '', timings: r?.value?.timings || '' }
}
export async function saveStudioDetails(b = {}, user) {
  const v = { address: String(b.address || '').trim().slice(0, 600), timings: String(b.timings || '').trim().slice(0, 300) }
  await sql`INSERT INTO app_state (key, value, updated_at) VALUES ('studio_details', ${JSON.stringify(v)}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`
  await audit(user, 'settings.studio_details', 'settings', null, v).catch(() => {})
  return v
}
