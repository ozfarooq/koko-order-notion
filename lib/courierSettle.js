// When a courier payout reaches the bank (Trax marks it Paid), the CRM settles it by itself:
//   1. Books: the payout is posted the way Finance › Trax import posts a pasted invoice (lib/finance/trax.js).
//      Each order's cash collected becomes a Trax COD payment on it, then one entry: bank, the courier's
//      charges with GST, WHT, COD sales tax and the transfer fee, against Trax COD clearing.
//   2. Orders: one that is then fully paid and still Payment Pending or Out for Delivery becomes Paid on the
//      payout's date (receipt and sale post through the usual order hooks; Shopify orders are marked paid).
// Prepaid parcels (nothing collected) only bring their charges: their order was Paid already.
// Only payouts dated on or after the books' go-live date, and only once: a payout already imported (by hand
// or here) is left alone. One that doesn't fit (an order not in the CRM, an amount that isn't due) is kept
// in fin_post_exceptions for a person (Finance › Sales & receipts › Retry, or the payout's own button).
import { neon } from '@neondatabase/serverless'
import * as finTrax from './finance/trax.js'
import { afterOrderChange } from './finance/sales.js'
import { getSettings } from './finance/ledger.js'
import { updateOrder } from './db.js'
import { audit } from './auth.js'
import { getPayout } from './courierManage.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)
const P = (v) => Math.round((Number(v) || 0) * 100)
const pkDate = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const baseOrder = (x) => (String(x || '').match(/SO-\d+/i)?.[0] || '').toUpperCase() || null

// A payout from the Trax API in the shape Finance › Trax import reads from a pasted invoice (amounts in
// paisa). Sonic gives WHT and COD SST for the payout only: they are shared over the Delivered rows by the
// cash each collected, as its invoice shows them (2% of each).
export function settlementFromPayout(p) {
  const rows = p.shipments.map((s, i) => ({
    serial: i + 1, trackingNo: String(s.tracking), kind: s.type || 'Other',
    orderNumber: s.order?.orderNumber || baseOrder(s.orderId),
    collection: /deliver/i.test(s.type) ? P(s.amount) : 0,
    weight: P(s.weightCharges), faf: P(s.faf), finova: 0, cashHandling: P(s.cashHandling), osa: 0, adjustments: 0, fintech: 0,
    totalCharges: P(s.charges), gst: P(s.gst), wht: 0, codSst: 0, sms: 0,
  }))
  const share = (total, key) => {
    const cash = rows.filter((r) => r.collection > 0), all = cash.reduce((t, r) => t + r.collection, 0)
    let left = total
    cash.forEach((r, k) => { r[key] = k === cash.length - 1 ? left : Math.round(total * r.collection / all); left -= r[key] })
  }
  share(P(p.wht), 'wht'); share(P(p.sst), 'codSst')
  for (const r of rows) { r.netRetained = r.totalCharges + r.gst + r.wht + r.codSst + r.sms; r.netDisbursement = r.collection - r.netRetained }
  return {
    invoiceNo: String(p.paymentId), printedOn: p.paidAt ? pkDate(p.paidAt) : null,
    collection: rows.reduce((t, r) => t + r.collection, 0), wht: P(p.wht), sst: P(p.sst), payable: P(p.payable), ibft: P(p.ibft), rows,
  }
}

const noteProblem = (key, label, error) => sql`INSERT INTO fin_post_exceptions (source_type, source_id, label, error) VALUES ('courier_payout', ${key}, ${label}, ${error})
  ON CONFLICT (source_type, source_id) DO UPDATE SET error = EXCLUDED.error, label = EXCLUDED.label, attempts = fin_post_exceptions.attempts + 1, last_at = now()`
const clearProblem = (key) => sql`DELETE FROM fin_post_exceptions WHERE source_type = 'courier_payout' AND source_id = ${key}`

// Settle one payout: books, then orders. Never throws: a problem is kept and returned as { error }.
export async function settlePayout(code, id, user) {
  // Only Trax payouts can be posted yet (Finance › Trax import); other couriers' payouts stay on the Courier screens
  if (code !== 'trax') return { skipped: 'Only Trax payouts are posted to the books so far' }
  const key = `${code}:${id}`
  const p = await getPayout(code, id)
  const label = `${p.courierName} payout ${p.paymentId}`
  if (!p.received) return { skipped: `${p.courierName} hasn't paid it yet (${p.status})` }
  if (p.detailMissing) return { skipped: 'The courier gave no parcel detail for this payout' }
  const date = pkDate(p.paidAt)
  const { goLiveDate } = await getSettings()
  if (!goLiveDate || date < goLiveDate) return { skipped: `Paid before the books start (${goLiveDate})` }
  const [done] = await sql`SELECT id FROM fin_courier_settlements WHERE courier = 'Trax' AND invoice_no = ${String(p.paymentId)} AND status = 'Posted'`
  if (done) { await clearProblem(key); return { skipped: 'Already in the books', settlementId: done.id } }

  let s
  try {
    s = await finTrax.importSettlement({ parsed: settlementFromPayout(p), date }, user)
  } catch (err) {
    await noteProblem(key, label, err.message).catch(() => {})
    return { error: `${label} wasn't posted to the books: ${err.message}` }
  }
  await clearProblem(key)
  const paid = await markOrdersPaid(s, date, label, user)
  await audit(user, 'courier.payout_settled', 'courier_payout', key, { settlement: s.id, payable: s.payable, ordersPaid: paid }).catch(() => {})
  const { notify } = await import('./notifications.js')
  await notify({ kind: 'payout', title: `${p.courierName} payout #${p.paymentId} received`,
    detail: `Rs ${s.payable} into the bank${paid.length ? ` · ${paid.join(', ')} marked Paid` : ''}`,
    link: '/courier/payments', permission: 'dashboard:money', key: `payout:${key}` })
  return { settled: s.id, ordersPaid: paid }
}

// Orders fully paid by this payout's COD: Paid on the payout's date
async function markOrdersPaid(s, date, label, user) {
  const ids = [...new Set(s.lines.filter((l) => l.orderId && Number(l.collection) > 0).map((l) => l.orderId))]
  if (!ids.length) return []
  const rows = await sql`SELECT id, order_number, status, balance_due_pkr FROM orders WHERE id = ANY(${ids}::uuid[])`
  const out = []
  for (const o of rows) {
    if (!['Payment Pending', 'Out for Delivery'].includes(o.status) || Number(o.balance_due_pkr) > 0) continue
    const body = { status: 'Paid', paidOn: date }
    const order = await updateOrder(o.id, body, user)
    await audit(user, 'order.update', 'order', o.id, { ...body, via: label }).catch(() => {})
    await afterOrderChange(o.id, user)
    if (order.shopifyOrderId) {
      const sync = await import('./shopifySync.js')
      await sync.quietly('mark paid', o.id, () => sync.markPaid(o.id, user), user)
    }
    out.push(o.order_number)
  }
  return out
}

// What a payout's own window shows: posted (entry), waiting with a problem, or not for the books
export async function settlementState(code, id) {
  const [s] = await sql`SELECT s.id, e.entry_no FROM fin_courier_settlements s LEFT JOIN fin_entries e ON e.id = s.entry_id
    WHERE s.courier = 'Trax' AND s.invoice_no = ${String(id)} AND s.status = 'Posted' AND ${code} = 'trax'`
  if (s) return { posted: true, settlementId: s.id, entryNo: s.entry_no || null }
  const [x] = await sql`SELECT error FROM fin_post_exceptions WHERE source_type = 'courier_payout' AND source_id = ${`${code}:${id}`}`
  return { posted: false, problem: x?.error || null }
}
