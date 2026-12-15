// Trax payouts (the Trax connector, lib/couriers/trax.js): a Sonic payout read the way Trax's own invoice and the Sonic portal show
// it. Pure tests: no database, no Trax. Figures are shaped like real payouts; tracking numbers are invented.
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.DATABASE_URL ||= 'postgres://unused@localhost/unused'
const { payoutFrom, fromExportRow, stageOf, IBFT } = await import('../../lib/couriers/trax.js')

const row = (type, amount, charges, gst, extra = {}) => ({ payment_type: type, amount, total_charges: charges, gst, actual_weight: '0.86', weight_charges: 0, ...extra })

test('a payout: collection from Delivered rows, WHT and COD SST split evenly, PKR 100 transfer fee, whole-rupee payable', () => {
  // Like the invoice for 33,000 collected: charges 1,687.19 + GST 269.95, WHT 660, SST 660, payable 29,623
  const p = payoutFrom(9000001, {
    billing_method: 'Cash on Delivery Account', invoice_date: '2026-06-17 05:02:45',
    total_charges: '1687.19', total_gst: '269.95', total_invoice_amount: '29722.86',
    shipments: [
      { '900000000001': row('Arrival', 25000, '845.32', '135.25') },
      { '900000000002': row('Arrival', 0, '281.77', '45.08') },
      { '900000000003': row('Arrival', 8000, '260.10', '41.62') },
      { '900000000001': row('Delivered', 25000, '200.00', '32.00') },
      { '900000000003': row('Delivered', 8000, '100.00', '16.00') },
    ],
  })
  assert.equal(p.collection, 33000, 'Arrival rows repeat the COD amount: only Delivered rows count')
  assert.equal(p.wht, 660); assert.equal(p.sst, 660)
  assert.equal(p.ibft, IBFT); assert.equal(p.payable, 29623)
  assert.equal(p.paidAt, '2026-06-17T05:02:45+05:00', 'Sonic times are Pakistan time')
  assert.equal(p.shipments.length, 5)
})

test('an empty payout still costs the transfer fee: paid -100, as on the Sonic list', () => {
  const p = payoutFrom(9000002, { total_charges: '0.00', total_gst: '0.00', total_invoice_amount: 0, shipments: [{ '900000000009': row('Delivered', 0, 0, 0) }] })
  assert.equal(p.collection, 0); assert.equal(p.wht, 0); assert.equal(p.payable, -100)
})

test('before Trax withheld taxes (early 2025) nothing is split off', () => {
  const p = payoutFrom(9000003, { total_charges: '575.00', total_gst: '92.00', total_invoice_amount: '16733.00', shipments: [{ '900000000010': row('Delivered', 17400, '575.00', '92.00') }] })
  assert.equal(p.wht, 0); assert.equal(p.sst, 0); assert.equal(p.payable, 16633)
})

test('the Sonic Excel row: bank, status and printed figures, commas and all', () => {
  const x = fromExportRow({ bank: ' Bank Alfalah Limited ', status: 'Paid', payable: '29,623', wht: '660.00', sst: '660.00', collection: '33,000.00', charges: '1,687.19', gst: '269.95', paidAt: '2026-06-17 05:02:45' })
  assert.deepEqual(x, { bank: 'Bank Alfalah Limited', status: 'Paid', collection: 33000, charges: 1687.19, gst: 269.95, payable: 29623, wht: 660, sst: 660, paidAt: '2026-06-17T05:02:45+05:00' })
  assert.equal(fromExportRow({ payable: '-100' }).payable, -100)
})

test('Trax statuses fall into the studio\'s stages', () => {
  assert.equal(stageOf('Shipment - Booked'), 'Awaiting pickup')
  assert.equal(stageOf('Shipment - Arrived at Origin'), 'In transit')
  assert.equal(stageOf('Shipment - Out for Delivery'), 'In transit')
  assert.equal(stageOf('Shipment - Delivery Unsuccessful (Customer not available)'), 'Delivery problem')
  assert.equal(stageOf('Shipment - Delivered'), 'Delivered')
  assert.equal(stageOf('Shipment - Returned to Shipper'), 'Returned')
  assert.equal(stageOf('Shipment - Cancelled'), 'Cancelled')
  assert.equal(stageOf(null), 'Not tracked')
})

test('payout statuses from Sonic /payments: Processed until every line is Paid', async () => {
  const { payoutStatusesFrom } = await import('../../lib/couriers/trax.js')
  const { isReceived } = await import('../../lib/courierManage.js')
  const m = payoutStatusesFrom({ payments: {
    '900000000001': [{ payment_id: 9000010, payment_status: 'Paid', payment_type: 'Arrival' }, { payment_id: 9000010, payment_status: 'Paid', payment_type: 'Delivered' }],
    '900000000002': [{ payment_id: 9000010, payment_status: 'Paid', payment_type: 'Arrival' }, { payment_id: 9000011, payment_status: 'Processed', payment_type: 'Delivered' }],
  } })
  assert.equal(m.get('9000010'), 'Paid'); assert.equal(m.get('9000011'), 'Processed')
  assert.equal(isReceived('Paid'), true); assert.equal(isReceived('Processed'), false); assert.equal(isReceived(null), true)
})

test('a paid payout read from the API becomes the invoice Finance › Trax import posts: rows add up, totals match Trax\'s print', async () => {
  const { settlementFromPayout } = await import('../../lib/courierSettle.js')
  const { checkSettlement } = await import('../../lib/finance/trax.js')
  // Shaped like payout 1856076: two booking rows, one delivery of 14,500, and a prepaid booking; payable 12,141
  const p = payoutFrom(9000020, {
    invoice_date: '2026-12-11 05:04:06', total_charges: '1447.59', total_gst: '231.62', total_invoice_amount: '12240.79',
    shipments: [
      { '900000000021': row('Arrival', 0, '475.62', '76.10') },
      { '900000000021': row('Delivered', 0, '0', '0') },
      { '900000000022': row('Arrival', 0, '475.62', '76.10') },
      { '900000000022': row('Delivered', 14500, '100.00', '16.00') },
      { '900000000023': row('Arrival', 0, '396.35', '63.42') },
    ],
  })
  p.shipments = p.shipments.map((s, i) => ({ ...s, order: { orderNumber: `SO-90000${i < 2 ? 1 : i < 4 ? 2 : 3}` } }))
  assert.equal(p.payable, 12141); assert.equal(p.wht, 290); assert.equal(p.sst, 290)
  const x = settlementFromPayout(p)
  assert.equal(x.invoiceNo, '9000020'); assert.equal(x.printedOn, '2026-12-11')
  const chk = checkSettlement(x)
  assert.deepEqual(chk.problems, [])
  assert.equal(chk.totals.collection, 1450000); assert.equal(chk.totals.wht, 29000); assert.equal(chk.totals.sst, 29000)
  assert.equal(chk.totals.charges, 144759); assert.equal(chk.totals.gst, 23162)
  assert.equal(chk.totals.payable, 1214100); assert.ok(Math.abs(chk.totals.rounding) < 100)
  const d = x.rows.find((r) => r.kind === 'Delivered' && r.collection)
  assert.equal(d.netDisbursement, 1380400, 'as printed: 13,804.00 for the delivered row')
})
