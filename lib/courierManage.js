// The Courier screens (menu: Courier › Overview, Bookings, Payments), for every courier:
//   bookings  every parcel (shipments, migration 031): courier, status, COD, weights, charges, expected payout,
//             the payout it was paid in. Parcels booked outside the CRM before it kept them come from payouts.
//   payouts   the couriers' COD payments (courier_payouts), fetched through each courier's connector: found
//             from the parcels the CRM knows, or added by payment ID (Trax: the Sonic Excel export)
// Read-only towards the couriers. Nothing here posts to the accounts (lib/finance/trax.js still does that).
import { neon } from '@neondatabase/serverless'
import { HttpError } from './db.js'
import { courier, list as courierList, STAGES } from './couriers/index.js'

let _sql
const db = () => (_sql ??= neon(process.env.DATABASE_URL))
const sql = (...args) => db()(...args)
const n = (v) => (v == null || v === '' ? 0 : Number(String(v).replace(/,/g, '')) || 0)
const r2 = (x) => Math.round(x * 100) / 100
const todayPk = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })

// ── Payouts ───────────────────────────────────────────────────────────────
async function savePayout(code, p, extra, user) {
  const x = { ...p, ...Object.fromEntries(Object.entries(extra || {}).filter(([, v]) => v != null)) }
  await sql`INSERT INTO courier_payouts (courier, payment_id, paid_at, billing_method, collection, charges, gst, net, wht, sst, ibft, payable, bank, status, shipments, fetched_at, added_by)
    VALUES (${code}, ${x.paymentId}, ${x.paidAt}, ${x.billingMethod}, ${x.collection}, ${x.charges}, ${x.gst}, ${x.net}, ${x.wht}, ${x.sst}, ${x.ibft}, ${x.payable},
      ${x.bank || null}, ${x.status || null}, ${JSON.stringify(x.shipments)}, now(), ${user?.id ?? null})
    ON CONFLICT (courier, payment_id) DO UPDATE SET paid_at = EXCLUDED.paid_at, billing_method = EXCLUDED.billing_method, collection = EXCLUDED.collection,
      charges = EXCLUDED.charges, gst = EXCLUDED.gst, net = EXCLUDED.net, wht = EXCLUDED.wht, sst = EXCLUDED.sst, payable = EXCLUDED.payable,
      bank = coalesce(EXCLUDED.bank, courier_payouts.bank), status = coalesce(EXCLUDED.status, courier_payouts.status), shipments = EXCLUDED.shipments, fetched_at = now()`
}

// Payment IDs typed, pasted or read from the courier's export (then with that row's bank, status and
// figures): fetched from the courier and kept, a few at a time
export async function addPayouts(code, ids, user, rows = {}) {
  const c = await courier(code)
  if (typeof c.payout !== 'function') throw new HttpError(400, `${c.name}'s payouts can't be fetched yet`)
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x).trim()).filter((x) => /^\d{4,10}$/.test(x)))]
  if (!list.length) throw new HttpError(400, `Give at least one ${c.name} payment ID (digits only)`)
  if (list.length > 25) throw new HttpError(400, 'Up to 25 payment IDs at a time')
  const added = [], failed = []
  for (let i = 0; i < list.length; i += 5) {
    const res = await Promise.allSettled(list.slice(i, i + 5).map(async (id) => {
      const extra = rows[id] ? c.fromExportRow(rows[id]) : null
      let p
      try { p = await c.payout(id) } catch (err) {
        // The courier can't open some early payouts: keep the totals from its export row
        if (extra?.payable == null) throw err
        p = c.emptyPayout(id)
        p.net = r2((extra.payable ?? 0) + (p.ibft || 0))
      }
      await savePayout(c.code, p, extra, user)
      return p
    }))
    res.forEach((x, k) => (x.status === 'fulfilled' ? added.push({ paymentId: x.value.paymentId, net: x.value.net, parcels: x.value.shipments.length })
      : failed.push({ paymentId: list[i + k], error: x.reason?.message || 'failed' })))
  }
  return { added, failed }
}

// Has the payout reached the bank? Trax marks a payout "Processed" when it is worked out and "Paid" once the
// transfer is made. A payout without a status (a courier that doesn't report one) counts as paid.
export const isReceived = (status) => !status || /^paid$/i.test(String(status).trim())

// New payouts for the parcels the CRM knows, from every courier that reports payouts, and the status of the
// ones not yet paid (a Processed payout is followed until the courier marks it Paid)
export async function findNewPayouts(user) {
  const out = { added: [], failed: [], updated: [], settled: [] }
  const nowPaid = []
  for (const meta of (await courierList()).filter((x) => x.enabled && x.payouts && x.keySet)) {
    const c = await courier(meta.code)
    const have = new Map((await sql`SELECT payment_id, status FROM courier_payouts WHERE courier = ${c.code}`).map((k) => [String(k.payment_id), k.status]))
    // Parcels settled in a payout that reached the bank are done
    const done = new Set((await sql`SELECT DISTINCT s->>'tracking' AS t FROM courier_payouts p, jsonb_array_elements(p.shipments) s
      WHERE p.courier = ${c.code} AND s->>'type' ~* 'deliver|return' AND p.status ~* '^paid$'`).map((x) => x.t))
    const open = (await sql`SELECT s.tracking_number FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.courier = ${c.code} AND s.cancelled_at IS NULL AND o.status <> 'Cancelled'`)
      .map((r) => r.tracking_number).filter((t) => !done.has(t))
    // and the parcels of payouts not yet paid, so their status is asked again
    const waiting = (await sql`SELECT DISTINCT s->>'tracking' AS t FROM courier_payouts p, jsonb_array_elements(p.shipments) s
      WHERE p.courier = ${c.code} AND (p.status IS NULL OR p.status !~* '^paid$')`).map((x) => x.t)
    const found = await c.payoutsFor([...new Set([...open, ...waiting])])
    for (const [id, status] of found) {
      if (!have.has(id) || !status || status === have.get(id)) continue
      await sql`UPDATE courier_payouts SET status = ${status}, fetched_at = now() WHERE courier = ${c.code} AND payment_id = ${Number(id)}`
      out.updated.push({ courier: c.code, paymentId: Number(id), status })
      if (isReceived(status)) nowPaid.push([c.code, id])
    }
    const ids = [...found.keys()].filter((id) => !have.has(id))
    if (ids.length) {
      const r = await addPayouts(c.code, ids.slice(0, 25), user, Object.fromEntries(ids.map((id) => [id, { status: found.get(id) }])))
      out.added.push(...r.added); out.failed.push(...r.failed)
      for (const x of r.added) if (isReceived(found.get(String(x.paymentId)))) nowPaid.push([c.code, String(x.paymentId)])
    }
  }
  // Payouts that have just reached the bank: into the books, and their orders Paid (lib/courierSettle.js)
  if (nowPaid.length) {
    const { settlePayout } = await import('./courierSettle.js')
    for (const [code, id] of nowPaid) out.settled.push({ courier: code, paymentId: Number(id), ...(await settlePayout(code, id, user)) })
  }
  return out
}

const PAYOUT_COLS = 'courier, payment_id, paid_at, billing_method, collection, charges, gst, net, wht, sst, ibft, payable, bank, status, shipments, fetched_at'
export async function listPayouts({ from, to, courier: code } = {}) {
  const rows = await db().query(`SELECT ${PAYOUT_COLS} FROM courier_payouts
    WHERE ($1::date IS NULL OR paid_at >= $1::date) AND ($2::date IS NULL OR paid_at < $2::date + 1) AND ($3::text IS NULL OR courier = $3)
    ORDER BY paid_at DESC NULLS LAST, payment_id DESC`, [from || null, to || null, code || null])
  const [orders, names, banks] = await Promise.all([ordersFor(rows.flatMap((r) => r.shipments.map((s) => ({ ...s, courier: r.courier })))), nameMap(), bankMap()])
  return rows.map((r) => shapePayout(r, orders, names, banks))
}

export async function getPayout(code, id) {
  const [r] = await db().query(`SELECT ${PAYOUT_COLS} FROM courier_payouts WHERE courier = $1 AND payment_id = $2`, [code, Number(id)])
  if (!r) throw new HttpError(404, 'Payout not found')
  return shapePayout(r, await ordersFor(r.shipments.map((s) => ({ ...s, courier: r.courier }))), await nameMap(), await bankMap())
}

const nameMap = async () => new Map((await courierList()).map((c) => [c.code, c.name]))
// The courier's API doesn't say which bank a payout went to (only its portal export does): the account's
// payout bank from Admin › Couriers stands in
const bankMap = async () => new Map((await courierList()).map((c) => [c.code, c.settings?.payoutBank || null]))

// The CRM order for each parcel: by the courier's tracking number, or by the order number the courier was
// given (a rebooking went out as SO-000231-2)
const baseOrder = (x) => (String(x || '').match(/SO-\d+/i)?.[0] || '').toUpperCase()
async function ordersFor(parcels) {
  const out = new Map()
  if (!parcels.length) return out
  const tracks = [...new Set(parcels.map((s) => s.tracking))], numbers = [...new Set(parcels.map((s) => baseOrder(s.orderId)).filter(Boolean))]
  const rows = await sql`SELECT o.id, o.order_number, sh.courier, sh.tracking_number, c.name AS customer FROM orders o JOIN customers c ON c.id = o.customer_id
      LEFT JOIN shipments sh ON sh.order_id = o.id AND sh.tracking_number = ANY(${tracks})
    WHERE sh.id IS NOT NULL OR o.order_number = ANY(${numbers})`
  for (const s of parcels) {
    const o = rows.find((r) => r.tracking_number === s.tracking && r.courier === s.courier) || rows.find((r) => r.order_number === baseOrder(s.orderId))
    if (o) out.set(`${s.courier}|${s.tracking}`, { id: o.id, orderNumber: o.order_number, customer: o.customer })
  }
  return out
}

function shapePayout(r, orders, names, banks = new Map()) {
  const collection = n(r.collection), charges = n(r.charges), gst = n(r.gst), net = n(r.net)
  const count = (re) => r.shipments.filter((s) => re.test(s.type)).length
  return {
    courier: r.courier, courierName: names.get(r.courier) || r.courier,
    paymentId: Number(r.payment_id), paidAt: r.paid_at, billingMethod: r.billing_method, fetchedAt: r.fetched_at,
    bank: r.bank || banks.get(r.courier) || null, status: r.status, received: isReceived(r.status),
    collection, charges, gst, wht: n(r.wht), sst: n(r.sst), ibft: n(r.ibft), net, payable: n(r.payable),
    // Everything the courier kept: charges, GST, the taxes it withheld and its transfer fee
    deductions: r2(collection - n(r.payable)),
    parcels: new Set(r.shipments.map((s) => s.tracking)).size,
    // The courier couldn't open this payout: only its export's totals are kept
    detailMissing: !r.shipments.length,
    delivered: count(/deliver/i), returned: count(/return/i), arrival: count(/arrival/i),
    shipments: r.shipments.map((s) => ({ ...s, order: orders.get(`${r.courier}|${s.tracking}`) || null })),
  }
}

// ── Bookings ──────────────────────────────────────────────────────────────
export async function listBookings() {
  const rows = await sql`SELECT o.id, o.order_number, o.status AS order_status, o.order_date, o.amount_pkr, o.balance_due_pkr, o.delivery_city,
      c.city AS customer_city, c.name AS customer, sh.courier, sh.tracking_number, sh.booked_at, sh.status, sh.status_at, sh.stage,
      sh.booked_weight, sh.courier_weight, sh.cod_amount, sh.charges, sh.payment_status, sh.synced_at, sh.label_file_id IS NOT NULL AS has_label
    FROM shipments sh JOIN orders o ON o.id = sh.order_id JOIN customers c ON c.id = o.customer_id
    WHERE sh.cancelled_at IS NULL`
  // Every parcel in the couriers' payouts, with the order number the courier was given
  const pays = await sql`SELECT p.courier, p.payment_id, p.paid_at, p.status AS payout_status, s->>'tracking' AS tracking, s->>'type' AS type, (s->>'amount')::numeric AS amount,
      (s->>'charges')::numeric AS charges, (s->>'gst')::numeric AS gst, s->>'weight' AS weight, s->>'orderId' AS order_ref
    FROM courier_payouts p, jsonb_array_elements(p.shipments) s`
  // Parcels booked on a courier's own site before the CRM kept them: their order, from the payout
  const known = new Set(rows.map((r) => `${r.courier}|${r.tracking_number}`))
  const older = new Map()
  for (const p of pays) if (!known.has(`${p.courier}|${p.tracking}`) && baseOrder(p.order_ref)) older.set(`${p.courier}|${p.tracking}`, { courier: p.courier, tracking: p.tracking, number: baseOrder(p.order_ref) })
  if (older.size) {
    const extra = await sql`SELECT o.id, o.order_number, o.status AS order_status, o.order_date, o.amount_pkr, o.balance_due_pkr, o.delivery_city, c.city AS customer_city, c.name AS customer
      FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.order_number = ANY(${[...new Set([...older.values()].map((x) => x.number))]})`
    for (const x of older.values()) {
      const o = extra.find((e) => e.order_number === x.number)
      if (!o) continue
      const mine = pays.filter((p) => p.courier === x.courier && p.tracking === x.tracking)
      const last = mine.find((p) => /return/i.test(p.type)) || mine.find((p) => /deliver/i.test(p.type)) || mine[0]
      const status = /return/i.test(last.type) ? 'Returned' : /deliver/i.test(last.type) ? 'Delivered' : 'Arrived'
      rows.push({ ...o, courier: x.courier, tracking_number: x.tracking, booked_at: null, status, status_at: last.paid_at, stage: status === 'Arrived' ? 'In transit' : status,
        booked_weight: null, courier_weight: null, charges: null, payment_status: 'Paid out', synced_at: null, has_label: false, fromPayout: true })
    }
  }
  const when = (x) => new Date(x.booked_at || x.order_date).getTime() || 0
  rows.sort((a, b) => when(b) - when(a))
  const names = await nameMap()
  const connectors = new Map(await Promise.all([...new Set(rows.map((r) => r.courier))].map(async (code) => [code, await courier(code)])))
  return rows.map((r) => {
    const c = connectors.get(r.courier)
    const mine = pays.filter((p) => p.courier === r.courier && p.tracking === r.tracking_number)
    const settledAny = mine.filter((p) => /deliver|return/i.test(p.type))
    // Paid out: in a payout that reached the bank. In one the courier has only processed: on its way.
    const settled = settledAny.find((p) => isReceived(p.payout_status))
    const coming = settled ? null : settledAny[0]
    // The courier's actual charges across its payouts, else its latest figure for the parcel
    const actual = mine.length ? r2(mine.reduce((t, p) => t + n(p.charges) + n(p.gst), 0)) : null
    const quoted = r.charges?.total ?? null
    const collect = settled || coming ? n((settled || coming).amount) : n(r.cod_amount ?? r.balance_due_pkr)
    const stage = r.stage || 'Not tracked'
    return {
      id: r.id, orderNumber: r.order_number, orderStatus: r.order_status, customer: r.customer,
      city: r.delivery_city || r.customer_city || '', courier: r.courier, courierName: names.get(r.courier) || r.courier, trackingNumber: r.tracking_number,
      bookedAt: r.booked_at, bookedInCrm: !!r.booked_at, orderDate: r.order_date,
      status: r.status, statusAt: r.status_at, stage,
      bookedWeight: r.booked_weight == null ? null : n(r.booked_weight),
      courierWeight: r.courier_weight == null ? (mine.find((p) => p.weight) ? n(mine.find((p) => p.weight).weight) : null) : n(r.courier_weight),
      collect, charges: actual ?? quoted, chargesFinal: actual != null,
      expected: stage === 'Cancelled' ? null : c.expectedPayout(collect, (actual ?? quoted) != null ? { total: actual ?? quoted } : null)?.payout ?? null,
      paymentStatus: r.payment_status, paidIn: settled ? { courier: r.courier, paymentId: Number(settled.payment_id), paidAt: settled.paid_at } : null,
      payoutComing: coming ? { courier: r.courier, paymentId: Number(coming.payment_id), status: coming.payout_status || null, at: coming.paid_at } : null,
      // Prepaid (nothing to collect): nothing is paid out; the courier's charges come off a later COD payout as
      // a booking line. chargedIn is that payout.
      prepaid: collect <= 0,
      chargedIn: (() => { const x = mine.find((p) => /arrival/i.test(p.type) && n(p.charges) > 0); return x ? { courier: r.courier, paymentId: Number(x.payment_id), paidAt: x.paid_at } : null })(),
      hasLabel: r.has_label, syncedAt: r.synced_at, bookedOutside: !!r.fromPayout,
    }
  })
}

// ── Overview ──────────────────────────────────────────────────────────────
export async function overview({ courier: code } = {}) {
  let [allBookings, payouts, couriers] = await Promise.all([listBookings(), listPayouts({ courier: code }), courierList()])
  // One courier, or all of them (Courier › Overview's courier picker)
  const bookings = code ? allBookings.filter((b) => b.courier === code) : allBookings
  const month = todayPk().slice(0, 7)
  // Only payouts that reached the bank count as paid; the ones the courier has only processed are on their way
  const coming = payouts.filter((p) => !p.received)
  payouts = payouts.filter((p) => p.received)
  const thisMonth = payouts.filter((p) => p.paidAt && new Date(p.paidAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).startsWith(month))
  const count = (stage) => bookings.filter((b) => b.stage === stage).length
  const awaitingPayout = bookings.filter((b) => b.stage === 'Delivered' && !b.paidIn && b.collect > 0)
  const days = (d) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 864e5) : 0)
  const attention = [
    ...bookings.filter((b) => b.stage === 'Delivery problem').map((b) => ({ ...pick(b), why: `Delivery problem: ${b.status}` })),
    ...bookings.filter((b) => b.stage === 'Returned').filter((b) => !b.paidIn).map((b) => ({ ...pick(b), why: 'Returned to the studio' })),
    ...bookings.filter((b) => b.stage === 'Awaiting pickup' && days(b.bookedAt) >= 2).map((b) => ({ ...pick(b), why: `Booked ${days(b.bookedAt)} days ago, not picked up yet` })),
    ...awaitingPayout.filter((b) => days(b.statusAt) >= 7).map((b) => ({ ...pick(b), why: `Delivered ${days(b.statusAt)} days ago, not paid out yet` })),
    ...bookings.filter((b) => b.bookedWeight && b.courierWeight && b.courierWeight > b.bookedWeight && !b.paidIn)
      .map((b) => ({ ...pick(b), why: `${b.courierName} weighed ${b.courierWeight} kg (booked ${b.bookedWeight} kg): higher charges` })),
  ]
  const sum = (list, k) => r2(list.reduce((t, x) => t + (Number(x[k]) || 0), 0))
  return {
    couriers: couriers.filter((c) => c.enabled).map((c) => ({ code: c.code, name: c.name, parcels: bookings.filter((b) => b.courier === c.code).length })),
    stages: Object.fromEntries(STAGES.map((s) => [s, count(s)])),
    awaitingPayout: { parcels: awaitingPayout.length, collect: sum(awaitingPayout, 'collect'), expected: sum(awaitingPayout, 'expected') },
    onTheWay: { ...totals(coming), list: coming.map(({ shipments, ...p }) => p) },
    month: totals(thisMonth),
    allTime: totals(payouts),
    attention,
    recentPayouts: [...coming, ...payouts].slice(0, 5).map(({ shipments, ...p }) => p),
    byMonth: monthly(payouts),
    lastSync: bookings.reduce((m, b) => (b.syncedAt && (!m || b.syncedAt > m) ? b.syncedAt : m), null),
  }
}
// Payouts added up: cash collected, the couriers' charges with GST, the taxes withheld, transfer fees, paid
export function totals(list) {
  const sum = (k) => r2(list.reduce((t, x) => t + (Number(x[k]) || 0), 0))
  return { payouts: list.length, collection: sum('collection'), charges: r2(sum('charges') + sum('gst')), taxes: r2(sum('wht') + sum('sst')), fees: sum('ibft'), paid: sum('payable') }
}
const pick = (b) => ({ id: b.id, orderNumber: b.orderNumber, customer: b.customer, trackingNumber: b.trackingNumber, courierName: b.courierName })
function monthly(payouts) {
  const m = new Map()
  for (const p of payouts) {
    if (!p.paidAt) continue
    const k = new Date(p.paidAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7)
    m.set(k, [...(m.get(k) || []), p])
  }
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => ({ month, ...totals(list) }))
}
