// Trax booking through the Sonic API: the Trax connector (lib/couriers/trax.js) behind the shipping layer (lib/shipments.js, migration 031). Trax is never called: fetch is
// replaced by a fake Sonic that records what was sent. Runs ONLY on koko_finance_dev. Run: npm run test:finance
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

const devUrl = process.env.FINANCE_DEV_DATABASE_URL
if (!devUrl || new URL(devUrl).pathname !== '/koko_finance_dev') throw new Error('FINANCE_DEV_DATABASE_URL must point at koko_finance_dev')
process.env.DATABASE_URL = devUrl
process.env.TRAX_API_KEY = 'test-key'
process.env.TRAX_BASE_URL = 'https://trax.test/api'

const { neon } = await import('@neondatabase/serverless')
const { PDFDocument } = await import('pdf-lib')
const ship = await import('../../lib/shipments.js')
const tc = await import('../../lib/couriers/trax.js')
const shared = await import('../../lib/couriers/shared.js')
const db = await import('../../lib/db.js')
const sql = neon(devUrl)

const RUN = Date.now().toString(36)
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
let owner, product, cod, prepaid, abroad
const fails = async (p, re) => { try { await p } catch (err) { if (re) assert.match(err.message, re); return err } assert.fail('expected an error') }

// ── Fake Sonic ──
const sent = []
let collected = new Set(), nextTracking = 22300000000000 + Math.floor(Math.random() * 1e9)
const pdfFor = async (t) => { const d = await PDFDocument.create(); d.addPage([300, 200]); d.setTitle(`AWB ${t}`); return Buffer.from(await d.save()) }
const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })
let refusePrepaid = false
const realFetch = globalThis.fetch
// The next calls to these paths fail as a dropped connection (like a reset from Trax's server)
const drops = new Map()
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.host !== 'trax.test') return realFetch(url, init)
  if (drops.get(u.pathname) > 0) { drops.set(u.pathname, drops.get(u.pathname) - 1); throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }) }
  const body = init.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams)
  sent.push({ path: u.pathname, body, auth: init.headers?.Authorization })
  switch (u.pathname) {
    case '/api/cities': return json({ status: 0, cities: [{ id: 223, name: 'Lahore', delivery: { Regular: ['Rush', 'Saver Plus', 'Swift'] } }, { id: 202, name: 'Karachi', delivery: { Regular: ['Rush', 'Saver Plus'] } }, { id: 101, name: 'Abbottabad', delivery: { Regular: ['Saver Plus'] } }] })
    case '/api/pickup_addresses': return json({ status: 0, pickup_addresses: [{ id: 468603, person_of_contact: 'Studio', phone_number: '03000000000', email_address: 'studio@example.test', address: 'Test plaza', status: 1, city: { id: 223, name: 'Lahore' } }] })
    case '/api/charges_calculate': return json({ status: 0, information: { charges: { total_charges: 300, gst: 48, net_payable: 1000 }, chargeable_weight: 1 } })
    case '/api/shipment/book': {
      if (!body.consignee_phone_number_1) return json({ status: 1, message: 'Error(s) in Input', errors: { consignee_phone_number_1: ['Phone is required'] } })
      if (body.amount === 0 && !(body.parcel_value > 0)) return json({ status: 1, message: 'Parcel value is required when collection amount is zero, and should be greater then 0' })
      // Like the live Reimbursement account: Prepaid refused with no field named
      if (refusePrepaid && body.payment_mode_id === 4) return json({ status: 1, message: 'Error(s) in Input' })
      return json({ status: 0, message: 'Shipment has been Booked!', 'tracking number': String(++nextTracking) })
    }
    case '/api/shipment/air_waybill':
      if (collected.has(body.tracking_number)) return json({ status: 1, message: 'Already Received' })
      return new Response(await pdfFor(body.tracking_number), { status: 200, headers: { 'content-type': 'application/pdf' } })
    case '/api/shipment/charges': return json({ status: 0, charges: { faf_charges: '100.62', weight_charges: '300.00', cash_handling_charges: '0.00', fuel_surcharge: '75.00', net_payable: '-551.72', total_charges: '475.62', gst: '76.10' } })
    case '/api/shipment/payment_status': return json({ status: 1, message: 'No Payment Status' })
    case '/api/shipment/payments': return json({ status: 0, payments: [{ id: 5457, datetime: '2026-11-30 13:04:58', type: 0, amount: 15000, charges: '0.00', gst: '0.00', payable: '14448.28' }] })
    case '/api/shipment/cancel': return json({ status: 0, message: `Shipment #${body.tracking_number} is Cancelled` })
    case '/api/shipment/track': return json({ status: 0, details: { order_information: { weight: 1.8, amount: 15000, shipping_mode: 'Rush' }, tracking_history: [
      { status: 'Shipment - Booked', timestamp: 1795000000 }, { status: 'Shipment - Out for Delivery', timestamp: 1795100000, status_reason: null }] } })
  }
  return json({ status: 1, message: 'Unknown path' })
}
after(() => { globalThis.fetch = realFetch })

before(async () => {
  await sql`INSERT INTO users (username, name, role, password_hash) SELECT 'fin_test_owner', 'fin_test_owner', 'owner', 'x' WHERE NOT EXISTS (SELECT 1 FROM users WHERE lower(username) = 'fin_test_owner')`
  ;[owner] = await sql`SELECT id, username, name, role FROM users WHERE username = 'fin_test_owner'`
  ;[product] = await sql`INSERT INTO products (name, price_pkr) VALUES (${`TEST TraxBook ${RUN}`}, 15000) RETURNING id`
  const order = (name, extra, amount, advance) => db.createOrder({ customer: `TEST TraxBook ${RUN} ${name}`, channel: 'Studio', orderDate: TODAY,
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: amount }], amount, advancePaid: advance, ...extra }, owner)
  cod = await order('cod', { phone: '+92 300 1234567', address: 'House 1\nStreet 2', city: 'karachi' }, 20000, 5000)
  prepaid = await order('prepaid', { phone: '03001112223', address: 'House 9', city: 'Lahore', email: 'buyer@example.test' }, 9000, 9000)
  abroad = await order('abroad', { phone: '03001112224', address: '1 High St', city: 'London', country: 'United Kingdom' }, 9000, 0)
})

test('helpers: phone, city, problems', () => {
  assert.equal(shared.normalPhone('+92 300-1234567'), '03001234567')
  assert.equal(shared.normalPhone('3001234567'), '03001234567')
  assert.equal(shared.normalPhone('042-35761234'), '')
  const list = [{ id: 223, name: 'Lahore' }, { id: 174, name: 'Islamabad' }]
  assert.equal(shared.matchCity(' lahore ', list).id, 223)
  assert.equal(shared.matchCity('ISB', list).id, 174)
  assert.equal(shared.matchCity('Lahor', list), null)
  const p = [...ship.problems({ address: '', phone: '12', city: 'Nowhere', country: 'Pakistan' }), ...tc.problems({ city: 'Nowhere', country: 'Pakistan' }, {})]
  assert.equal(p.length, 3)
  assert.match(p.join(' '), /No delivery address.*not a Pakistani mobile.*choose the Trax city/)
})

test('airway bill address and description read the way couriers expect', () => {
  const f = shared.formatAddress
  // Made-up addresses in the shapes customers type
  assert.equal(f('House 99 street 88 f7/2 islamabad, House', 'Islamabad'), 'House # 99, Street # 88, F-7/2, Islamabad')
  assert.equal(f('House # 7Z, Sample Villa, Test Road, Cantt Sialkot', 'Sialkot'), 'House # 7Z, Sample Villa, Test Road, Cantt, Sialkot')
  assert.equal(f('h no 900 st 98 dha phase 9 lahore', 'Lahore'), 'House # 900, Street # 98, DHA Phase 9, Lahore')
  assert.equal(f('77-qx example arcade, sample market, gulberg 9 lahore.', 'Lahore'), '77-QX Example Arcade, Sample Market, Gulberg 9, Lahore')
  assert.equal(f('house#901 street#97 g-13/4', 'Islamabad'), 'House # 901, Street # 97, G-13/4, Islamabad')
  assert.equal(f('BAHRIA TOWN PHASE 9, RAWALPINDI', 'Rawalpindi'), 'Bahria Town Phase 9, Rawalpindi')
  assert.equal(f('Test Person House no.999, Street 99, E-9/9 Islamabad Pakistan +92 300 0000000', 'Islamabad'), 'Test Person, House # 999, Street # 99, E-9/9, Islamabad')
  assert.equal(f('99/9 Main Khayaban e Example\nBetween 31st and 32nd LANE\nPhase 9 DHA KARACHI\nContact 0300 0000001', 'Karachi'), '99/9 Main Khayaban-e-Example, Between 31st and 32nd Lane, Phase 9 DHA, Karachi')
  assert.equal(f('Sample Name\nFlat no: Z9/Q, Askari 99, Test Town\nRawalpindi\nPakistan', 'Rawalpindi'), 'Sample Name, Flat # Z9/Q, Askari 99, Test Town, Rawalpindi')
  assert.equal(f('999 Z, Example Housing Society Phase 9, Near Wapda Town, Lahore Punjab 99999', 'Lahore'), '999 Z, Example Housing Society Phase 9, Near WAPDA Town, Lahore')
  assert.equal(shared.description({ orderNumber: 'SO-999999', shopifyOrderNumber: '#9999', items: [{ product: 'TEST GOWN', size: 'M', quantity: 1 }, { product: 'TEST SET', size: 'Custom', quantity: 2 }] }),
    'SO-999999 | Shopify #9999 | TEST GOWN Size Medium Qty 1, TEST SET Size Custom Qty 2')
})

test('booking body: COD for the balance due, the spreadsheet defaults, the studio email when the customer has none', async () => {
  const preview = await ship.preview(cod.id)
  assert.deepEqual(preview.problems, [])
  assert.equal(preview.draft.cityId, 202)
  assert.equal(preview.draft.amount, 15000)
  assert.equal(preview.quote.total, 348)
  const r = await ship.book(cod.id, { weight: 1.5 }, owner)
  const b = sent.findLast((x) => x.path === '/api/shipment/book').body
  assert.equal(sent.findLast((x) => x.path === '/api/shipment/book').auth, 'test-key')
  assert.equal(b.order_id, cod.orderNumber)
  assert.equal(b.consignee_city_id, 202)
  assert.equal(b.consignee_phone_number_1, '03001234567')
  assert.equal(b.consignee_address, 'House # 1, Street # 2, Karachi')
  assert.equal(b.special_instructions, 'Call before delivery')
  assert.equal(b.item_price, 20000); assert.equal(b.pieces_quantity, 1)
  assert.equal(b.consignee_email_address, 'studio@example.test')
  assert.equal(b.amount, 15000); assert.equal(b.payment_mode_id, 1); assert.equal(b.charges_mode_id, 4)
  assert.equal(b.pickup_address_id, 468603); assert.equal(b.item_product_type_id, 1); assert.equal(b.information_display, 1)
  assert.equal(b.shipping_mode_id, 1)
  assert.equal(b.estimated_weight, 1.5); assert.equal(b.pickup_date, TODAY)
  assert.equal(b.item_description, `${cod.orderNumber} | TEST TraxBook ${RUN} Size Medium Qty 1`)
  assert.ok(r.label, 'the airway bill is saved at booking')
  const o = await db.getOrder(cod.id)
  assert.equal(o.trackingNumber, r.trackingNumber)
  assert.ok(o.shipment.bookedAt && o.shipment.label)
  assert.equal(o.shipment.courier, 'trax'); assert.equal(o.shipment.courierName, 'Trax')
  assert.equal(o.shipment.status, 'Shipment - Booked'); assert.equal(o.shipment.stage, 'Awaiting pickup')
})

test('nothing left to pay books as Prepaid with amount 0; the customer email is used', async () => {
  await ship.book(prepaid.id, {}, owner)
  const b = sent.findLast((x) => x.path === '/api/shipment/book').body
  assert.equal(b.amount, 0); assert.equal(b.payment_mode_id, 4); assert.equal(b.parcel_value, 9000)
  assert.equal(b.consignee_email_address, 'buyer@example.test')
})

test('Trax refusing Prepaid (bare "Error(s) in Input") books again as COD for nothing to collect', async () => {
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} pp2`, channel: 'Studio', orderDate: TODAY, phone: '03001112229', address: 'Mall Road', city: 'Lahore',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 9000 }], amount: 9000, advancePaid: 9000 }, owner)
  refusePrepaid = true
  try {
    const before = sent.length
    const r = await ship.book(o.id, {}, owner)
    const tries = sent.slice(before).filter((x) => x.path === '/api/shipment/book').map((x) => x.body)
    assert.deepEqual(tries.map((t) => [t.payment_mode_id, t.amount]), [[4, 0], [1, 0]])
    assert.ok(r.trackingNumber)
  } finally { refusePrepaid = false }
})

test('refuses: already booked, abroad, a city Trax does not reach by Rush', async () => {
  await fails(ship.book(cod.id, {}, owner), /Already has Trax tracking number/)
  await fails(ship.book(abroad.id, {}, owner), /Ships abroad/)
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} abt`, channel: 'Studio', orderDate: TODAY, phone: '03001112225', address: 'Mall Road', city: 'Abbottabad',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 0 }, owner)
  await fails(ship.book(o.id, { shippingModeId: 2 }, owner), /doesn't deliver Rush to Abbottabad/)
})

test('the airway bill is served from the saved copy after the rider collects the parcel', async () => {
  const o = await db.getOrder(cod.id)
  collected.add(o.trackingNumber)
  const before = sent.filter((x) => x.path === '/api/shipment/air_waybill').length
  const f = await ship.airwayBill(cod.id, owner)
  assert.equal(f.mime, 'application/pdf')
  assert.equal(Buffer.from(f.data, 'base64').subarray(0, 4).toString(), '%PDF')
  assert.equal(sent.filter((x) => x.path === '/api/shipment/air_waybill').length, before, 'no call to Trax')
})

test('a tracking number typed in by hand: fetched once while Trax still has it, then kept; refused clearly after pickup', async () => {
  const manual = String(++nextTracking)
  await ship.setTracking(abroad.id, manual, owner); await db.updateOrder(abroad.id, { trackingNumber: manual }, owner)
  const f = await ship.airwayBill(abroad.id, owner)
  assert.match(f.name, new RegExp(manual))
  const old = String(++nextTracking)
  collected.add(old)
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} old`, channel: 'Studio', orderDate: TODAY, items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 5000 }, owner)
  await ship.setTracking(o.id, old, owner); await db.updateOrder(o.id, { trackingNumber: old }, owner)
  await fails(ship.airwayBill(o.id, owner), /rider has collected the parcel/)
})

test('several airway bills print as one PDF; orders without one are listed', async () => {
  const none = await db.createOrder({ customer: `TEST TraxBook ${RUN} none`, channel: 'Studio', orderDate: TODAY, items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 5000 }, owner)
  const f = await ship.airwayBills([cod.id, prepaid.id, none.id], owner)
  const merged = await PDFDocument.load(Buffer.from(f.data, 'base64'))
  assert.equal(merged.getPageCount(), 2)
  assert.equal(f.missing.length, 1)
  assert.equal(f.missing[0].orderNumber, none.orderNumber)
})

test('status refresh keeps the latest Trax status; cancel clears the booking and a rebooking gets a new order id', async () => {
  const r = await ship.refresh(prepaid.id)
  assert.equal(r.status, 'Shipment - Out for Delivery')
  assert.equal((await db.getOrder(prepaid.id)).shipment.status, 'Shipment - Out for Delivery')
  assert.equal((await db.getOrder(prepaid.id)).shipment.stage, 'In transit')
  const was = (await db.getOrder(prepaid.id)).trackingNumber
  await ship.cancel(prepaid.id, owner)
  const o = await db.getOrder(prepaid.id)
  assert.equal(o.trackingNumber, '')
  assert.equal(o.shipment, null, 'no live parcel after cancelling')
  const [gone] = await sql`SELECT status, stage, cancelled_at FROM shipments WHERE tracking_number = ${was}`
  assert.ok(gone.cancelled_at); assert.equal(gone.stage, 'Cancelled'); assert.match(gone.status, new RegExp(`Cancelled \\(${was}\\)`))
  await ship.book(prepaid.id, {}, owner)
  assert.equal(sent.findLast((x) => x.path === '/api/shipment/book').body.order_id, `${prepaid.orderNumber}-2`)
})

test('details: tracking history, charges, payments; "No Payment Status" is empty, not an error', async () => {
  const d = await ship.details(cod.id)
  assert.equal(d.status, 'Shipment - Out for Delivery')
  assert.equal(d.history.length, 2)
  assert.equal(d.charges.total, 551.72)
  assert.equal(d.charges.faf, 100.62)
  assert.equal(d.paymentStatus, null)
  assert.deepEqual(d.errors, [])
  assert.equal(d.payments[0].payable, 14448.28)
  assert.equal((await db.getOrder(cod.id)).shipment.status, 'Shipment - Out for Delivery')
})

test('Trax re-weighs the parcel: booked vs weighed weight, charges and the expected payout are kept on the order', async () => {
  const d = await ship.details(cod.id)
  assert.equal(d.shipment.bookedWeight, 1.5)
  assert.equal(d.shipment.weight, 1.8)
  // 15,000 less charges 551.72, WHT 2% 300 and COD sales tax 2% 300
  assert.deepEqual(d.expected, { collect: 15000, charges: 551.72, wht: 300, sst: 300, payout: 13848.28, final: true })
  const o = await db.getOrder(cod.id)
  assert.equal(o.shipment.bookedWeight, 1.5)
  assert.equal(o.shipment.courierWeight, 1.8)
  assert.equal(o.shipment.charges.total, 551.72)
  assert.equal(o.shipment.charges.gst, 76.1)
  assert.ok(o.shipment.syncedAt)
  // Before Trax weighs it there are no charges yet: only the taxes are known
  assert.deepEqual(tc.expectedPayout(7500, null), { collect: 7500, charges: 0, wht: 150, sst: 150, payout: 7200, final: false })
  // Update from Trax covers every parcel not yet paid out, Excel bookings too
  const r = await ship.refreshAll()
  assert.ok(r.checked >= 1)
})

test('customer tracking link: signed, and the page shows only what the customer should see', async () => {
  const share = await import('../../lib/orderShare.js')
  const token = share.tokenFor(cod.id)
  assert.equal(share.orderIdFrom(token), cod.id)
  assert.throws(() => share.orderIdFrom(token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA')), /not valid/)
  // Encrypted: 30 characters that don't contain the order id; every character matters
  assert.equal(token.length, 30)
  assert.ok(!token.toLowerCase().includes(cod.id.replace(/-/g, '').slice(0, 8)))
  for (const i of [0, 10, 21, 29]) {
    const c = token[i] === 'A' ? 'B' : 'A'
    assert.throws(() => share.orderIdFrom(token.slice(0, i) + c + token.slice(i + 1)), /not valid/, `changed character ${i}`)
  }
  assert.notEqual(share.tokenFor(prepaid.id), token)
  // A link sent before encryption (order id in hex + signature) still opens
  const { createHmac, createHash } = await import('node:crypto')
  const secretKey = process.env.SHARE_LINK_SECRET || createHash('sha256').update(`koko-share:${process.env.DATABASE_URL || ''}`).digest('hex')
  const hex = cod.id.replace(/-/g, '')
  assert.equal(share.orderIdFrom(hex + createHmac('sha256', secretKey).update(`order-share:${hex}`).digest('base64url').slice(0, 22)), cod.id)
  assert.throws(() => share.orderIdFrom(prepaid.id.replace(/-/g, '') + createHmac('sha256', secretKey).update(`order-share:${hex}`).digest('base64url').slice(0, 22)), /not valid/)
  // The link goes on the tracking site when it's set up
  process.env.PUBLIC_TRACK_URL = 'https://track.example.test/'
  assert.equal(share.shareUrl(cod.id, 'https://crm.example.test'), `https://track.example.test/${token}`)
  delete process.env.PUBLIC_TRACK_URL
  assert.equal(share.shareUrl(cod.id, 'https://crm.example.test'), `https://crm.example.test/t/${token}`)
  await sql`UPDATE customer_payments SET reference = 'TEST-REF-1' WHERE order_id = ${cod.id}`
  const p = await share.publicOrder(token)
  assert.equal(p.orderNumber, cod.orderNumber)
  assert.equal(p.customer.phone, '+92 ••• ••4567')
  assert.equal(p.customer.address, '•••, Karachi', 'house and street stay private')
  assert.equal(share.maskAddress('House 99 street 88 f7/2 islamabad, House', 'Islamabad'), '•••, F-7/2, Islamabad')
  assert.equal(share.maskAddress('Flat 9Z, Block 99, Sample Town, Karachi', 'Karachi'), '•••, Sample Town, Karachi')
  assert.deepEqual(p.money, { total: 20000, paidUpfront: 5000, onDelivery: 15000, upfront: [{ date: p.money.upfront[0].date, amount: 5000, method: 'Bank transfer', reference: 'TEST-REF-1' }] })
  assert.equal(p.courier.name, 'Trax')
  assert.equal(p.courier.trackingNumber, (await db.getOrder(cod.id)).trackingNumber)
  assert.equal(p.courier.status, 'Shipment - Out for Delivery')
  assert.equal(sent.findLast((x) => x.path === '/api/shipment/track').body.type, '1', 'general tracking, without weights or payouts')
  const text = JSON.stringify(p)
  for (const secret of ['email', 'charges', 'weight', 'notes', 'createdBy', '03001234567', 'paymentNotes']) assert.ok(!text.includes(secret), `must not show ${secret}`)
})

test('Trax error messages come through in plain words', async () => {
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} err`, channel: 'Studio', orderDate: TODAY, phone: '03001112226', address: 'X', city: 'Lahore',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 0 }, owner)
  assert.equal(tc.errorText({ status: 1, message: 'Error(s) in Input', errors: { a: ['Tracking Number must be between 10 and 20 Digits.'] } }), 'Tracking Number must be between 10 and 20 Digits.')
  const saved = shared.normalPhone
  assert.ok(saved)
  await sql`UPDATE customers SET phone = NULL WHERE id = (SELECT customer_id FROM orders WHERE id = ${o.id})`
  await fails(ship.book(o.id, {}, owner), /No phone number/)
})

test('a dropped connection: lookups are tried again; a booking is not, and the reason is shown', async () => {
  drops.set('/api/shipment/track', 2)
  const r = await tc.track('22300000009999')
  assert.ok(Array.isArray(r.history), 'answered on the third try')
  drops.set('/api/shipment/book', 1)
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} drop`, channel: 'Studio', orderDate: TODAY, phone: '03001112230', address: 'Mall Road', city: 'Lahore',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 0 }, owner)
  const before = sent.filter((x) => x.path === '/api/shipment/book').length
  await fails(ship.book(o.id, {}, owner), /Trax didn't answer \(fetch failed: ECONNRESET\)/)
  assert.equal(sent.filter((x) => x.path === '/api/shipment/book').length, before, 'never sent twice')
  assert.equal((await db.getOrder(o.id)).shipment, null)
  drops.clear()
})
