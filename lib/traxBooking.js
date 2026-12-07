// Trax booking straight from an order, per Trax's "API Document – SONIC Version 2.0" (Apr 2022). Replaces
// the bulk-upload spreadsheet (src/utils/generateCourierExcel.js, kept as a fallback) with the same values:
// pickup address 468603, Apparel, Rush, charges deducted from the COD payout (Reimbursement, 4), COD for
// the balance due or Prepaid (4) when nothing is left to collect, contact details shown on the airway bill.
// TRAX_API_KEY comes from the Sonic portal (profile, bottom row). TRAX_BASE_URL can point at the test
// server (http://app.sonic.pk/api) with a test key. Trax answers status 0 for success.
// Settlements (what Trax pays out) stay with lib/finance/trax.js.
import { neon } from '@neondatabase/serverless'
import { PDFDocument } from 'pdf-lib'
import { HttpError, getOrder } from './db.js'
import { saveFile, getFile } from './finance/files.js'

const sql = neon(process.env.DATABASE_URL)
const BASE = () => (process.env.TRAX_BASE_URL || 'https://sonic.pk/api').replace(/\/$/, '')
export const DEFAULT_PICKUP_ID = Number(process.env.TRAX_PICKUP_ADDRESS_ID) || 468603
// The two services on Koko's Trax account (the Excel template's list)
// Koko always ships Rush (Trax mode 1); Saver Plus (2) is the only other service on the account
export const RUSH = 1
export const SHIPPING_MODES = [{ id: 1, name: 'Rush' }, { id: 2, name: 'Saver Plus' }]
const APPAREL = 1, REGULAR = 1, COD = 1, PREPAID = 4, REIMBURSEMENT = 4

export async function call(method, path, params = {}, { raw = false, timeout = 20000 } = {}) {
  const key = process.env.TRAX_API_KEY
  if (!key) throw new HttpError(400, 'Trax is not connected: add TRAX_API_KEY in Vercel (Sonic portal › profile › API key)')
  const url = new URL(BASE() + path)
  const init = { method, headers: { Authorization: key, Accept: raw ? 'application/pdf' : 'application/json' }, signal: AbortSignal.timeout(timeout) }
  if (method === 'GET') for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v))
  else { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(params) }
  let res
  try { res = await fetch(url, init) } catch (err) { throw new HttpError(502, `Trax didn't answer (${err.name === 'TimeoutError' ? 'timed out' : err.message}). Try again.`) }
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
// "Error(s) in Input" plus { field: [messages] }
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

// ── Pure helpers (tested in tests/trax-booking.test.js) ───────────────────
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '')
// The order's city to a Trax city: exact name first, then a few spellings people use
const ALIASES = { isb: 'islamabad', lhr: 'lahore', khi: 'karachi', pindi: 'rawalpindi', rwp: 'rawalpindi', fsd: 'faisalabad', dha: 'lahore' }
export function matchCity(name, list) {
  const n = norm(name)
  if (!n) return null
  const byName = (x) => list.find((c) => norm(c.name) === x)
  return byName(n) || byName(ALIASES[n] || '') || null
}
// Pakistani mobile in the 03001234567 form Trax wants; '' when it can't be one
export function normalPhone(phone) {
  let d = String(phone || '').replace(/\D/g, '')
  if (d.startsWith('0092')) d = d.slice(2)
  if (d.startsWith('92') && d.length === 12) d = '0' + d.slice(2)
  if (d.length === 10 && d.startsWith('3')) d = '0' + d
  return /^03\d{9}$/.test(d) ? d : ''
}
export const todayPk = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
export const traxOrderId = (order) => (order.traxBookings > 0 ? `${order.orderNumber}-${order.traxBookings + 1}` : order.orderNumber)
// As on the Excel bookings: "SO-000228 | Shopify #1188 | DUNE VELORA Size Medium Qty 1"
const SIZE_WORDS = { XS: 'X-Small', S: 'Small', M: 'Medium', L: 'Large', XL: 'X-Large', XXL: 'XX-Large' }
export function description(order) {
  const lines = (order.items || []).map((i) => {
    const size = String(i.size || '').trim()
    return `${i.product}${size ? ` Size ${SIZE_WORDS[size.toUpperCase()] || size}` : ''} Qty ${i.quantity || 1}`
  })
  const shopify = order.shopifyOrderNumber ? `Shopify #${String(order.shopifyOrderNumber).replace(/^#/, '')}` : null
  return [order.orderNumber, shopify, lines.join(', ') || 'Outfit'].filter(Boolean).join(' | ').slice(0, 190)
}

// The delivery address the way couriers read it: "house 12 street 3 f7/2 islamabad, House" in Islamabad
// becomes "House # 12, Street # 3, F-7/2, Islamabad". Words get a capital first letter, short codes
// (DHA, 26-LG) stay capitals, a repeated city or a stray "House" label from the website checkout is dropped,
// and the city goes once at the end.
const NUMBERED = [
  [/^(?:house|h)$/, 'House'], [/^(?:street|st|str|gali)$/, 'Street'], [/^(?:plot)$/, 'Plot'], [/^(?:flat|apt|apartment)$/, 'Flat'],
  [/^(?:shop)$/, 'Shop'], [/^(?:office)$/, 'Office'], [/^(?:lane)$/, 'Lane'], [/^(?:sector)$/, 'Sector'], [/^(?:block|blk)$/, 'Block'], [/^(?:phase|ph)$/, 'Phase'],
]
const UPPER = new Set(['dha', 'pwd', 'pcsir', 'wapda', 'pia', 'nfc', 'eme', 'pchs', 'gor', 'cbr', 'ichs', 'pechs', 'smchs', 'kda', 'lda', 'cda',
  'pgechs', 'phechs', 'nespak', 'ghq', 'hq', 'gt', 'uet', 'lums', 'fccu', 'ptcl', 'ntc', 'wwf', 'pmdc', 'pak'])
const SMALL = new Set(['and', 'of', 'the'])
const LABELS = /^(?:house|home|office|apartment|flat|work|other|pakistan)$/i
const PROVINCES = /^(?:punjab|sindh|kpk|kp|khyber|pakhtunkhwa|balochistan|baluchistan|ict|gilgit|baltistan|ajk|pakistan)$/i
const isNumberish = (w) => /^\d+[a-z]?(?:[-/][a-z0-9]+)*$|^[a-z]{1,2}-?\d+[a-z]?(?:[-/][a-z0-9]+)*$/i.test(w)
const sectorOf = (w) => { const m = /^([d-i])-?(\d{1,2})(?:\/(\d))?$/i.exec(w); return m ? `${m[1].toUpperCase()}-${m[2]}${m[3] ? `/${m[3]}` : ''}` : null }
// One word: "lahore" Lahore, "26-lg" 26-LG, "275-zeeshan" 275-Zeeshan, "15th" 15th, "dha" DHA
function word(w) {
  const lower = w.toLowerCase()
  if (UPPER.has(lower.replace(/[^a-z]/g, ''))) return w.toUpperCase()
  if (/^\d+(?:st|nd|rd|th)$/i.test(w)) return lower
  if (/\d/.test(w)) return w.split(/([-/])/).map((p) => (/\d/.test(p) || p.length <= 2 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1).toLowerCase())).join('')
  if (w.length <= 3 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w     // already a code: LG, GT
  return lower.replace(/(^|[-'(.])([a-zà-ɏ])/g, (m, a, b) => a + b.toUpperCase())
}
// Phone numbers, "Pakistan", postcodes and the province are left off the airway bill (the phone has its own field)
const PHONE = /(?:\b(?:contact|cell|mobile|mob|phone|ph|tel|whatsapp)\b\s*(?:no\.?|#)?\s*:?\s*)?(?:\+\s?92|\b0092|\b92|\b0)\s?-?3\d{2}\s?-?\d{3}\s?-?\d{4}\b/gi
function clean(part) {
  const words = part.replace(PHONE, ' ').replace(/(?<=\w)\+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  while (words.length && (PROVINCES.test(words[words.length - 1]) || /^\d{5}$/.test(words[words.length - 1]))) words.pop()
  return words
}
export function formatAddress(address, city = '') {
  const cityN = norm(city)
  const out = []
  for (let part of String(address || '').split(/[\n,;]+/)) {
    part = part.replace(/\s+/g, ' ').replace(/\.+$/, '').trim()
    if (!part || LABELS.test(part)) continue
    const words = clean(part)
    // A trailing city name ("Cantt Sialkot", "Lahore Punjab 54700") is dropped: the city is added once at the end
    while (cityN && words.length > 1 && norm(words[words.length - 1]) === cityN) { words.pop(); while (words.length && (PROVINCES.test(words[words.length - 1]) || /^\d{5}$/.test(words[words.length - 1]))) words.pop() }
    if (!words.length || (cityN && norm(words.join('')) === cityN)) continue
    const segs = []
    let cur = []
    const flush = () => { if (cur.length) segs.push(cur.join(' ')); cur = [] }
    for (let i = 0; i < words.length; i++) {
      const raw = words[i], w = raw.toLowerCase().replace(/[#:.]+$/, '')
      const label = NUMBERED.find(([re]) => re.test(w))?.[1]
      // "house no 10", "h# 10", "st. 5", "street #65"
      let j = i + 1
      while (j < words.length && /^(?:no[.:]?|#|number|num)$/i.test(words[j])) j++
      // "no.237", "no:12", "#45" glued to the number
      let next = words[j] && words[j].replace(/^(?:no[.:]|#)(?=\w)/i, ''), glued = null
      if (!label && /^(?:h|house|st|street)#\d/i.test(raw)) { glued = raw.split('#') }
      if (glued) { flush(); cur.push(`${NUMBERED.find(([re]) => re.test(glued[0].toLowerCase()))[1]} # ${glued[1].toUpperCase()}`); flush(); continue }
      if (label && next && (isNumberish(next.replace(/^#/, '')) || (['Block', 'Sector', 'Phase'].includes(label) && /^[a-z]{1,2}\d?$/i.test(next)))) {
        if (label !== 'Phase' && label !== 'Block') flush()
        const val = next.replace(/^#/, '')
        cur.push(['House', 'Street', 'Plot', 'Flat', 'Shop', 'Office', 'Lane'].includes(label) ? `${label} # ${val.toUpperCase()}` : `${label} ${sectorOf(val) || val.toUpperCase()}`)
        // "DHA Phase 6" stays together; house and street numbers are their own parts
        if (label !== 'Phase' && label !== 'Block') flush()
        i = j
        continue
      }
      const sector = sectorOf(w)
      if (sector) { flush(); segs.push(sector); continue }
      // "Quaid e Azam Road": Quaid-e-Azam Road
      if (/^e$/i.test(raw) && cur.length && words[i + 1] && !/^(?:Block|Sector|Phase) /.test(cur[cur.length - 1])) { cur[cur.length - 1] += `-e-${word(words[++i])}`; continue }
      cur.push(cur.length && SMALL.has(raw.toLowerCase()) ? raw.toLowerCase() : word(raw))
    }
    flush()
    for (const s of segs) if (!out.some((x) => x.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  // "DHA" then "Phase 6" read as one: join a lone code with the phase/block after it
  const joined = []
  for (const s of out) {
    if (/^(?:Phase|Block) /.test(s) && joined.length && /^[A-Z]{2,5}$/.test(joined[joined.length - 1])) joined[joined.length - 1] += ` ${s}`
    else joined.push(s)
  }
  if (city) joined.push(word(String(city).trim()))
  return joined.join(', ').slice(0, 190)
}

// What stops a booking, in words the studio can act on
export function problems(order, { cityId } = {}) {
  const p = []
  if (order.trackingNumber) p.push(`Already has Trax tracking number ${order.trackingNumber}`)
  if (order.country && !/^pakistan$/i.test(order.country.trim())) p.push(`Ships abroad (${order.country}); Trax books within Pakistan only`)
  if (order.status === 'Cancelled' || order.status === 'Returned') p.push(`Order is ${order.status}`)
  if (!String(order.address || '').trim()) p.push('No delivery address')
  if (!normalPhone(order.phone)) p.push(order.phone ? `Phone ${order.phone} is not a Pakistani mobile (03XXXXXXXXX)` : 'No phone number')
  if (!cityId) p.push(order.city ? `Trax has no city called "${order.city}": choose the Trax city` : 'No delivery city')
  return p
}

// The booking form's starting values, the same as the spreadsheet used
export function draftFor(order, city, pickupId = DEFAULT_PICKUP_ID) {
  const amount = Math.max(0, Math.round(Number(order.balanceDue) || 0))
  return {
    pickupAddressId: pickupId,
    cityId: city?.id || null,
    cityName: city?.name || order.city || '',
    shippingModeId: 1,
    weight: 1,
    amount,
    pickupDate: todayPk(),
    address: formatAddress(order.address, city?.name || order.city),
    description: description(order),
    instructions: 'Call before delivery',
    showContact: true,
  }
}

// What the parcel is worth: the order amount, or for a PR gift (no amount) its items at their prices
const parcelValue = (order) => Math.max(1, Math.round(Number(order.amount) || (order.items || []).reduce((t, i) => t + (Number(i.unitPrice) || 0) * (Number(i.quantity) || 1), 0) || 0))

// The Sonic book body (Regular service)
export function bookingBody(order, d, fallbackEmail) {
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
    order_id: traxOrderId(order),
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

// ── Calls ─────────────────────────────────────────────────────────────────
async function orderWithTrax(id) {
  const order = await getOrder(id)
  const [t] = await sql`SELECT trax_bookings, trax_booked_at, trax_status FROM orders WHERE id = ${order.id}`
  return { ...order, traxBookings: t.trax_bookings }
}

export async function quote({ pickupAddressId = DEFAULT_PICKUP_ID, cityId, weight = 1, amount = 0 }) {
  if (!cityId) return null
  const pickup = (await pickupAddresses()).find((a) => a.id === Number(pickupAddressId))
  if (!pickup) throw new HttpError(400, `Trax pickup address ${pickupAddressId} is not on the Trax account`)
  const r = await call('POST', '/charges_calculate', {
    service_type_id: REGULAR, origin_city_id: pickup.cityId, destination_city_id: Number(cityId),
    estimated_weight: Math.max(0.1, Number(weight) || 1), shipping_mode_id: RUSH, amount: Math.max(0, Math.round(Number(amount) || 0)),
  })
  const c = r.information?.charges || {}
  return { charges: Number(c.total_charges) || 0, gst: Number(c.gst) || 0, total: (Number(c.total_charges) || 0) + (Number(c.gst) || 0),
    netPayable: c.net_payable == null ? null : Number(c.net_payable), chargeableWeight: r.information?.chargeable_weight ?? null }
}

// Everything the booking form needs for one order
export async function preview(id) {
  const order = await orderWithTrax(id)
  const [list, pickups] = await Promise.all([cities(), pickupAddresses()])
  const city = matchCity(order.city, list)
  const draft = draftFor(order, city, pickups.some((a) => a.id === DEFAULT_PICKUP_ID) ? DEFAULT_PICKUP_ID : pickups[0]?.id)
  const blockers = problems(order, { cityId: draft.cityId })
  if (city?.modes.length && !city.modes.includes('Rush')) blockers.push(`Trax doesn't deliver Rush to ${city.name}: book this one on the Sonic portal`)
  const q = draft.cityId ? await quote(draft).catch(() => null) : null
  return {
    order: { id: order.id, orderNumber: order.orderNumber, customer: order.customer, phone: order.phone, address: order.address, city: order.city, status: order.status, balanceDue: order.balanceDue, quantity: order.quantity },
    draft, problems: blockers, quote: q,
    pickupAddresses: pickups.map(({ id: pid, address, city: pc }) => ({ id: pid, label: `${pc} · ${String(address).replace(/\s+/g, ' ').slice(0, 60)}` })),
  }
}

export async function book(id, input = {}, user) {
  const order = await orderWithTrax(id)
  const list = await cities()
  const city = list.find((c) => c.id === Number(input.cityId)) || matchCity(order.city, list)
  const blockers = problems(order, { cityId: city?.id })
  if (blockers.length) throw new HttpError(400, blockers.join('. '))
  if (city.modes.length && !city.modes.includes('Rush')) throw new HttpError(400, `Trax doesn't deliver Rush to ${city.name} (only ${city.modes.join(', ')}). Book this one on the Sonic portal.`)
  const pickups = await pickupAddresses()
  const pickup = pickups.find((a) => a.id === Number(input.pickupAddressId || DEFAULT_PICKUP_ID))
  if (!pickup) throw new HttpError(400, 'Choose a Trax pickup address')
  const body = bookingBody(order, { ...draftFor(order, city, pickup.id), ...input, cityId: city.id, pickupAddressId: pickup.id }, pickup.email)
  let r
  try { r = await call('POST', '/shipment/book', body) } catch (err) {
    // Koko's account is a Reimbursement account (Trax takes its charges from COD payouts): Trax refuses
    // Prepaid with a bare "Error(s) in Input". Nothing was booked, so book it as COD for nothing to collect.
    if (!(body.payment_mode_id === PREPAID && /Error\(s\) in Input$/.test(err.message))) throw err
    body.payment_mode_id = COD
    body.amount = 0
    r = await call('POST', '/shipment/book', body).catch((again) => {
      if (!/Error\(s\) in Input$/.test(again.message)) throw again
      throw new HttpError(422, `Trax refused the booking without naming a field (both as Prepaid and as COD for PKR 0). The most likely reason: order ID ${body.order_id} was already used on the Sonic portal (an earlier upload or booking). Search it under Order ID on Sonic; if it is there, add its tracking number here instead of booking again.`)
    })
  }
  const tracking = String(r.tracking_number ?? r['tracking number'] ?? r.tracking_no ?? '').trim()
  if (!tracking) throw new HttpError(502, `Trax booked it but sent no tracking number (${r.message || 'no message'}). Check the Sonic portal before booking again.`)
  await sql`UPDATE orders SET tracking_number = ${tracking}, trax_booked_at = now(), trax_status = 'Shipment - Booked', trax_status_at = now(),
    trax_bookings = trax_bookings + 1, trax_label_file_id = NULL, trax_booked_weight = ${body.estimated_weight},
    trax_weight = NULL, trax_charges = NULL, trax_payment_status = NULL, trax_synced_at = NULL, updated_by = ${user?.id ?? null}, updated_at = now() WHERE id = ${order.id}`
  // Keep the airway bill now, while Trax still gives it out. A failure here doesn't undo the booking:
  // the order screen fetches it again on the first print.
  const label = await keepLabel(order.id, tracking, order.orderNumber, user).then(() => true, () => false)
  // A website order: fulfilled in Shopify with this tracking number
  const sync = await import('./shopifySync.js')
  const shopify = await sync.quietly('fulfil', order.id, () => sync.syncShipment(order.id, user), user)
  return { trackingNumber: tracking, orderId: traxOrderId(order), label, shopify, body }
}

// The airway bill from Trax, saved on the order (Trax refuses it once the parcel is collected)
async function keepLabel(orderId, tracking, orderNumber, user) {
  const pdf = await call('GET', '/shipment/air_waybill', { tracking_number: tracking, type: 1 }, { raw: true })
  const f = await saveFile({ name: `Trax ${orderNumber} ${tracking}.pdf`, mime: 'application/pdf', data: pdf.toString('base64') }, user, 'trax-labels')
  await sql`UPDATE orders SET trax_label_file_id = ${f.id} WHERE id = ${orderId} AND tracking_number = ${tracking}`
  return f.id
}

// The saved copy; fetched from Trax (and saved) the first time if it wasn't kept at booking
export async function airwayBill(id, user) {
  const order = await getOrder(id)
  if (!order.trackingNumber) throw new HttpError(400, 'This order has no Trax tracking number')
  // The saved copy, unless the tracking number was changed by hand since
  const [o] = await sql`SELECT o.trax_label_file_id, f.name FROM orders o LEFT JOIN fin_files f ON f.id = o.trax_label_file_id WHERE o.id = ${order.id}`
  let fileId = o.trax_label_file_id && String(o.name || '').includes(order.trackingNumber) ? o.trax_label_file_id : null
  if (!fileId) {
    try { fileId = await keepLabel(order.id, order.trackingNumber, order.orderNumber, user) } catch (err) {
      if (/already received/i.test(err.message)) throw new HttpError(404, `Trax no longer gives out the airway bill for ${order.trackingNumber}: the rider has collected the parcel. The CRM keeps a copy only for parcels it booked or printed before pickup.`)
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
  return { name: `Trax airway bills ${todayPk()}.pdf`, mime: 'application/pdf', data: Buffer.from(await out.save()).toString('base64'), missing }
}

export async function cancel(id, user) {
  const order = await getOrder(id)
  if (!order.trackingNumber) throw new HttpError(400, 'This order has no Trax booking')
  await call('POST', '/shipment/cancel', { tracking_number: order.trackingNumber })
  await sql`UPDATE orders SET tracking_number = NULL, trax_booked_at = NULL, trax_label_file_id = NULL, trax_status = ${`Cancelled (${order.trackingNumber})`}, trax_status_at = now(),
    updated_by = ${user?.id ?? null}, updated_at = now() WHERE id = ${order.id}`
  return { cancelled: order.trackingNumber }
}

// Tracking history (newest first) from a shipper tracking reply (type 0)
export function historyOf(r) {
  return (r?.details?.tracking_history || []).map((h) => ({ status: h.status, reason: h.status_reason || null, at: h.timestamp ? new Date(h.timestamp * 1000).toISOString() : null }))
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''))
}
const statusText = (h) => (h ? h.status + (h.reason ? ` (${h.reason})` : '') : null)
async function saveStatus(orderId, history) {
  if (history[0]) await sql`UPDATE orders SET trax_status = ${statusText(history[0])}, trax_status_at = ${history[0].at} WHERE id = ${orderId}`
}

// Trax tracking: type 0 for Koko (with weights and payouts), 1 for the customer's page (general)
export const trackShipment = (tracking, type = 0) => call('GET', '/shipment/track', { tracking_number: tracking, type })

// Latest Trax status (shipper tracking, type 0), saved on the order
export async function refresh(id) {
  const order = await getOrder(id)
  if (!order.trackingNumber) throw new HttpError(400, 'This order has no Trax tracking number')
  const history = historyOf(await call('GET', '/shipment/track', { tracking_number: order.trackingNumber, type: 0 }))
  await saveStatus(order.id, history)
  return { status: statusText(history[0]), at: history[0]?.at || null, history }
}

// Everything Trax knows about the parcel, for the order page: tracking (doc §6), charges (§7), payment
// status (§8) and payments (§10). Trax answers "No Payments" / "No Payment Status" until it pays out:
// those are empty, not errors. One part failing doesn't hide the others.
const n = (v) => (v == null || v === '' ? null : Number(v))
export async function details(id) {
  const order = await getOrder(id)
  if (!order.trackingNumber) throw new HttpError(400, 'This order has no Trax tracking number')
  const t = order.trackingNumber
  const soft = (p) => p.then((r) => ({ r }), (err) => ({ err: /no payment/i.test(err.message) ? null : err.message }))
  const [track, charges, payStatus, payments] = await Promise.all([
    soft(call('GET', '/shipment/track', { tracking_number: t, type: 0 })),
    soft(call('GET', '/shipment/charges', { tracking_number: t })),
    soft(call('GET', '/shipment/payment_status', { tracking_number: t })),
    soft(call('GET', '/shipment/payments', { tracking_number: t })),
  ])
  const history = track.r ? historyOf(track.r) : []
  await saveStatus(order.id, history)
  // A website order: Shopify fulfilled with tracking, and Delivered once Trax says so
  if (order.shopifyOrderId) {
    const sync = await import('./shopifySync.js')
    await sync.quietly('sync shipment', order.id, () => sync.syncShipment(order.id))
  }
  // Trax works out its charges once the parcel is weighed at pickup; until then it answers zeros
  const d = track.r?.details || {}, c = Number(charges.r?.charges?.total_charges) > 0 ? charges.r.charges : null
  const shipment = track.r ? {
    origin: d.pickup?.origin || null, destination: d.consignee?.destination || null, consignee: d.consignee?.name || null,
    weight: n(d.order_information?.weight), shippingMode: d.order_information?.shipping_mode || null, collect: n(d.order_information?.amount),
    orderId: d.order_id || null,
  } : null
  const ch = c ? { weight: n(c.weight_charges), fuel: n(c.fuel_surcharge), faf: n(c.faf_charges), cashHandling: n(c.cash_handling_charges),
    charges: n(c.total_charges), gst: n(c.gst), total: round2((n(c.total_charges) || 0) + (n(c.gst) || 0)), netPayable: n(c.net_payable) } : null
  const paymentStatus = payStatus.r?.current_payment_status || null
  // Kept on the order: Trax's weight after weighing, its charges and the payout status. A part Trax
  // didn't answer keeps what was saved before.
  const [o] = await sql`UPDATE orders SET
      trax_weight = coalesce(${shipment?.weight ?? null}::numeric, trax_weight),
      trax_charges = coalesce(${ch ? JSON.stringify(ch) : null}::jsonb, trax_charges),
      trax_payment_status = coalesce(${paymentStatus}, trax_payment_status),
      trax_synced_at = now()
    WHERE id = ${order.id} RETURNING trax_booked_weight`
  return {
    trackingNumber: t,
    status: statusText(history[0]),
    history,
    shipment: shipment && { ...shipment, bookedWeight: n(o?.trax_booked_weight) },
    charges: ch,
    expected: expectedPayout(shipment?.collect ?? order.balanceDue, ch),
    paymentStatus,
    payments: (payments.r?.payments || []).map((x) => ({ id: x.id, at: x.datetime, type: x.type, amount: n(x.amount), charges: n(x.charges), gst: n(x.gst), payable: n(x.payable) })),
    errors: [['Tracking', track.err], ['Charges', charges.err], ['Payment status', payStatus.err], ['Payments', payments.err]].filter(([, e]) => e).map(([k, e]) => `${k}: ${e}`),
  }
}

// What Trax should pay for the parcel: the cash it collects less its charges (with GST), the 2% income tax
// it withholds (s6A) and the 2% COD sales tax, as on its invoices. The 100 IBFT fee is per payout, not per
// parcel, so it isn't in here. An estimate until the invoice comes; the settlement import books the actuals.
export const COD_WHT_RATE = 0.02, COD_SST_RATE = 0.02
const round2 = (x) => Math.round(x * 100) / 100
export function expectedPayout(collect, charges) {
  const cash = Number(collect) || 0
  if (cash <= 0 && !charges) return null
  const wht = round2(cash * COD_WHT_RATE), sst = round2(cash * COD_SST_RATE), courier = charges?.total || 0
  return { collect: cash, charges: courier, wht, sst, payout: round2(cash - courier - wht - sst), final: !!charges }
}

// Every open order booked here: refresh its status (a few at a time, oldest first)
export async function refreshAll() {
  // Until Trax has paid the parcel out (its charges can still change after delivery), Excel bookings included
  const rows = await sql`SELECT id FROM orders WHERE tracking_number IS NOT NULL AND status <> 'Cancelled'
    AND coalesce(trax_payment_status, '') !~* 'processed' ORDER BY trax_synced_at NULLS FIRST LIMIT 40`
  let updated = 0, failed = 0
  for (let i = 0; i < rows.length; i += 4) {
    const res = await Promise.allSettled(rows.slice(i, i + 4).map((r) => details(r.id)))
    res.forEach((x) => (x.status === 'fulfilled' ? updated++ : failed++))
  }
  return { checked: rows.length, updated, failed }
}
