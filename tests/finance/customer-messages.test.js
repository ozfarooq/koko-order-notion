// Customer WhatsApp messages (lib/customerMessages.js): the wording, when each can go, WhatsApp numbers.
// Pure tests: no database. Names and numbers are invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.DATABASE_URL ||= 'postgres://unused@localhost/unused'
const { messages, readiness, waNumber, INSTAGRAM } = await import('../../lib/customerMessages.js')

const order = { orderNumber: 'SO-009001', customer: 'Mrs. Test Person', orderType: 'Sale', status: 'New', amount: 16000, advancePaid: 5000, balanceDue: 11000,
  deliveryDate: '2026-12-18', items: [{ product: 'ONDINE', size: 'M', quantity: 1 }, { product: 'MOKA', size: 'Small', quantity: 2 }], trackingNumber: '', shipment: null }
const LINK = 'https://track.kokoatelier.com/abc'

test('confirmation: greeting on its own line, items, payment, delivery date, the order link and the sign-off', () => {
  const t = messages(order, LINK).confirm
  assert.match(t, /^Hi Test,\n\n/)
  assert.match(t, /\*SO-009001\*/)
  assert.match(t, /• ONDINE – Size M\n• MOKA – Size Small × 2/)
  assert.match(t, /Total: PKR 16,000\nAdvance paid: PKR 5,000\nBalance on delivery: PKR 11,000/)
  assert.match(t, /\*Expected delivery:\* 18 December 2026/)
  assert.ok(t.includes(LINK))
  assert.ok(t.endsWith(`www.kokoatelier.com | Instagram ${INSTAGRAM}`))
  assert.match(messages({ ...order, balanceDue: 0, advancePaid: 16000 }, LINK).confirm, /Fully paid\. Nothing to pay on delivery\./)
  assert.doesNotMatch(messages({ ...order, orderType: 'PR' }, LINK).confirm, /Payment/, 'a PR gift has no payment part')
})

test('tracking keeps the owner\'s wording; thank you tags Instagram', () => {
  const t = messages(order, LINK)
  assert.equal(t.tracking, `Great news! Your order is on its way. You can track your shipment here:\n${LINK}`)
  assert.match(t.thanks, /has been delivered/); assert.ok(t.thanks.includes('@kokoatelierpk'))
})

test('each message waits for its moment', () => {
  assert.deepEqual(readiness(order), { confirm: null, tracking: 'Not booked with a courier yet', retry: 'Only if the courier reports a failed delivery', thanks: 'The courier has not delivered it yet' })
  assert.equal(readiness({ ...order, trackingNumber: '1' }).tracking, null)
  assert.equal(readiness({ ...order, trackingNumber: '1', shipment: { stage: 'Delivered', courierName: 'Trax' } }).thanks, null)
  assert.equal(readiness({ ...order, trackingNumber: '1', shipment: { stage: 'Delivery problem', courierName: 'Trax' } }).thanks, 'Trax has not delivered it yet')
  assert.ok(readiness({ ...order, status: 'Cancelled' }).confirm)
})

test('failed delivery: only when Trax reports a missed attempt, with the order link', () => {
  const t = messages(order, LINK).retry
  assert.match(t, /^Hi Test,\n\n/); assert.match(t, /could not complete the delivery/); assert.ok(t.includes(LINK))
  assert.ok(readiness({ ...order, trackingNumber: '1', shipment: { stage: 'In transit' } }).retry)
  assert.equal(readiness({ ...order, trackingNumber: '1', shipment: { stage: 'Delivery problem' } }).retry, null)
  assert.ok(readiness({ ...order, trackingNumber: '1', shipment: { stage: 'Delivered', courierName: 'Trax' } }).retry, 'a delivered parcel needs no retry')
  assert.match(messages({ ...order, shipment: { courierName: 'TCS' } }, LINK).retry, /Our courier \(TCS\)/, 'the courier is named from the parcel')
})

test('WhatsApp numbers in international form', () => {
  assert.equal(waNumber('0300-1234567'), '923001234567')
  assert.equal(waNumber('+92 300 1234567'), '923001234567')
  assert.equal(waNumber('0092 300 1234567'), '923001234567')
  assert.equal(waNumber('12345'), '')
})
