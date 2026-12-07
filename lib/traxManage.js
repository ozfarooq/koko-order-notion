// Trax management (menu: Trax › Overview, Bookings, Payments). Everything Trax-side in one place, organised
// the way the studio works, instead of the Sonic portal:
//   bookings  every order with a Trax tracking number: status, COD, weights, charges, expected payout, paid in
//   payouts   Trax's payments (Sonic /invoice, type 2), kept in trax_payouts (migration 030). Found from the
//             parcels the CRM knows (Sonic /payments), or added by payment ID: the Sonic portal's Finance ›
//             Payments page exports them all to Excel, and the screen reads the IDs from that file.
// Read-only towards Trax. Nothing here posts to the accounts (lib/finance/trax.js still does that).
import { neon } from '@neondatabase/serverless'
import { HttpError } from './db.js'
import { call, expectedPayout } from './traxBooking.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)
const n = (v) => (v == null || v === '' ? 0 : Number(String(v).replace(/,/g, '')) || 0)
const r2 = (x) => Math.round(x * 100) / 100
const todayPk = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })

// Trax's status text in a few stages the studio cares about
export function stageOf(status) {
  const s = String(status || '').toLowerCase()
  if (!s) return 'Not tracked'
  if (/cancel/.test(s)) return 'Cancelled'
  if (/return|rto|refus/.test(s)) return 'Returned'
  if (/unsuccessful|failed|attempt|hold|not deliver/.test(s)) return 'Delivery problem'
  if (/delivered/.test(s)) return 'Delivered'
  if (/booked/.test(s)) return 'Awaiting pickup'
  return 'In transit'
}
export const STAGES = ['Awaiting pickup', 'In transit', 'Delivery problem', 'Delivered', 'Returned', 'Cancelled', 'Not tracked']

// ── Payouts ───────────────────────────────────────────────────────────────
// One Sonic payout as kept: totals and one entry per parcel
export function payoutFrom(id, p) {
  const shipments = (p.shipments || []).flatMap((o) => Object.entries(o)).map(([tracking, s]) => ({
    tracking: String(tracking), type: s.payment_type || '', amount: n(s.amount),
    weight: s.actual_weight == null ? null : n(s.actual_weight),
    weightCharges: n(s.weight_charges), fuel: n(s.fuel_surcharge), faf: n(s.faf_charges), cashHandling: n(s.cash_handling_charges),
    returnCharges: n(s.return_charges), charges: n(s.total_charges), gst: n(s.gst),
  }))
  // The cash Trax collected is on the Delivered rows; Arrival rows carry the booking charges
  const collection = r2(shipments.filter((s) => /deliver/i.test(s.type)).reduce((t, s) => t + s.amount, 0))
  const charges = n(p.total_charges), gst = n(p.total_gst), net = n(p.total_invoice_amount)
  // What's left between collection and net is the 2% WHT and the 2% COD SST, always equal
  const withheld = r2(Math.max(0, collection - charges - gst - net))
  return {
    paymentId: Number(id), paidAt: p.invoice_date ? `${String(p.invoice_date).replace(' ', 'T')}+05:00` : null,
    billingMethod: p.billing_method || null, collection, charges, gst, net,
    wht: r2(withheld / 2), sst: r2(withheld - r2(withheld / 2)), ibft: IBFT,
    // Sonic rounds the payout to whole rupees
    payable: Math.round(net - IBFT), shipments,
  }
}
// Trax's fee for each bank transfer (its invoices: "IBFT Charges 100"); the API leaves it out
export const IBFT = 100

// The Sonic Excel export (Finance › Payments › Excel): one row per payout. Its bank, status and the
// figures Sonic printed are kept as they are, over the API's.
export function fromSonicRow(x = {}) {
  const v = (k) => (x[k] == null || x[k] === '' ? null : n(x[k]))
  return { bank: x.bank ? String(x.bank).trim() : null, status: x.status ? String(x.status).trim() : null,
    collection: v('collection'), charges: v('charges'), gst: v('gst'), payable: v('payable'), wht: v('wht'), sst: v('sst'), paidAt: x.paidAt ? `${String(x.paidAt).trim().replace(' ', 'T')}+05:00` : null }
}

async function fetchPayout(id) {
  const r = await call('POST', '/invoice', { id: Number(id), type: 2 })
  const p = payoutFrom(id, r.payments || {})
  // The payout doesn't name the order; Trax tracking does (SO-000213), which links parcels booked on Sonic
  const ids = new Map()
  await Promise.all([...new Set(p.shipments.map((s) => s.tracking))].map((t) =>
    call('GET', '/shipment/track', { tracking_number: t, type: 1 }).then((x) => ids.set(t, x.details?.order_id || null), () => null)))
  p.shipments = p.shipments.map((s) => ({ ...s, orderId: ids.get(s.tracking) || null }))
  return p
}

async function savePayout(p, extra, user) {
  const x = { ...p, ...Object.fromEntries(Object.entries(extra || {}).filter(([, v]) => v != null)) }
  await sql`INSERT INTO trax_payouts (payment_id, paid_at, billing_method, collection, charges, gst, net, wht, sst, ibft, payable, bank, status, shipments, fetched_at, added_by)
    VALUES (${x.paymentId}, ${x.paidAt}, ${x.billingMethod}, ${x.collection}, ${x.charges}, ${x.gst}, ${x.net}, ${x.wht}, ${x.sst}, ${x.ibft}, ${x.payable},
      ${x.bank || null}, ${x.status || null}, ${JSON.stringify(x.shipments)}, now(), ${user?.id ?? null})
    ON CONFLICT (payment_id) DO UPDATE SET paid_at = EXCLUDED.paid_at, billing_method = EXCLUDED.billing_method, collection = EXCLUDED.collection,
      charges = EXCLUDED.charges, gst = EXCLUDED.gst, net = EXCLUDED.net, wht = EXCLUDED.wht, sst = EXCLUDED.sst, payable = EXCLUDED.payable,
      bank = coalesce(EXCLUDED.bank, trax_payouts.bank), status = coalesce(EXCLUDED.status, trax_payouts.status), shipments = EXCLUDED.shipments, fetched_at = now()`
}

// Payment IDs typed, pasted or read from the Sonic Excel (then with that row's bank, status and figures):
// fetched from Trax and kept, a few at a time
export async function addPayouts(ids, user, rows = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x).trim()).filter((x) => /^\d{4,10}$/.test(x)))]
  if (!list.length) throw new HttpError(400, 'Give at least one Trax payment ID (digits only)')
  if (list.length > 25) throw new HttpError(400, 'Up to 25 payment IDs at a time')
  const added = [], failed = []
  for (let i = 0; i < list.length; i += 5) {
    const res = await Promise.allSettled(list.slice(i, i + 5).map(async (id) => {
      const extra = rows[id] ? fromSonicRow(rows[id]) : null
      let p
      try { p = await fetchPayout(id) } catch (err) {
        // Trax can't open some early payouts ("Server Error"): keep the totals from the Sonic Excel row
        if (extra?.payable == null) throw err
        p = { paymentId: Number(id), paidAt: null, billingMethod: null, collection: 0, charges: 0, gst: 0, wht: 0, sst: 0, ibft: IBFT, payable: 0, shipments: [] }
        p.net = r2((extra.payable ?? 0) + IBFT)
      }
      await savePayout(p, extra, user)
      return p
    }))
    res.forEach((x, k) => (x.status === 'fulfilled' ? added.push({ paymentId: x.value.paymentId, net: x.value.net, parcels: x.value.shipments.length })
      : failed.push({ paymentId: list[i + k], error: x.reason?.message || 'failed' })))
  }
  return { added, failed }
}

// Payouts for the parcels the CRM knows that Trax hasn't been seen paying yet (Sonic /payments)
export async function findNewPayouts(user) {
  const known = await sql`SELECT payment_id FROM trax_payouts`
  const have = new Set(known.map((k) => String(k.payment_id)))
  const paid = new Set((await sql`SELECT DISTINCT s->>'tracking' AS t FROM trax_payouts, jsonb_array_elements(shipments) s WHERE s->>'type' ~* 'deliver|return'`).map((x) => x.t))
  const rows = await sql`SELECT tracking_number FROM orders WHERE coalesce(tracking_number, '') <> '' AND status <> 'Cancelled'`
  const open = rows.map((r) => r.tracking_number).filter((t) => !paid.has(t))
  const ids = new Set()
  for (let i = 0; i < open.length; i += 50) {
    const r = await call('POST', '/payments', { tracking_number: open.slice(i, i + 50) }).catch((err) => (/no payment/i.test(err.message) ? { payments: [] } : Promise.reject(err)))
    const p = r.payments
    const lists = Array.isArray(p) ? [p] : Object.values(p || {})
    for (const l of lists) for (const x of [].concat(l || [])) if (x?.payment_id && !have.has(String(x.payment_id))) ids.add(String(x.payment_id))
  }
  return ids.size ? addPayouts([...ids].slice(0, 25), user) : { added: [], failed: [] }
}

export async function listPayouts({ from, to } = {}) {
  const rows = await sql`SELECT payment_id, paid_at, billing_method, collection, charges, gst, net, wht, sst, ibft, payable, bank, status, shipments, fetched_at FROM trax_payouts
    WHERE (${from || null}::date IS NULL OR paid_at >= ${from || null}::date) AND (${to || null}::date IS NULL OR paid_at < ${to || null}::date + 1)
    ORDER BY paid_at DESC NULLS LAST, payment_id DESC`
  const orders = await ordersByTracking(rows.flatMap((r) => r.shipments))
  return rows.map((r) => shapePayout(r, orders))
}

export async function getPayout(id) {
  const [r] = await sql`SELECT payment_id, paid_at, billing_method, collection, charges, gst, net, wht, sst, ibft, payable, bank, status, shipments, fetched_at FROM trax_payouts WHERE payment_id = ${Number(id)}`
  if (!r) throw new HttpError(404, 'Payout not found')
  return shapePayout(r, await ordersByTracking(r.shipments))
}

// The CRM order for each parcel: by its tracking number, or by the order number Trax was given
// (a rebooking went out as SO-000231-2)
const baseOrder = (x) => (String(x || '').match(/SO-\d+/i)?.[0] || '').toUpperCase()
async function ordersByTracking(shipments) {
  const tracks = [...new Set(shipments.map((s) => s.tracking))], numbers = [...new Set(shipments.map((s) => baseOrder(s.orderId)).filter(Boolean))]
  const out = new Map()
  if (!tracks.length) return out
  const rows = await sql`SELECT o.id, o.order_number, o.tracking_number, c.name AS customer FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.tracking_number = ANY(${tracks}) OR o.order_number = ANY(${numbers})`
  for (const s of shipments) {
    const o = rows.find((r) => r.tracking_number === s.tracking) || rows.find((r) => r.order_number === baseOrder(s.orderId))
    if (o) out.set(s.tracking, { id: o.id, orderNumber: o.order_number, customer: o.customer })
  }
  return out
}

function shapePayout(r, orders) {
  const collection = n(r.collection), charges = n(r.charges), gst = n(r.gst), net = n(r.net)
  const count = (re) => r.shipments.filter((s) => re.test(s.type)).length
  return {
    paymentId: Number(r.payment_id), paidAt: r.paid_at, billingMethod: r.billing_method, fetchedAt: r.fetched_at,
    bank: r.bank, status: r.status,
    collection, charges, gst, wht: n(r.wht), sst: n(r.sst), ibft: n(r.ibft), net, payable: n(r.payable),
    // Everything Trax kept: charges, GST, the taxes it withheld and its transfer fee
    deductions: r2(collection - n(r.payable)),
    parcels: new Set(r.shipments.map((s) => s.tracking)).size,
    // Trax couldn't open this payout: only the Sonic Excel totals are kept
    detailMissing: !r.shipments.length,
    delivered: count(/deliver/i), returned: count(/return/i), arrival: count(/arrival/i),
    shipments: r.shipments.map((s) => ({ ...s, order: orders.get(s.tracking) || null })),
  }
}

// ── Bookings ──────────────────────────────────────────────────────────────
export async function listBookings() {
  const rows = await sql`SELECT o.id, o.order_number, o.status, o.tracking_number, o.trax_booked_at, o.trax_status, o.trax_status_at,
      o.trax_booked_weight, o.trax_weight, o.trax_charges, o.trax_payment_status, o.trax_synced_at, o.order_date, o.amount_pkr, o.balance_due_pkr,
      o.delivery_city, c.city AS customer_city, c.name AS customer, o.trax_label_file_id IS NOT NULL AS has_label
    FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE coalesce(o.tracking_number, '') <> '' ORDER BY coalesce(o.trax_booked_at, o.order_date::timestamptz) DESC`
  // Every parcel in Trax's payouts, with the order number Trax was given
  const pays = await sql`SELECT p.payment_id, p.paid_at, s->>'tracking' AS tracking, s->>'type' AS type, (s->>'amount')::numeric AS amount,
      (s->>'charges')::numeric AS charges, (s->>'gst')::numeric AS gst, s->>'weight' AS weight, s->>'orderId' AS order_ref
    FROM trax_payouts p, jsonb_array_elements(p.shipments) s`
  // Parcels booked on the Sonic portal before the CRM booked them: their order, from the payout
  const known = new Set(rows.map((r) => r.tracking_number))
  const older = new Map()
  for (const p of pays) if (!known.has(p.tracking) && baseOrder(p.order_ref)) older.set(p.tracking, baseOrder(p.order_ref))
  if (older.size) {
    const extra = await sql`SELECT o.id, o.order_number, o.status, o.order_date, o.amount_pkr, o.balance_due_pkr, o.delivery_city, c.city AS customer_city, c.name AS customer
      FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.order_number = ANY(${[...new Set(older.values())]})`
    for (const [tracking, number] of older) {
      const o = extra.find((x) => x.order_number === number)
      if (!o) continue
      const mine = pays.filter((p) => p.tracking === tracking)
      const last = mine.find((p) => /return/i.test(p.type)) || mine.find((p) => /deliver/i.test(p.type)) || mine[0]
      rows.push({ ...o, tracking_number: tracking, trax_booked_at: null, trax_status: `Shipment - ${/return/i.test(last.type) ? 'Returned' : /deliver/i.test(last.type) ? 'Delivered' : 'Arrived'}`,
        trax_status_at: last.paid_at, trax_booked_weight: null, trax_weight: null, trax_charges: null, trax_payment_status: 'Payment - Processed', trax_synced_at: null, has_label: false, fromPayout: true })
    }
    const when = (x) => new Date(x.trax_booked_at || x.order_date).getTime() || 0
    rows.sort((a, b) => when(b) - when(a))
  }
  return rows.map((r) => {
    const mine = pays.filter((p) => p.tracking === r.tracking_number)
    const settled = mine.find((p) => /deliver|return/i.test(p.type))
    // Trax's actual charges across its payouts (Arrival + Delivered rows), else its latest quote on the order
    const actual = mine.length ? r2(mine.reduce((t, p) => t + n(p.charges) + n(p.gst), 0)) : null
    const quoted = r.trax_charges?.total ?? null
    const collect = settled ? n(settled.amount) : n(r.balance_due_pkr)
    const stage = stageOf(r.trax_status)
    return {
      id: r.id, orderNumber: r.order_number, orderStatus: r.status, customer: r.customer,
      city: r.delivery_city || r.customer_city || '', trackingNumber: r.tracking_number,
      bookedAt: r.trax_booked_at, bookedInCrm: !!r.trax_booked_at, orderDate: r.order_date,
      traxStatus: r.trax_status, traxStatusAt: r.trax_status_at, stage,
      bookedWeight: r.trax_booked_weight == null ? null : n(r.trax_booked_weight),
      traxWeight: r.trax_weight == null ? null : n(r.trax_weight) || (mine.find((p) => p.weight)?.weight ? n(mine.find((p) => p.weight).weight) : null),
      collect, charges: actual ?? quoted, chargesFinal: actual != null,
      expected: stage === 'Cancelled' ? null : expectedPayout(collect, (actual ?? quoted) != null ? { total: actual ?? quoted } : null)?.payout ?? null,
      paymentStatus: r.trax_payment_status, paidIn: settled ? { paymentId: Number(settled.payment_id), paidAt: settled.paid_at } : null,
      // Prepaid (nothing to collect): Trax pays nothing out; its charges come off a later COD payout as a
      // booking ("Arrival") line. chargedIn is that payout.
      prepaid: collect <= 0,
      chargedIn: (() => { const c = mine.find((p) => /arrival/i.test(p.type) && n(p.charges) > 0); return c ? { paymentId: Number(c.payment_id), paidAt: c.paid_at } : null })(),
      hasLabel: r.has_label, syncedAt: r.trax_synced_at, bookedOnSonic: !!r.fromPayout,
    }
  })
}

// ── Overview ──────────────────────────────────────────────────────────────
export async function overview() {
  const [bookings, payouts] = await Promise.all([listBookings(), listPayouts()])
  const month = todayPk().slice(0, 7)
  const thisMonth = payouts.filter((p) => p.paidAt && new Date(p.paidAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).startsWith(month))
  const count = (stage) => bookings.filter((b) => b.stage === stage).length
  const awaitingPayout = bookings.filter((b) => b.stage === 'Delivered' && !b.paidIn && b.collect > 0)
  const days = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : 0)
  const attention = [
    ...bookings.filter((b) => b.stage === 'Delivery problem').map((b) => ({ ...pick(b), why: `Delivery problem: ${b.traxStatus}` })),
    ...bookings.filter((b) => b.stage === 'Returned').filter((b) => !b.paidIn).map((b) => ({ ...pick(b), why: 'Returned to the studio' })),
    ...bookings.filter((b) => b.stage === 'Awaiting pickup' && days(b.bookedAt) >= 2).map((b) => ({ ...pick(b), why: `Booked ${days(b.bookedAt)} days ago, not picked up yet` })),
    ...awaitingPayout.filter((b) => days(b.traxStatusAt) >= 7).map((b) => ({ ...pick(b), why: `Delivered ${days(b.traxStatusAt)} days ago, not paid out yet` })),
    ...bookings.filter((b) => b.bookedWeight && b.traxWeight && b.traxWeight > b.bookedWeight && !b.paidIn)
      .map((b) => ({ ...pick(b), why: `Trax weighed ${b.traxWeight} kg (booked ${b.bookedWeight} kg): higher charges` })),
  ]
  const sum = (list, k) => r2(list.reduce((t, x) => t + (Number(x[k]) || 0), 0))
  return {
    stages: Object.fromEntries(STAGES.map((s) => [s, count(s)])),
    awaitingPayout: { parcels: awaitingPayout.length, collect: sum(awaitingPayout, 'collect'), expected: sum(awaitingPayout, 'expected') },
    month: totals(thisMonth),
    allTime: totals(payouts),
    attention,
    recentPayouts: payouts.slice(0, 5).map(({ shipments, ...p }) => p),
    byMonth: monthly(payouts),
    lastSync: bookings.reduce((m, b) => (b.syncedAt && (!m || b.syncedAt > m) ? b.syncedAt : m), null),
  }
}
// Payouts added up: cash collected, Trax's charges with GST, the taxes it withheld, transfer fees, paid
function totals(list) {
  const sum = (k) => r2(list.reduce((t, x) => t + (Number(x[k]) || 0), 0))
  return { payouts: list.length, collection: sum('collection'), charges: r2(sum('charges') + sum('gst')), taxes: r2(sum('wht') + sum('sst')), fees: sum('ibft'), paid: sum('payable') }
}
const pick = (b) => ({ id: b.id, orderNumber: b.orderNumber, customer: b.customer, trackingNumber: b.trackingNumber })
function monthly(payouts) {
  const m = new Map()
  for (const p of payouts) {
    if (!p.paidAt) continue
    const k = new Date(p.paidAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7)
    m.set(k, [...(m.get(k) || []), p])
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => ({ month, ...totals(list) }))
}
