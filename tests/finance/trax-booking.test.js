// Trax booking through the Sonic API (migration 028, lib/traxBooking.js). Trax is never called: fetch is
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
const trax = await import('../../lib/traxBooking.js')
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
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url)
  if (u.host !== 'trax.test') return realFetch(url, init)
  const body = init.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams)
  sent.push({ path: u.pathname, body, auth: init.headers?.Authorization })
  switch (u.pathname) {
    case '/api/cities': return json({ status: 0, cities: [{ id: 223, name: 'Lahore', delivery: { Regular: ['Rush', 'Saver Plus', 'Swift'] } }, { id: 202, name: 'Karachi', delivery: { Regular: ['Rush', 'Saver Plus'] } }, { id: 101, name: 'Abbottabad', delivery: { Regular: ['Rush'] } }] })
    case '/api/pickup_addresses': return json({ status: 0, pickup_addresses: [{ id: 468603, person_of_contact: 'Studio', phone_number: '03000000000', email_address: 'studio@example.test', address: 'Test plaza', status: 1, city: { id: 223, name: 'Lahore' } }] })
    case '/api/charges_calculate': return json({ status: 0, information: { charges: { total_charges: 300, gst: 48, net_payable: 1000 }, chargeable_weight: 1 } })
    case '/api/shipment/book': {
      if (!body.consignee_phone_number_1) return json({ status: 1, message: 'Error(s) in Input', errors: { consignee_phone_number_1: ['Phone is required'] } })
      return json({ status: 0, message: 'Shipment has been Booked!', 'tracking number': String(++nextTracking) })
    }
    case '/api/shipment/air_waybill':
      if (collected.has(body.tracking_number)) return json({ status: 1, message: 'Already Received' })
      return new Response(await pdfFor(body.tracking_number), { status: 200, headers: { 'content-type': 'application/pdf' } })
    case '/api/shipment/charges': return json({ status: 0, charges: { faf_charges: '100.62', weight_charges: '300.00', cash_handling_charges: '0.00', fuel_surcharge: '75.00', net_payable: '-551.72', total_charges: '475.62', gst: '76.10' } })
    case '/api/shipment/payment_status': return json({ status: 1, message: 'No Payment Status' })
    case '/api/shipment/payments': return json({ status: 0, payments: [{ id: 5457, datetime: '2026-11-30 13:04:58', type: 0, amount: 15000, charges: '0.00', gst: '0.00', payable: '14448.28' }] })
    case '/api/shipment/cancel': return json({ status: 0, message: `Shipment #${body.tracking_number} is Cancelled` })
    case '/api/shipment/track': return json({ status: 0, details: { tracking_history: [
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
  assert.equal(trax.normalPhone('+92 300-1234567'), '03001234567')
  assert.equal(trax.normalPhone('3001234567'), '03001234567')
  assert.equal(trax.normalPhone('042-35761234'), '')
  const list = [{ id: 223, name: 'Lahore' }, { id: 174, name: 'Islamabad' }]
  assert.equal(trax.matchCity(' lahore ', list).id, 223)
  assert.equal(trax.matchCity('ISB', list).id, 174)
  assert.equal(trax.matchCity('Lahor', list), null)
  const p = trax.problems({ address: '', phone: '12', city: 'Nowhere', country: 'Pakistan' }, {})
  assert.equal(p.length, 3)
  assert.match(p.join(' '), /No delivery address.*not a Pakistani mobile.*choose the Trax city/)
})

test('booking body: COD for the balance due, the spreadsheet defaults, the studio email when the customer has none', async () => {
  const preview = await trax.preview(cod.id)
  assert.deepEqual(preview.problems, [])
  assert.equal(preview.draft.cityId, 202)
  assert.equal(preview.draft.amount, 15000)
  assert.equal(preview.quote.total, 348)
  assert.deepEqual(preview.modes.map((m) => m.name), ['Rush', 'Saver Plus'])
  const r = await trax.book(cod.id, { weight: 1.5 }, owner)
  const b = sent.findLast((x) => x.path === '/api/shipment/book').body
  assert.equal(sent.findLast((x) => x.path === '/api/shipment/book').auth, 'test-key')
  assert.equal(b.order_id, cod.orderNumber)
  assert.equal(b.consignee_city_id, 202)
  assert.equal(b.consignee_phone_number_1, '03001234567')
  assert.equal(b.consignee_address, 'House 1, Street 2')
  assert.equal(b.consignee_email_address, 'studio@example.test')
  assert.equal(b.amount, 15000); assert.equal(b.payment_mode_id, 1); assert.equal(b.charges_mode_id, 4)
  assert.equal(b.pickup_address_id, 468603); assert.equal(b.item_product_type_id, 1); assert.equal(b.information_display, 1)
  assert.equal(b.estimated_weight, 1.5); assert.equal(b.pickup_date, TODAY)
  assert.match(b.item_description, new RegExp(`^${cod.orderNumber} - TEST TraxBook`))
  assert.ok(r.label, 'the airway bill is saved at booking')
  const o = await db.getOrder(cod.id)
  assert.equal(o.trackingNumber, r.trackingNumber)
  assert.ok(o.traxBookedAt && o.traxLabel)
  assert.equal(o.traxStatus, 'Shipment - Booked')
})

test('nothing left to pay books as Prepaid with amount 0; the customer email is used', async () => {
  await trax.book(prepaid.id, {}, owner)
  const b = sent.findLast((x) => x.path === '/api/shipment/book').body
  assert.equal(b.amount, 0); assert.equal(b.payment_mode_id, 4)
  assert.equal(b.consignee_email_address, 'buyer@example.test')
})

test('refuses: already booked, abroad, a service Trax does not run to the city', async () => {
  await fails(trax.book(cod.id, {}, owner), /Already has Trax tracking number/)
  await fails(trax.book(abroad.id, {}, owner), /Ships abroad/)
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} abt`, channel: 'Studio', orderDate: TODAY, phone: '03001112225', address: 'Mall Road', city: 'Abbottabad',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 0 }, owner)
  await fails(trax.book(o.id, { shippingModeId: 2 }, owner), /doesn't deliver Saver Plus to Abbottabad/)
})

test('the airway bill is served from the saved copy after the rider collects the parcel', async () => {
  const o = await db.getOrder(cod.id)
  collected.add(o.trackingNumber)
  const before = sent.filter((x) => x.path === '/api/shipment/air_waybill').length
  const f = await trax.airwayBill(cod.id, owner)
  assert.equal(f.mime, 'application/pdf')
  assert.equal(Buffer.from(f.data, 'base64').subarray(0, 4).toString(), '%PDF')
  assert.equal(sent.filter((x) => x.path === '/api/shipment/air_waybill').length, before, 'no call to Trax')
})

test('a tracking number typed in by hand: fetched once while Trax still has it, then kept; refused clearly after pickup', async () => {
  const manual = String(++nextTracking)
  await db.updateOrder(abroad.id, { trackingNumber: manual }, owner)
  const f = await trax.airwayBill(abroad.id, owner)
  assert.match(f.name, new RegExp(manual))
  const old = String(++nextTracking)
  collected.add(old)
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} old`, channel: 'Studio', orderDate: TODAY, items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 5000 }, owner)
  await db.updateOrder(o.id, { trackingNumber: old }, owner)
  await fails(trax.airwayBill(o.id, owner), /rider has collected the parcel/)
})

test('several airway bills print as one PDF; orders without one are listed', async () => {
  const none = await db.createOrder({ customer: `TEST TraxBook ${RUN} none`, channel: 'Studio', orderDate: TODAY, items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 5000 }, owner)
  const f = await trax.airwayBills([cod.id, prepaid.id, none.id], owner)
  const merged = await PDFDocument.load(Buffer.from(f.data, 'base64'))
  assert.equal(merged.getPageCount(), 2)
  assert.equal(f.missing.length, 1)
  assert.equal(f.missing[0].orderNumber, none.orderNumber)
})

test('status refresh keeps the latest Trax status; cancel clears the booking and a rebooking gets a new order id', async () => {
  const r = await trax.refresh(prepaid.id)
  assert.equal(r.status, 'Shipment - Out for Delivery')
  assert.equal((await db.getOrder(prepaid.id)).traxStatus, 'Shipment - Out for Delivery')
  const was = (await db.getOrder(prepaid.id)).trackingNumber
  await trax.cancel(prepaid.id, owner)
  const o = await db.getOrder(prepaid.id)
  assert.equal(o.trackingNumber, '')
  assert.equal(o.traxBookedAt, null)
  assert.equal(o.traxLabel, false)
  assert.match(o.traxStatus, new RegExp(`Cancelled \\(${was}\\)`))
  await trax.book(prepaid.id, {}, owner)
  assert.equal(sent.findLast((x) => x.path === '/api/shipment/book').body.order_id, `${prepaid.orderNumber}-2`)
})

test('details: tracking history, charges, payments; "No Payment Status" is empty, not an error', async () => {
  const d = await trax.details(cod.id)
  assert.equal(d.status, 'Shipment - Out for Delivery')
  assert.equal(d.history.length, 2)
  assert.equal(d.charges.total, 551.72)
  assert.equal(d.charges.faf, 100.62)
  assert.equal(d.paymentStatus, null)
  assert.deepEqual(d.errors, [])
  assert.equal(d.payments[0].payable, 14448.28)
  assert.equal((await db.getOrder(cod.id)).traxStatus, 'Shipment - Out for Delivery')
})

test('Trax error messages come through in plain words', async () => {
  const o = await db.createOrder({ customer: `TEST TraxBook ${RUN} err`, channel: 'Studio', orderDate: TODAY, phone: '03001112226', address: 'X', city: 'Lahore',
    items: [{ productId: product.id, size: 'M', quantity: 1, unitPrice: 5000 }], amount: 5000, advancePaid: 0 }, owner)
  assert.equal(trax.errorText({ status: 1, message: 'Error(s) in Input', errors: { a: ['Tracking Number must be between 10 and 20 Digits.'] } }), 'Tracking Number must be between 10 and 20 Digits.')
  const saved = trax.normalPhone
  assert.ok(saved)
  await sql`UPDATE customers SET phone = NULL WHERE id = (SELECT customer_id FROM orders WHERE id = ${o.id})`
  await fails(trax.book(o.id, {}, owner), /No phone number/)
})
