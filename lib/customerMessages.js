// Customer WhatsApp messages (one click: the studio sends them from WhatsApp, the CRM writes them and keeps
// note of what was sent). Three moments in an order:
//   confirm   the order is in: greeting, items, payment and the order's page (track.kokoatelier.com)
//   tracking  booked with Trax: the owner's "Great news! …" wording with the same link
//   retry     only if Trax reports a failed delivery attempt: a good time, or confirm the address
//   thanks    Trax delivered: thank you, and tag us on Instagram
// An order collected from the studio (pickup) or delivered by the studio's own team (hand delivery) has no courier:
// its second message says it is ready (with the studio's address and timings for a pickup) and the thank you
// follows the hand-over (lib/handover.js).
// "Sent" is the click in the CRM (audit_log order.message_<step>); WhatsApp itself can't tell the CRM.
import { neon } from '@neondatabase/serverless'
import { HttpError, getOrder } from './db.js'
import { shareUrl } from './orderShare.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)

export const INSTAGRAM = '@kokoatelierpk'
export const WEBSITE = 'www.kokoatelier.com'
export const STEPS = [
  { key: 'confirm', label: 'Order confirmation' },
  { key: 'tracking', label: 'Tracking link' },
  { key: 'retry', label: 'Failed delivery' },
  { key: 'thanks', label: 'Thank you' },
]

const pkr = (v) => `PKR ${Math.round(Number(v) || 0).toLocaleString('en-PK')}`
const longDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Karachi' }) : '')
const firstName = (name) => String(name || '').trim().replace(/^(mrs?|ms|miss|dr)\.?\s+/i, '').split(/\s+/)[0] || 'there'
// Where the parcel is, in the CRM's stages (set by the courier's connector): delivered, or a failed attempt
// (customer not available, phone off, refused, address not found…)
const stage = (o) => o.shipment?.stage || ''
export const failedAttempt = (o) => stage(o) === 'Delivery problem'
const delivered = (o) => stage(o) === 'Delivered'
const byCourier = (o) => (o.fulfilment || 'courier') === 'courier'
const handedOver = (o) => (byCourier(o) ? delivered(o) : !!o.handedOverOn)
const READY_STATUSES = ['Ready', 'Payment Pending', 'Paid', 'Out for Delivery']
// What the second message is called for this order
export const secondLabel = (o) => (byCourier(o) ? 'Tracking link' : o.fulfilment === 'pickup' ? 'Ready for pickup' : 'Ready for delivery')
const courierOf = (o) => o.shipment?.courierName || 'our courier'
const SIGN = `*Koko Atelier*\n${WEBSITE} | Instagram ${INSTAGRAM}`

// The messages, in WhatsApp's formatting (*bold*). Pure: the order and its page link in, text out.
export function messages(o, link, studio = {}) {
  const items = (o.items || []).map((i) => `• ${i.product}${i.size ? ` – Size ${i.size}` : ''}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join('\n') || `• ${o.product || 'Your outfit'}`
  const gift = o.orderType === 'PR'
  const payment = gift ? '' : o.balanceDue > 0
    ? `*Payment*\nTotal: ${pkr(o.amount)}\n${o.advancePaid > 0 ? `Advance paid: ${pkr(o.advancePaid)}\n` : ''}Balance on delivery: ${pkr(o.balanceDue)}`
    : `*Payment*\nTotal: ${pkr(o.amount)}\nFully paid. Nothing to pay on delivery.`
  const confirm = [
    `Hi ${firstName(o.customer)},`,
    `Thank you for shopping with *Koko Atelier*! Your order *${o.orderNumber}* is confirmed.`,
    `*Your order*\n${items}`,
    payment,
    o.deliveryDate ? `*Expected delivery:* ${longDate(o.deliveryDate)}` : '',
    `View your order anytime:\n${link}`,
    SIGN,
  ].filter(Boolean).join('\n\n')
  const owed = gift ? '' : o.balanceDue > 0 ? `*Balance to pay:* ${pkr(o.balanceDue)}${o.fulfilment === 'pickup' ? ' (at the studio, or by bank transfer)' : ' (on delivery, or by bank transfer)'}` : '*Payment:* fully paid, thank you.'
  const where = [studio.address, studio.timings].filter(Boolean).join('\n')
  const tracking = byCourier(o)
    // The owner's wording, unchanged
    ? `Great news! Your order is on its way. You can track your shipment here:\n${link}`
    : o.fulfilment === 'pickup'
      ? [`Hi ${firstName(o.customer)},`, `Great news! Your *Koko Atelier* order *${o.orderNumber}* is ready for pickup.`, `*Your order*\n${items}`, owed,
        where ? `*Pickup from*\n${where}` : 'Please message us to arrange a convenient time to collect it.', `View your order:\n${link}`, SIGN].filter(Boolean).join('\n\n')
      : [`Hi ${firstName(o.customer)},`, `Great news! Your *Koko Atelier* order *${o.orderNumber}* is ready, and our team will deliver it to you${o.deliveryDate ? ` by ${longDate(o.deliveryDate)}` : ' shortly'}.`,
        `*Your order*\n${items}`, owed, `View your order:\n${link}`, SIGN].filter(Boolean).join('\n\n')
  const retry = [
    `Hi ${firstName(o.customer)},`,
    `Our courier (${courierOf(o)}) tried to deliver your *Koko Atelier* order *${o.orderNumber}* but could not complete the delivery.`,
    `Please reply with a good time for delivery, or confirm your address and phone number, and we will arrange it again.`,
    `Track your order:\n${link}`,
    SIGN,
  ].join('\n\n')
  const thanks = [
    `Hi ${firstName(o.customer)},`,
    byCourier(o) || o.fulfilment === 'hand_delivery' ? `Your *Koko Atelier* order *${o.orderNumber}* has been delivered. We hope you love it!`
      : `Thank you for collecting your *Koko Atelier* order *${o.orderNumber}*. We hope you love it!`,
    `We would love to see you wearing it. Share a picture on Instagram and tag us *${INSTAGRAM}*.`,
    `Thank you for choosing Koko Atelier.\n${WEBSITE}`,
  ].join('\n\n')
  return { confirm, tracking, retry, thanks }
}

// When each message can go: confirm once the order is in, tracking once booked, thanks once delivered
export function readiness(o) {
  const open = !['Cancelled', 'Returned'].includes(o.status)
  return {
    confirm: open ? null : 'The order is cancelled or returned',
    tracking: !open ? 'The order is cancelled or returned' : byCourier(o) ? (o.trackingNumber ? null : 'Not booked with a courier yet')
      : READY_STATUSES.includes(o.status) || o.handedOverOn ? null : 'The order is not ready yet',
    retry: !open ? 'The order is cancelled or returned' : !byCourier(o) ? 'Only for courier deliveries' : failedAttempt(o) ? null : 'Only if the courier reports a failed delivery',
    thanks: !open ? 'The order is cancelled or returned' : handedOver(o) ? null
      : byCourier(o) ? `${o.shipment ? o.shipment.courierName : 'The courier'} has not delivered it yet` : o.fulfilment === 'pickup' ? 'Not collected yet' : 'Not delivered yet',
  }
}

// WhatsApp wants the number in international form, without + (Pakistan 03… → 923…)
export function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.startsWith('0')) d = '92' + d.slice(1)
  return d.length >= 11 ? d : ''
}

async function sentFor(ids) {
  if (!ids.length) return []
  return sql`SELECT a.entity_id, a.action, a.at, u.name AS by FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.entity = 'order' AND a.entity_id = ANY(${ids.map(String)}) AND a.action IN ('order.message_confirm', 'order.message_tracking', 'order.message_retry', 'order.message_thanks')
    ORDER BY a.at DESC`
}

// One order: the three messages, whether each can go yet, and when it was sent
export async function forOrder(id, origin) {
  const o = await getOrder(id)
  const link = shareUrl(o.id, origin)
  const { studioDetails } = await import('./handover.js')
  const text = messages(o, link, await studioDetails())
  const ready = readiness(o)
  const sent = await sentFor([o.id])
  const wa = waNumber(o.phone)
  return {
    phone: o.phone, wa, link,
    steps: STEPS.map((s) => {
      let last = sent.find((x) => x.action === `order.message_${s.key}`)
      // A failed delivery can happen again: a message sent before the latest attempt doesn't count
      if (s.key === 'retry' && last && !ready.retry && o.shipment?.statusAt && new Date(last.at) < new Date(o.shipment.statusAt)) last = null
      return { ...s, label: s.key === 'tracking' ? secondLabel(o) : s.label, optional: s.key === 'retry', hidden: s.key === 'retry' && !byCourier(o), text: text[s.key], blocked: ready[s.key] || (wa ? null : 'No WhatsApp number on the order'), sentAt: last?.at || null, sentBy: last?.by || null }
    }),
  }
}

export async function markSent(id, step, user, audit) {
  if (!STEPS.some((s) => s.key === step)) throw new HttpError(400, 'Unknown message')
  const o = await getOrder(id)
  await audit(user, `order.message_${step}`, 'order', o.id, { orderNumber: o.orderNumber })
  return { step, sentAt: new Date().toISOString() }
}

// Messages waiting to go: new orders to confirm (last 14 days), parcels to send tracking for (booked in the
// last 14 days), deliveries to thank (delivered in the last 30 days)
export async function pending() {
  const rows = await sql`SELECT o.id, o.order_number, o.status, o.order_date, o.created_at, o.tracking_number, sh.booked_at, sh.created_at AS shipment_at, sh.status AS ship_status, sh.status_at, sh.stage,
      o.fulfilment, o.handed_over_on, o.status_changed_on, c.name AS customer, c.phone
    FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN shipments sh ON sh.order_id = o.id AND sh.cancelled_at IS NULL
    WHERE o.status NOT IN ('Cancelled', 'Returned')
      AND (o.created_at > now() - interval '14 days' OR sh.created_at > now() - interval '14 days' OR sh.status_at > now() - interval '30 days'
        OR (o.fulfilment <> 'courier' AND (o.status_changed_on > now() - interval '14 days' OR o.handed_over_on > now() - interval '30 days')))`
  const sent = await sentFor(rows.map((r) => r.id))
  const has = (r, step) => sent.some((x) => x.entity_id === String(r.id) && x.action === `order.message_${step}`)
  const out = []
  for (const r of rows) {
    const o = { shipment: r.stage ? { stage: r.stage } : null }
    const base = { id: r.id, orderNumber: r.order_number, customer: r.customer, hasWhatsApp: !!waNumber(r.phone) }
    if (r.created_at > new Date(Date.now() - 14 * 864e5) && !has(r, 'confirm')) out.push({ ...base, step: 'confirm', since: r.created_at })
    if (r.fulfilment && r.fulfilment !== 'courier') {
      if (r.status === 'Ready' && !r.handed_over_on && !has(r, 'tracking')) out.push({ ...base, step: 'tracking', label: r.fulfilment === 'pickup' ? 'Ready for pickup' : 'Ready for delivery', since: r.status_changed_on })
      if (r.handed_over_on && new Date(r.handed_over_on) > new Date(Date.now() - 30 * 864e5) && !has(r, 'thanks')) out.push({ ...base, step: 'thanks', since: r.handed_over_on })
      continue
    }
    const booked = r.booked_at || r.shipment_at
    if (r.tracking_number && !delivered(o) && booked > new Date(Date.now() - 14 * 864e5) && !has(r, 'tracking')) out.push({ ...base, step: 'tracking', since: booked })
    // A failed attempt: due again for each new attempt (sent before the latest one doesn't count)
    if (failedAttempt(o) && r.status_at > new Date(Date.now() - 7 * 864e5)
      && !sent.some((x) => x.entity_id === String(r.id) && x.action === 'order.message_retry' && x.at >= r.status_at)) out.push({ ...base, step: 'retry', since: r.status_at, reason: r.ship_status })
    if (delivered(o) && r.status_at > new Date(Date.now() - 30 * 864e5) && !has(r, 'thanks')) out.push({ ...base, step: 'thanks', since: r.status_at })
  }
  return out.sort((a, b) => new Date(a.since || 0) - new Date(b.since || 0))
}

// For the menu: how many are waiting
export const pendingCount = async () => ({ count: (await pending()).length })
