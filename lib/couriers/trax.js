// The Trax connector: everything that speaks Trax's Sonic API ("API Document – SONIC Version 2.0", Apr 2022,
// plus what the live API showed since). It turns Trax into the CRM's common courier shape (lib/couriers/
// index.js); the shipping layer (lib/shipments.js) and the Courier screens never call Trax directly.
// Koko's account: pickup 468603, Apparel, always Rush, charges taken from COD payouts (Reimbursement),
// COD for the balance due or Prepaid when nothing is left to collect, contact details on the airway bill.
// TRAX_API_KEY comes from the Sonic portal (profile, bottom row); TRAX_BASE_URL can point at Trax's test
// server. Trax answers status 0 for success. Settlements in the books stay with lib/finance/trax.js.
import { HttpError } from '../db.js'
import { matchCity, normalPhone, todayPk, description, formatAddress } from './shared.js'

export const code = 'trax'
export const name = 'Trax'
export const configured = () => !!process.env.TRAX_API_KEY

const BASE = () => (process.env.TRAX_BASE_URL || 'https://sonic.pk/api').replace(/\/$/, '')
export const DEFAULT_PICKUP_ID = Number(process.env.TRAX_PICKUP_ADDRESS_ID) || 468603
// Koko always ships Rush (mode 1); Saver Plus (2) is the only other service on the account
export const RUSH = 1
export const SHIPPING_MODES = [{ id: 1, name: 'Rush' }, { id: 2, name: 'Saver Plus' }]
const APPAREL = 1, REGULAR = 1, COD = 1, PREPAID = 4, REIMBURSEMENT = 4

export async function call(method, path, params = {}, { raw = false, timeout = 20000 } = {}) {
  const key = process.env.TRAX_API_KEY
  if (!key) throw new HttpError(400, 'Trax is not connected: add TRAX_API_KEY in Vercel (Sonic portal › profile › API key)')
  const url = new URL(BASE() + path)
  const init = { method, headers: { Authorization: key, Accept: raw ? 'application/pdf' : 'application/json' } }
  if (method === 'GET') for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
  else { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(params) }
  // Reading calls are retried on a dropped connection; booking and cancelling never are, so a parcel is
  // never booked twice
  const safe = method === 'GET' || ['/payments', '/invoice', '/charges_calculate'].includes(path)
  let res
  for (let attempt = 0; ; attempt++) {
    try { res = await send(url, init, timeout); break } catch (err) {
      const why = err.name === 'TimeoutError' ? 'timed out' : [err.message, err.cause?.code || err.cause?.message || err.code].filter(Boolean).join(': ')
      if (!safe || attempt >= 2 || err.name === 'TimeoutError' || err.code === 'ETIMEDOUT') throw new HttpError(502, `Trax didn't answer (${why}). Try again.`)
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1) ** 2))
    }
  }
  if (raw) {
    const buf = Buffer.from(await res.arrayBuffer())
    if (!res.ok || buf.subarray(0, 4).toString() !== '%PDF') throw new HttpError(502, `Trax didn't send the airway bill: ${errorText(tryJson(buf.toString())) || res.statusText}`)
    return buf
  }
  const body = tryJson(await res.text())
  if (!body || body.status !== 0) throw new HttpError(res.status === 401 ? 400 : 422, `Trax: ${errorText(body) || `HTTP ${res.status}`}`)
  return body
}
const tryJson = (t) => { try { return JSON.parse(t) } catch { return null } }

// How requests reach Trax. Trax's server only takes the classic P-256 key exchange, and since 8 Dec 2026 the
// live server's secure handshake to it hung (newer Node versions open with a much larger post-quantum key
// offer, which a firewall in front of Trax drops). So Trax is called through Node's https offering the
// classic curves only, P-256 first: a small handshake Trax answers straight away. The tests' fake Trax
// (a .test host) is reached through fetch, which they replace.
// Returns a fetch-like Response so call() reads it the same way.
export const TRAX_CURVES = 'prime256v1:X25519:secp384r1'
async function send(url, init, timeout) {
  if (url.hostname.endsWith('.test')) return fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
  const https = await import('node:https')
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: init.method, ecdhCurve: TRAX_CURVES, timeout: Math.min(timeout, 15000),
      headers: { ...init.headers, ...(init.body ? { 'Content-Length': Buffer.byteLength(init.body) } : {}) },
    }, (r) => {
      const chunks = []
      r.on('data', (c) => chunks.push(c))
      r.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: r.statusCode, statusText: r.statusMessage })))
      r.on('error', reject)
    })
    const total = setTimeout(() => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), timeout)
    req.on('timeout', () => req.destroy(Object.assign(new Error('no answer in 15 s'), { code: 'ETIMEDOUT' })))
    req.on('error', (e) => { clearTimeout(total); reject(e) })
    req.on('close', () => clearTimeout(total))
    if (init.body) req.write(init.body)
    req.end()
  })
}
// "Error(s) in Input" plus { field: [messages] }, a list, or a plain string
export function errorText(body) {
  if (!body) return ''
  const e = body.errors
  const details = typeof e === 'string' ? [e] : e && typeof e === 'object' ? Object.values(e).flat().map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).filter(Boolean) : []
  return [details.length ? null : body.message, ...details].filter(Boolean).join(' ')
}

// Cities and pickup addresses barely change: cached per server instance for 6 hours
const cache = new Map()
async function cached(key, load) {
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.value
  const value = await load()
  cache.set(key, { value, until: Date.now() + 6 * 3600e3 })
  return value
}
export const cities = () => cached('cities', async () => (await call('GET', '/cities')).cities.map((c) => ({
  id: c.id, name: String(c.name).trim(), modes: c.delivery?.Regular || [],
})))
export const pickupAddresses = () => cached('pickup', async () => (await call('GET', '/pickup_addresses')).pickup_addresses
  .filter((a) => a.status === 1).map((a) => ({ id: a.id, contact: a.person_of_contact, phone: a.phone_number, email: a.email_address, address: a.address, cityId: a.city?.id, city: a.city?.name })))

// ── Booking ───────────────────────────────────────────────────────────────
// Trax's own limits on a booking (the shipping layer checks address, phone and order status for all couriers)
export function problems(order, { city } = {}) {
  const p = []
  if (order.country && !/^pakistan$/i.test(order.country.trim())) p.push(`Ships abroad (${order.country}); Trax books within Pakistan only`)
  if (!city) p.push(order.city ? `Trax has no city called "${order.city}": choose the Trax city` : 'No delivery city')
  else if (city.modes?.length && !city.modes.includes('Rush')) p.push(`Trax doesn't deliver Rush to ${city.name} (only ${city.modes.join(', ')}). Book this one on the Sonic portal.`)
  return p
}

// The booking form's starting values, the same as the spreadsheet used
export function draftFor(order, city, pickupId = DEFAULT_PICKUP_ID, settings = {}) {
  return {
    pickupAddressId: pickupId,
    cityId: city?.id || null,
    cityName: city?.name || order.city || '',
    shippingModeId: RUSH,
    weight: 1,
    amount: Math.max(0, Math.round(Number(order.balanceDue) || 0)),
    pickupDate: todayPk(),
    address: formatAddress(order.address, city?.name || order.city),
    description: description(order),
    instructions: settings.instructions ?? 'Call before delivery',
    showContact: true,
  }
}

// What the parcel is worth: the order amount, or for a PR gift (no amount) its items at their prices
const parcelValue = (order) => Math.max(1, Math.round(Number(order.amount) || (order.items || []).reduce((t, i) => t + (Number(i.unitPrice) || 0) * (Number(i.quantity) || 1), 0) || 0))

// The Sonic book body (Regular service). ref is the order ID Trax is given (SO-000231, or SO-000231-2 on a
// rebooking: Trax takes each order ID once)
export function bookingBody(order, d, ref, fallbackEmail) {
  const amount = Math.max(0, Math.round(Number(d.amount) || 0))
  return {
    service_type_id: REGULAR,
    pickup_address_id: Number(d.pickupAddressId),
    information_display: d.showContact === false ? 0 : 1,
    consignee_city_id: Number(d.cityId),
    consignee_name: String(order.customer || '').slice(0, 100),
    consignee_address: String(d.address || formatAddress(order.address, d.cityName || order.city)).replace(/\s*\n\s*/g, ', ').slice(0, 190),
    consignee_phone_number_1: normalPhone(order.phone),
    consignee_email_address: String(/@/.test(order.email || '') ? order.email : fallbackEmail).slice(0, 100),
    order_id: ref,
    item_product_type_id: APPAREL,
    item_description: String(d.description || description(order)).slice(0, 190),
    item_quantity: Math.max(1, Number(order.quantity) || 1),
    item_insurance: 0,
    // Product value, as on the Excel bookings (Trax uses it for insurance claims only)
    item_price: Math.max(0, Math.round(Number(order.amount) || 0)),
    pieces_quantity: 1,
    pickup_date: d.pickupDate || todayPk(),
    special_instructions: String(d.instructions || '').slice(0, 190),
    estimated_weight: Math.max(0.1, Number(d.weight) || 1),
    shipping_mode_id: RUSH,
    amount,
    // Nothing to collect: Trax wants the parcel's value instead ("parcel_value", above 0; not in the 2022 document)
    ...(amount > 0 ? {} : { parcel_value: parcelValue(order) }),
    payment_mode_id: amount > 0 ? COD : PREPAID,
    charges_mode_id: REIMBURSEMENT,
    open_shipment: 0,
  }
}

// Everything the booking form needs: cities, pickup addresses, the starting values and Trax's own problems
export async function prepare(order, input = {}, settings = {}) {
  const [list, pickups] = await Promise.all([cities(), pickupAddresses()])
  const preferred = Number(input.pickupAddressId || settings.pickupAddressId || DEFAULT_PICKUP_ID)
  const city = (input.cityId && list.find((c) => c.id === Number(input.cityId))) || matchCity(order.city, list)
  const pickupId = pickups.some((a) => a.id === preferred) ? preferred : pickups[0]?.id
  return {
    city, pickups,
    draft: draftFor(order, city, pickupId, settings),
    problems: problems(order, { city }),
    pickupOptions: pickups.map(({ id, address, city: pc }) => ({ id, label: `${pc} · ${String(address).replace(/\s+/g, ' ').slice(0, 60)}` })),
  }
}

export async function quote({ pickupAddressId, cityId, weight = 1, amount = 0 }, settings = {}) {
  if (!cityId) return null
  const pickupId = Number(pickupAddressId || settings.pickupAddressId || DEFAULT_PICKUP_ID)
  const pickup = (await pickupAddresses()).find((a) => a.id === pickupId)
  if (!pickup) throw new HttpError(400, `Trax pickup address ${pickupId} is not on the Trax account`)
  const r = await call('POST', '/charges_calculate', {
    service_type_id: REGULAR, origin_city_id: pickup.cityId, destination_city_id: Number(cityId),
    estimated_weight: Math.max(0.1, Number(weight) || 1), shipping_mode_id: RUSH, amount: Math.max(0, Math.round(Number(amount) || 0)),
  })
  const c = r.information?.charges || {}
  return { charges: Number(c.total_charges) || 0, gst: Number(c.gst) || 0, total: (Number(c.total_charges) || 0) + (Number(c.gst) || 0),
    netPayable: c.net_payable == null ? null : Number(c.net_payable), chargeableWeight: r.information?.chargeable_weight ?? null }
}

// Book the parcel. Returns the tracking number and what was sent.
export async function book(order, input, ref, settings = {}) {
  const { city, pickups } = await prepare(order, input, settings)
  const p = problems(order, { city })
  if (p.length) throw new HttpError(400, p.join('. '))
  const pickup = pickups.find((a) => a.id === Number(input.pickupAddressId || settings.pickupAddressId || DEFAULT_PICKUP_ID))
  if (!pickup) throw new HttpError(400, 'Choose a Trax pickup address')
  const body = bookingBody(order, { ...draftFor(order, city, pickup.id, settings), ...input, cityId: city.id, pickupAddressId: pickup.id }, ref, pickup.email)
  let r
  try { r = await call('POST', '/shipment/book', body) } catch (err) {
    // Trax can refuse Prepaid with a bare "Error(s) in Input". Nothing was booked: try COD for nothing to collect.
    if (!(body.payment_mode_id === PREPAID && /Error\(s\) in Input$/.test(err.message))) throw err
    body.payment_mode_id = COD
    body.amount = 0
    r = await call('POST', '/shipment/book', body).catch((again) => {
      if (!/Error\(s\) in Input$/.test(again.message)) throw again
      throw new HttpError(422, `Trax refused the booking without naming a field (both as Prepaid and as COD for PKR 0). The most likely reason: order ID ${body.order_id} was already used on the Sonic portal (an earlier upload or booking). Search it under Order ID on Sonic; if it is there, add its tracking number here instead of booking again.`)
    })
  }
  const trackingNumber = String(r.tracking_number ?? r['tracking number'] ?? r.tracking_no ?? '').trim()
  if (!trackingNumber) throw new HttpError(502, `Trax booked it but sent no tracking number (${r.message || 'no message'}). Check the Sonic portal before booking again.`)
  return { trackingNumber, bookedWeight: body.estimated_weight, cod: body.amount, cityId: body.consignee_city_id, request: body }
}

// The airway bill PDF. Trax refuses it once the rider has collected the parcel ("Already Received").
export const label = (tracking) => call('GET', '/shipment/air_waybill', { tracking_number: tracking, type: 1 }, { raw: true })
export const labelGone = (err) => /already received/i.test(err?.message || '')

export const cancel = (tracking) => call('POST', '/shipment/cancel', { tracking_number: tracking })

// ── Tracking ──────────────────────────────────────────────────────────────
// Newest first. forCustomer: Trax's general tracking (type 1), without weights and payment statuses.
export function historyOf(r) {
  return (r?.details?.tracking_history || []).map((h) => ({ status: h.status, reason: h.status_reason || null, at: h.timestamp ? new Date(h.timestamp * 1000).toISOString() : null }))
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
}
export const statusText = (h) => (h ? h.status + (h.reason ? ` (${h.reason})` : '') : null)
export async function track(tracking, { forCustomer = false } = {}) {
  const r = await call('GET', '/shipment/track', { tracking_number: tracking, type: forCustomer ? 1 : 0 })
  const d = r.details || {}
  return {
    history: historyOf(r),
    info: { origin: d.pickup?.origin || null, destination: d.consignee?.destination || null, consignee: d.consignee?.name || null,
      weight: n(d.order_information?.weight), shippingMode: d.order_information?.shipping_mode || null, collect: n(d.order_information?.amount), orderRef: d.order_id || null },
  }
}

// Trax's status text in the stages the studio works with (the same for every courier)
export function stageOf(status) {
  const s = String(status || '').toLowerCase()
  if (!s) return 'Not tracked'
  if (/cancel/.test(s)) return 'Cancelled'
  if (/return|rto|refus/.test(s)) return 'Returned'
  if (/unsuccess|failed|attempt|hold|not deliver|not\s*avail|not\s*respond|reschedul/.test(s)) return 'Delivery problem'
  if (/delivered/.test(s)) return 'Delivered'
  if (/booked/.test(s)) return 'Awaiting pickup'
  return 'In transit'
}

// Charges, payout status and payments for one parcel. Trax answers "No Payments" / "No Payment Status" until
// it pays out: those are empty, not errors. One part failing doesn't hide the others.
const n = (v) => (v == null || v === '' ? null : Number(v))
const round2 = (x) => Math.round(x * 100) / 100
export async function money(tracking) {
  const soft = (p) => p.then((r) => ({ r }), (err) => ({ err: /no payment/i.test(err.message) ? null : err.message }))
  const [charges, payStatus, payments] = await Promise.all([
    soft(call('GET', '/shipment/charges', { tracking_number: tracking })),
    soft(call('GET', '/shipment/payment_status', { tracking_number: tracking })),
    soft(call('GET', '/shipment/payments', { tracking_number: tracking })),
  ])
  // Trax works out its charges once the parcel is weighed at pickup; until then it answers zeros
  const c = Number(charges.r?.charges?.total_charges) > 0 ? charges.r.charges : null
  return {
    charges: c ? { weight: n(c.weight_charges), fuel: n(c.fuel_surcharge), faf: n(c.faf_charges), cashHandling: n(c.cash_handling_charges),
      charges: n(c.total_charges), gst: n(c.gst), total: round2((n(c.total_charges) || 0) + (n(c.gst) || 0)), netPayable: n(c.net_payable) } : null,
    paymentStatus: payStatus.r?.current_payment_status || null,
    paidOut: /processed|paid/i.test(payStatus.r?.current_payment_status || ''),
    payments: (payments.r?.payments || []).map((x) => ({ id: x.id, at: x.datetime, type: x.type, amount: n(x.amount), charges: n(x.charges), gst: n(x.gst), payable: n(x.payable) })),
    errors: [['Charges', charges.err], ['Payment status', payStatus.err], ['Payments', payments.err]].filter(([, e]) => e).map(([k, e]) => `${k}: ${e}`),
  }
}

// What Trax should pay for a parcel: the cash it collects less its charges (with GST), the 2% income tax it
// withholds (s6A) and the 2% COD sales tax, as on its invoices. The IBFT fee is per payout, not per parcel.
export const COD_WHT_RATE = 0.02, COD_SST_RATE = 0.02
export function expectedPayout(collect, charges) {
  const cash = Number(collect) || 0
  if (cash <= 0 && !charges) return null
  const wht = round2(cash * COD_WHT_RATE), sst = round2(cash * COD_SST_RATE), courier = charges?.total || 0
  return { collect: cash, charges: courier, wht, sst, payout: round2(cash - courier - wht - sst), final: !!charges }
}

// ── Payouts ───────────────────────────────────────────────────────────────
// Trax's fee for each bank transfer (its invoices: "IBFT Charges 100"); the API leaves it out
export const IBFT = 100

// One Sonic payout (/invoice, type 2) in the common payout shape: totals and one entry per parcel
export function payoutFrom(id, p) {
  const shipments = (p.shipments || []).flatMap((o) => Object.entries(o)).map(([tracking, s]) => ({
    tracking: String(tracking), type: s.payment_type || '', amount: n(s.amount) || 0,
    weight: s.actual_weight == null ? null : n(s.actual_weight),
    weightCharges: n(s.weight_charges) || 0, fuel: n(s.fuel_surcharge) || 0, faf: n(s.faf_charges) || 0, cashHandling: n(s.cash_handling_charges) || 0,
    returnCharges: n(s.return_charges) || 0, charges: n(s.total_charges) || 0, gst: n(s.gst) || 0,
  }))
  // The cash Trax collected is on the Delivered rows; Arrival rows carry the booking charges
  const collection = round2(shipments.filter((s) => /deliver/i.test(s.type)).reduce((t, s) => t + s.amount, 0))
  const charges = n(p.total_charges) || 0, gst = n(p.total_gst) || 0, net = n(p.total_invoice_amount) || 0
  // What's left between collection and net is the 2% WHT and the 2% COD SST, always equal
  const withheld = round2(Math.max(0, collection - charges - gst - net))
  return {
    paymentId: Number(id), paidAt: p.invoice_date ? `${String(p.invoice_date).replace(' ', 'T')}+05:00` : null,
    billingMethod: p.billing_method || null, collection, charges, gst, net,
    wht: round2(withheld / 2), sst: round2(withheld - round2(withheld / 2)), ibft: IBFT,
    // Sonic rounds the payout to whole rupees
    payable: Math.round(net - IBFT), shipments,
  }
}

// A payout with every parcel's order reference (the payout doesn't name the order; Trax tracking does)
export async function payout(id) {
  const r = await call('POST', '/invoice', { id: Number(id), type: 2 })
  const p = payoutFrom(id, r.payments || {})
  const refs = new Map()
  await Promise.all([...new Set(p.shipments.map((s) => s.tracking))].map((t) =>
    call('GET', '/shipment/track', { tracking_number: t, type: 1 }).then((x) => refs.set(t, x.details?.order_id || null), () => null)))
  p.shipments = p.shipments.map((s) => ({ ...s, orderId: refs.get(s.tracking) || null }))
  return p
}

// The payouts Trax has for these parcels (Sonic /payments), each with its status. Trax first marks a payout
// "Processed" (worked out, not sent) and "Paid" once the transfer is made: only then is the money in the bank.
export function payoutStatusesFrom(r) {
  const out = new Map()
  const lists = Array.isArray(r?.payments) ? [r.payments] : Object.values(r?.payments || {})
  for (const l of lists) for (const x of [].concat(l || [])) {
    if (!x?.payment_id) continue
    const id = String(x.payment_id), status = x.payment_status ? String(x.payment_status).trim() : null
    // A payout is Paid only when every line of it is
    if (!out.has(id) || (out.get(id) === 'Paid' && status && status !== 'Paid')) out.set(id, status)
  }
  return out
}
export async function payoutsFor(trackings) {
  const out = new Map()
  for (let i = 0; i < trackings.length; i += 50) {
    const r = await call('POST', '/payments', { tracking_number: trackings.slice(i, i + 50) }).catch((err) => (/no payment/i.test(err.message) ? { payments: [] } : Promise.reject(err)))
    for (const [id, status] of payoutStatusesFrom(r)) if (!out.has(id) || (out.get(id) === 'Paid' && status !== 'Paid')) out.set(id, status)
  }
  return out
}
export const payoutIdsFor = async (trackings) => [...(await payoutsFor(trackings)).keys()]

// One row of the Sonic portal's Finance › Payments Excel export: its bank, status and printed figures
export function fromExportRow(x = {}) {
  const v = (k) => (x[k] == null || x[k] === '' ? null : Number(String(x[k]).replace(/,/g, '')) || 0)
  return { bank: x.bank ? String(x.bank).trim() : null, status: x.status ? String(x.status).trim() : null,
    collection: v('collection'), charges: v('charges'), gst: v('gst'), payable: v('payable'), wht: v('wht'), sst: v('sst'),
    paidAt: x.paidAt ? `${String(x.paidAt).trim().replace(' ', 'T')}+05:00` : null }
}
// Trax can't open some early payouts ("Server Error"): the export row's totals stand in
export const emptyPayout = (id) => ({ paymentId: Number(id), paidAt: null, billingMethod: null, collection: 0, charges: 0, gst: 0, net: 0, wht: 0, sst: 0, ibft: IBFT, payable: 0, shipments: [] })

// Admin › Couriers › Check connection: can this server reach Trax? Where it runs, the address it connects
// from (for Trax to whitelist), and each step to sonic.pk with a well-known site alongside for comparison
export async function diagnose() {
  const { lookup } = await import('node:dns/promises')
  const net = await import('node:net')
  const host = new URL(BASE()).hostname
  const tcp = (h) => new Promise((resolve) => {
    const t0 = Date.now()
    const s = net.connect({ host: h, port: 443, timeout: 8000 })
    s.once('connect', () => { s.destroy(); resolve({ ok: true, ms: Date.now() - t0 }) })
    s.once('timeout', () => { s.destroy(); resolve({ ok: false, error: 'no answer in 8 s' }) })
    s.once('error', (e) => resolve({ ok: false, error: e.code || e.message }))
  })
  const step = async (h) => {
    const dns = await lookup(h, { all: true }).then((a) => a.map((x) => x.address), (e) => ({ error: e.code || e.message }))
    return { host: h, addresses: dns, connect: Array.isArray(dns) ? await tcp(h) : null }
  }
  const [trax, control, ip] = await Promise.all([step(host), step('www.google.com'),
    fetch('https://api.ipify.org?format=json', { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).then((j) => j.ip)
      .catch(() => fetch('https://ifconfig.me/ip', { signal: AbortSignal.timeout(5000) }).then((r) => r.text()).then((t) => t.trim()))
      .catch(() => null)])
  // The secure handshake on its own, allowed 25 s: slow (fixable by waiting longer) or held up (blocked)
  const tls = await import('node:tls')
  const shake = (curves) => new Promise((resolve) => {
    const t0 = Date.now()
    const s = tls.connect({ host, port: 443, servername: host, timeout: 10000, ...(curves ? { ecdhCurve: curves } : {}) })
    s.once('secureConnect', () => { const protocol = s.getProtocol?.() || null; s.destroy(); resolve({ ok: true, ms: Date.now() - t0, protocol }) })
    s.once('timeout', () => { s.destroy(); resolve({ ok: false, error: 'no answer in 10 s' }) })
    s.once('error', (e) => resolve({ ok: false, error: e.code || e.message }))
  })
  // Node's default offer, and the classic one the CRM now uses for Trax
  const [handshakeDefault, handshake] = trax.connect?.ok ? await Promise.all([shake(null), shake(TRAX_CURVES)]) : [null, null]
  let api = null
  if (handshake?.ok) {
    const t0 = Date.now()
    api = await call('GET', '/cities').then((r) => ({ ok: true, cities: r.cities?.length, ms: Date.now() - t0 }), (e) => ({ ok: false, error: e.message, ms: Date.now() - t0 }))
  }
  return { region: process.env.VERCEL_REGION || 'local', node: process.version, openssl: process.versions.openssl, outboundIp: ip, trax: { ...trax, handshake, handshakeDefault }, control, api }
}
