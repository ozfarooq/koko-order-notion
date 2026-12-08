// The customer's own order page, shared on WhatsApp from the order's confirmation onwards: on its own
// address (PUBLIC_TRACK_URL, e.g. https://track.kokoatelier.com/<token>) so customers never see the CRM's,
// or /t/<token> on the CRM until that is set up.
// Public: anyone with the link sees it, so the link can't be guessed. The token is the order id encrypted
// (AES-256, one block) with a key from SHARE_LINK_SECRET, plus a short signature: 30 characters that say
// nothing about the order, and changing one breaks it. No table is needed. Links made before (the order id
// in plain hex + a signature) still open. Shown: the customer's name, the area and city only
// (house, street and phone masked), the outfits with size and filled-in measurements, the courier's status read
// fresh on opening, and the money as the customer knows it (total, what was paid upfront with its
// references, what to pay on delivery).
// Never shown: email, full phone, internal notes, the courier's charges or any cost.
import { createHmac, createHash, timingSafeEqual, createCipheriv, createDecipheriv } from 'crypto'
import { neon } from '@neondatabase/serverless'
import { HttpError, getOrder } from './db.js'
import { formatAddress } from './couriers/shared.js'
import { courier } from './couriers/index.js'

const sql = neon(process.env.DATABASE_URL)
const secret = () => process.env.SHARE_LINK_SECRET || createHash('sha256').update(`koko-share:${process.env.DATABASE_URL || ''}`).digest('hex')
const sign = (hex) => createHmac('sha256', secret()).update(`order-share:${hex}`).digest('base64url').slice(0, 22)

// Separate keys for encrypting and for signing, both from the one secret
const keyFor = (use) => createHash('sha256').update(`${use}:${secret()}`).digest()
// The order id (16 bytes, unique) is exactly one AES block, so one block encrypted alone is safe and short
const encrypt = (bytes) => { const c = createCipheriv('aes-256-ecb', keyFor('share-enc'), null); c.setAutoPadding(false); return Buffer.concat([c.update(bytes), c.final()]) }
const decrypt = (bytes) => { const d = createDecipheriv('aes-256-ecb', keyFor('share-enc'), null); d.setAutoPadding(false); return Buffer.concat([d.update(bytes), d.final()]) }
const tag = (bytes) => createHmac('sha256', keyFor('share-mac')).update(bytes).digest().subarray(0, 6)
const uuidOf = (h) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`

export function tokenFor(orderId) {
  const hex = String(orderId).replace(/-/g, '').toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new HttpError(404, 'Order not found')
  const sealed = encrypt(Buffer.from(hex, 'hex'))
  return Buffer.concat([sealed, tag(sealed)]).toString('base64url')        // 22 bytes: 30 characters
}
export function orderIdFrom(token) {
  const t = String(token || '')
  const bad = () => new HttpError(404, 'This tracking link is not valid. Please ask Koko Atelier for a new one.')
  if (/^[A-Za-z0-9_-]{30}$/.test(t)) {
    const raw = Buffer.from(t, 'base64url')
    // The last character holds only 2 bits: refuse other spellings of the same bytes
    if (raw.length !== 22 || raw.toString('base64url') !== t) throw bad()
    const sealed = raw.subarray(0, 16), mac = raw.subarray(16)
    if (!timingSafeEqual(mac, tag(sealed))) throw bad()
    return uuidOf(decrypt(sealed).toString('hex'))
  }
  // Links made before encryption: the order id in plain hex + a signature
  const m = /^([0-9a-f]{32})([A-Za-z0-9_-]{22})$/.exec(t)
  if (!m) throw bad()
  const a = Buffer.from(m[2]), b = Buffer.from(sign(m[1]))
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw bad()
  return uuidOf(m[1])
}

// The address customers get: the tracking site when it's set up, else the CRM's /t/ page
export function shareUrl(orderId, crmOrigin) {
  const base = (process.env.PUBLIC_TRACK_URL || '').replace(/\/+$/, '')
  return base ? `${base}/${tokenFor(orderId)}` : `${crmOrigin || ''}/t/${tokenFor(orderId)}`
}

export const maskPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 7 ? `${d.startsWith('92') ? '+92' : d.slice(0, 1)} ••• ••${d.slice(-4)}` : '' }
export const LINK_DAYS_AFTER_DELIVERY = 30
const waDigits = (p) => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '92' + d.slice(1); return d }
const METHOD = { bank: 'Bank transfer', cash: 'Cash', director_omer: 'Bank transfer', director_usman: 'Bank transfer' }

// The courier's customer-facing tracking (no weights or payouts), read fresh each time the page opens;
// null when the courier can't be asked (not connected, or not answering)
const liveHistory = async (s) => { try { const c = await courier(s.courier); return c.connected ? (await c.track(s.trackingNumber, { forCustomer: true })).history : null } catch { return null } }

// The delivery address with the house kept private: only the area and the city, e.g.
// "House # 10, Street # 65, F-8/3, Islamabad" shows as "•••, F-8/3, Islamabad"
export function maskAddress(address, city) {
  const parts = formatAddress(address, city).split(', ').filter(Boolean)
  const town = city && parts.length && parts[parts.length - 1].toLowerCase() === String(city).trim().toLowerCase() ? parts.pop() : String(city || '').trim()
  const area = parts.length > 1 ? parts[parts.length - 1] : ''
  return ['•••', /\d{2,}|#/.test(area) ? '' : area, town].filter(Boolean).join(', ')
}
// Measurements that were filled in (no blanks, zeros or dashes)
const filled = (v) => v != null && !/^(?:|0+(?:\.0+)?|-+|—|n\/?a)$/i.test(String(v).trim())

export async function publicOrder(token) {
  const order = await getOrder(orderIdFrom(token))
  if (order.status === 'Cancelled') throw new HttpError(404, 'This order was cancelled. Please contact Koko Atelier.')
  const pays = await sql`SELECT paid_on::text AS paid_on, amount, method, reference FROM customer_payments
    WHERE order_id = ${order.id} AND method <> 'trax_cod' ORDER BY paid_on, id`
  const upfront = pays.map((p) => ({ date: p.paid_on, amount: Number(p.amount), method: METHOD[p.method] || 'Payment', reference: p.reference || '' }))
  const paidUpfront = upfront.reduce((s, p) => s + p.amount, 0)
  const history = order.shipment ? await liveHistory(order.shipment) : null
  // The link stops working 30 days after the parcel was delivered or returned
  const last = history?.[0] || (order.shipment?.status ? { status: order.shipment.status, at: order.shipment.statusAt } : null)
  if (last && /delivered|returned/i.test(last.status) && !/unsuccessful/i.test(last.status) && last.at
    && Date.now() - new Date(last.at).getTime() > LINK_DAYS_AFTER_DELIVERY * 864e5)
    throw new HttpError(410, 'This tracking link has expired. For anything about your order, please message Koko Atelier on WhatsApp.')
  const m = order.measurements || {}
  const custom = Object.fromEntries(Object.entries(m).filter(([, v]) => filled(v)).map(([k, v]) => [k, String(v).trim()]))
  return {
    orderNumber: order.orderNumber,
    shopifyOrderNumber: order.shopifyOrderNumber || null,
    status: order.status,
    orderDate: order.orderDate,
    deliveryDate: order.deliveryDate,
    customer: { name: order.customer, phone: maskPhone(order.phone), address: order.address ? maskAddress(order.address, order.city) : '', city: order.city || '' },
    items: (order.items || []).map((i) => ({
      product: i.product, collection: i.collection || null, size: i.size || null, quantity: i.quantity,
      note: i.note && i.note !== i.product ? i.note : null, image: i.imageUrl || null,
    })),
    customSize: Object.keys(custom).length ? custom : null,
    money: {
      total: Number(order.amount) || 0,
      paidUpfront,
      upfront,
      onDelivery: Math.max(0, Number(order.balanceDue) || 0),
    },
    // The studio's WhatsApp for the "Message us" button (STUDIO_WHATSAPP, else the customer-care number
    // in the refund policy on kokoatelier.com)
    whatsapp: waDigits(process.env.STUDIO_WHATSAPP || '+92 313 4730467'),
    courier: order.shipment ? {
      name: order.shipment.courierName,
      trackingNumber: order.shipment.trackingNumber,
      status: history?.[0] ? history[0].status : order.shipment.status || 'Shipment - Booked',
      history: history || [],
      live: !!history,
    } : null,
  }
}
