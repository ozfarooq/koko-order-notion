// Shipping, for any courier: book a parcel, keep its airway bill, cancel, follow its tracking and what the
// courier charged and paid. Works on the shipments table (migration 031); each courier's own API is behind
// its connector in lib/couriers. orders.tracking_number is kept as a copy of the live parcel's number.
import { neon } from '@neondatabase/serverless'
import { PDFDocument } from 'pdf-lib'
import { HttpError, getOrder } from './db.js'
import { saveFile, getFile } from './finance/files.js'
import { courier } from './couriers/index.js'
import { normalPhone, todayPk } from './couriers/shared.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)

// The order's live parcel (not cancelled), or null
export async function liveShipment(orderId) {
  const [s] = await sql`SELECT * FROM shipments WHERE order_id = ${orderId} AND cancelled_at IS NULL`
  return s || null
}

// What stops a booking for any courier; the courier adds its own (cities, services, countries)
export function problems(order) {
  const p = []
  if (order.trackingNumber) p.push(`Already has ${order.shipment?.courierName || 'a courier'} tracking number ${order.trackingNumber}`)
  if (order.status === 'Cancelled' || order.status === 'Returned') p.push(`Order is ${order.status}`)
  if (!String(order.address || '').trim()) p.push('No delivery address')
  if (!normalPhone(order.phone)) p.push(order.phone ? `Phone ${order.phone} is not a Pakistani mobile (03XXXXXXXXX)` : 'No phone number')
  return p
}

// The reference the courier is given: the order number, with -2, -3… for each rebooking (couriers take each once)
export async function nextRef(order) {
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM shipments WHERE order_id = ${order.id} AND booked_at IS NOT NULL`
  return n > 0 ? `${order.orderNumber}-${n + 1}` : order.orderNumber
}

// Everything the booking form needs for one order and courier
export async function preview(id, code) {
  const c = await courier(code)
  const order = await getOrder(id)
  const prep = await c.prepare(order, {})
  const q = prep.draft.cityId ? await c.quote(prep.draft).catch(() => null) : null
  return {
    courier: { code: c.code, name: c.name },
    order: { id: order.id, orderNumber: order.orderNumber, customer: order.customer, phone: order.phone, address: order.address, city: order.city, status: order.status, balanceDue: order.balanceDue, quantity: order.quantity },
    draft: prep.draft, problems: [...problems(order), ...prep.problems], quote: q, pickupAddresses: prep.pickupOptions,
  }
}

export const quote = async (code, draft) => (await courier(code)).quote(draft)
export const cities = async (code) => { const c = await courier(code); return c.cities ? c.cities() : [] }

export async function book(id, input = {}, user) {
  const c = await courier(input.courier)
  if (!c.enabled) throw new HttpError(400, `${c.name} is switched off in Admin › Couriers`)
  const order = await getOrder(id)
  const blockers = problems(order)
  if (blockers.length) throw new HttpError(400, blockers.join('. '))
  const ref = await nextRef(order)
  const r = await c.book(order, input, ref)
  const [s] = await sql`INSERT INTO shipments (order_id, courier, tracking_number, courier_ref, booked_at, booked_by, booked_weight, cod_amount, status, status_at, stage)
    VALUES (${order.id}, ${c.code}, ${r.trackingNumber}, ${ref}, now(), ${user?.id ?? null}, ${r.bookedWeight}, ${r.cod}, 'Shipment - Booked', now(), 'Awaiting pickup') RETURNING id`
  await sql`UPDATE orders SET tracking_number = ${r.trackingNumber}, updated_by = ${user?.id ?? null}, updated_at = now() WHERE id = ${order.id}`
  // Keep the airway bill now, while the courier still gives it out. A failure doesn't undo the booking:
  // printing fetches it again.
  const label = await keepLabel(s.id, user).then(() => true, () => false)
  // A website order: fulfilled in Shopify with this tracking number
  const sync = await import('./shopifySync.js')
  const shopify = await sync.quietly('fulfil', order.id, () => sync.syncShipment(order.id, user), user)
  return { courier: c.code, trackingNumber: r.trackingNumber, orderId: ref, label, shopify, body: r.request }
}

// A tracking number typed in on the order (booked outside the CRM), changed or removed: the live parcel follows
export async function setTracking(orderId, tracking, user, code) {
  const t = String(tracking || '').trim()
  const live = await liveShipment(orderId)
  if (live && live.tracking_number === t) return live
  if (live) await sql`UPDATE shipments SET cancelled_at = now() WHERE id = ${live.id}`
  if (!t) return null
  const c = await courier(live?.courier || code)
  // The same number typed back in: that parcel again, not a new one
  const [again] = await sql`UPDATE shipments SET cancelled_at = NULL WHERE courier = ${c.code} AND tracking_number = ${t} AND order_id = ${orderId} RETURNING *`
  if (again) return again
  const [s] = await sql`INSERT INTO shipments (order_id, courier, tracking_number, booked_by, stage) VALUES (${orderId}, ${c.code}, ${t}, ${user?.id ?? null}, 'Not tracked')
    ON CONFLICT (courier, tracking_number) DO NOTHING RETURNING *`
  if (!s) throw new HttpError(400, `${c.name} tracking number ${t} is already on another order`)
  return s
}

// The airway bill from the courier, kept with the parcel (couriers stop giving it out after pickup)
async function keepLabel(shipmentId, user) {
  const [s] = await sql`SELECT s.*, o.order_number FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.id = ${shipmentId}`
  const c = await courier(s.courier)
  const pdf = await c.label(s.tracking_number)
  const f = await saveFile({ name: `${c.name} ${s.order_number} ${s.tracking_number}.pdf`, mime: 'application/pdf', data: pdf.toString('base64') }, user, 'courier-labels')
  await sql`UPDATE shipments SET label_file_id = ${f.id} WHERE id = ${shipmentId}`
  return f.id
}

export async function airwayBill(id, user) {
  const s = await liveShipment(id)
  if (!s) throw new HttpError(400, 'This order has no courier tracking number')
  let fileId = s.label_file_id
  if (!fileId) {
    const c = await courier(s.courier)
    try { fileId = await keepLabel(s.id, user) } catch (err) {
      if (c.labelGone(err)) throw new HttpError(404, `${c.name} no longer gives out the airway bill for ${s.tracking_number}: the rider has collected the parcel. The CRM keeps a copy only for parcels it booked or printed before pickup.`)
      throw err
    }
  }
  const f = await getFile(fileId)
  return { name: f.name, mime: 'application/pdf', data: f.data }
}

// Several orders' airway bills as one PDF to print in one go, in the order chosen
export async function airwayBills(ids = [], user) {
  if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'Choose the orders to print')
  if (ids.length > 40) throw new HttpError(400, 'Print up to 40 airway bills at a time')
  const out = await PDFDocument.create()
  const missing = []
  for (const id of ids) {
    try {
      const f = await airwayBill(id, user)
      const src = await PDFDocument.load(Buffer.from(f.data, 'base64'))
      for (const page of await out.copyPages(src, src.getPageIndices())) out.addPage(page)
    } catch (err) {
      const order = await getOrder(id).catch(() => null)
      missing.push({ id, orderNumber: order?.orderNumber || id, reason: err.message })
    }
  }
  if (!out.getPageCount()) throw new HttpError(404, missing.map((m) => `${m.orderNumber}: ${m.reason}`).join(' '))
  return { name: `Airway bills ${todayPk()}.pdf`, mime: 'application/pdf', data: Buffer.from(await out.save()).toString('base64'), missing }
}

export async function cancel(id, user) {
  const s = await liveShipment(id)
  if (!s) throw new HttpError(400, 'This order has no courier booking')
  await (await courier(s.courier)).cancel(s.tracking_number)
  await sql`UPDATE shipments SET cancelled_at = now(), status = ${`Cancelled (${s.tracking_number})`}, status_at = now(), stage = 'Cancelled' WHERE id = ${s.id}`
  await sql`UPDATE orders SET tracking_number = NULL, updated_by = ${user?.id ?? null}, updated_at = now() WHERE id = ${id}`
  return { courier: s.courier, cancelled: s.tracking_number }
}

async function saveStatus(s, history) {
  const c = await courier(s.courier)
  if (history[0]) {
    const status = c.statusText(history[0])
    const stage = c.stageOf(status)
    await sql`UPDATE shipments SET status = ${status}, status_at = ${history[0].at}, stage = ${stage} WHERE id = ${s.id}`
    if (stage === 'Delivered') await afterDelivery(s.order_id, history[0].at, c.name)
    await noteStage(s, stage, status, history[0].at, c.name)
  }
}

// For the bell: a parcel that has just been delivered or returned, or has a new delivery problem
const STAGE_EVENTS = { Delivered: 'delivered', Returned: 'returned', 'Delivery problem': 'delivery_problem' }
async function noteStage(s, stage, status, at, courierName) {
  const kind = STAGE_EVENTS[stage]
  // Each problem (a new attempt) is its own event; delivered and returned happen once
  if (!kind || (stage === s.stage && kind !== 'delivery_problem')) return
  const [o] = await sql`SELECT o.id, o.order_number, o.status, c.name AS customer FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ${s.order_id}`
  if (!o) return
  const { notify } = await import('./notifications.js')
  const title = { delivered: `${o.order_number} delivered`, returned: `${o.order_number} returned to the studio`, delivery_problem: `${o.order_number}: delivery problem` }[kind]
  const detail = kind === 'delivered' ? `${o.customer} · order now ${o.status}` : `${o.customer} · ${courierName}: ${status}`
  await notify({ kind, title, detail, link: `/orders/${o.id}`, key: `parcel:${s.id}:${kind}${kind === 'delivery_problem' ? `:${new Date(at).toISOString()}` : ''}` })
}

// The courier has delivered: an order still Out for Delivery moves on by itself. Cash still to collect →
// Payment Pending (it becomes Paid when the courier's payout reaches the bank, lib/courierSettle.js);
// nothing to collect (prepaid) → Paid on the delivery date.
export async function afterDelivery(orderId, at, courierName) {
  const [o] = await sql`SELECT id, status, balance_due_pkr FROM orders WHERE id = ${orderId}`
  if (!o || o.status !== 'Out for Delivery') return
  const db = await import('./db.js'), { audit } = await import('./auth.js'), { afterOrderChange } = await import('./finance/sales.js')
  const body = Number(o.balance_due_pkr) > 0 ? { status: 'Payment Pending' }
    : { status: 'Paid', paidOn: new Date(at || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) }
  const order = await db.updateOrder(o.id, body, null)
  await audit(null, 'order.update', 'order', o.id, { ...body, via: `${courierName}: delivered` }).catch(() => {})
  await afterOrderChange(o.id, null)
  if (body.status === 'Paid' && order.shopifyOrderId) {
    const sync = await import('./shopifySync.js')
    await sync.quietly('mark paid', o.id, () => sync.markPaid(o.id, null))
  }
}

// Latest courier status, kept on the parcel
export async function refresh(id) {
  const s = await liveShipment(id)
  if (!s) throw new HttpError(400, 'This order has no courier tracking number')
  const c = await courier(s.courier)
  const { history } = await c.track(s.tracking_number)
  await saveStatus(s, history)
  return { status: c.statusText(history[0]), at: history[0]?.at || null, history }
}

// Everything the courier knows about the parcel, for the order page: tracking, charges, payout status and
// payments. A part the courier didn't answer keeps what was kept before.
export async function details(id) {
  const order = await getOrder(id)
  const s = await liveShipment(order.id)
  if (!s) throw new HttpError(400, 'This order has no courier tracking number')
  const c = await courier(s.courier)
  const [tr, m] = await Promise.all([c.track(s.tracking_number).then((r) => ({ r }), (err) => ({ err: err.message })), c.money(s.tracking_number)])
  const history = tr.r?.history || []
  await saveStatus(s, history)
  const info = tr.r?.info || null
  const [after] = await sql`UPDATE shipments SET courier_weight = coalesce(${info?.weight ?? null}::numeric, courier_weight),
      charges = coalesce(${m.charges ? JSON.stringify(m.charges) : null}::jsonb, charges), payment_status = coalesce(${m.paymentStatus}, payment_status), synced_at = now()
    WHERE id = ${s.id} RETURNING booked_weight`
  // A website order: Shopify fulfilled with tracking, and Delivered once the courier says so
  if (order.shopifyOrderId) {
    const sync = await import('./shopifySync.js')
    await sync.quietly('sync shipment', order.id, () => sync.syncShipment(order.id))
  }
  return {
    courier: { code: c.code, name: c.name, connected: c.connected !== false },
    trackingNumber: s.tracking_number,
    status: c.statusText(history[0]),
    history,
    shipment: info && { ...info, orderId: info.orderRef, bookedWeight: after?.booked_weight == null ? null : Number(after.booked_weight) },
    charges: m.charges,
    expected: c.expectedPayout(info?.collect ?? order.balanceDue, m.charges),
    paymentStatus: m.paymentStatus,
    payments: m.payments,
    errors: [...(tr.err ? [`Tracking: ${tr.err}`] : []), ...m.errors],
  }
}

// Every open parcel: refresh it (a few at a time, least recently checked first), until the courier has paid it out
export async function refreshAll() {
  const rows = await sql`SELECT s.order_id FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.cancelled_at IS NULL AND o.status <> 'Cancelled'
    AND coalesce(s.payment_status, '') !~* 'processed' ORDER BY s.synced_at NULLS FIRST LIMIT 40`
  let updated = 0, failed = 0
  for (let i = 0; i < rows.length; i += 4) {
    const res = await Promise.allSettled(rows.slice(i, i + 4).map((r) => details(r.order_id)))
    res.forEach((x) => (x.status === 'fulfilled' ? updated++ : failed++))
  }
  return { checked: rows.length, updated, failed }
}
