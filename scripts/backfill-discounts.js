// One-off (December 2026): mark the discounted orders of the last 60 days, after migration 034.
// A line charged below the outfit's actual price (Catalogue › Price list) gets that actual price; the order gets
// its kind of discount: a website order is a website sale, a note saying FNF / friends is friends and family
// (with its % when it comes out round), anything else is "other". Pieces filled from a damaged studio piece or a
// shoot sample are left alone: their lower price is the piece's, not a discount. Then each order's books are
// brought in step (an order already Paid re-posts its sale at actual price, less the discount to 4800).
// Usage: node scripts/backfill-discounts.js            (shows what it would change)
//        node scripts/backfill-discounts.js --apply    (changes it)
import 'dotenv/config'
import { neon } from '@neondatabase/serverless'

const sql = neon(process.env.DATABASE_URL)
const apply = process.argv.includes('--apply')
const DAYS = 60

const lines = await sql`
  SELECT o.id AS order_id, o.order_number, o.channel, o.status, o.amount_pkr, o.discount_type, o.payment_notes, o.special_instructions,
         i.id AS item_id, i.quantity, i.unit_price_pkr, p.list_price_pkr,
         EXISTS (SELECT 1 FROM stock_pieces s WHERE s.order_id = o.id AND s.product_id = i.product_id AND (s.damaged OR s.kind = 'Sample')) AS special
  FROM orders o JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.id = i.product_id
  WHERE o.order_type = 'Sale' AND o.order_date >= (now() AT TIME ZONE 'Asia/Karachi')::date - ${DAYS}::int
  ORDER BY o.order_date, o.order_number, i.id`

const orders = new Map()
for (const l of lines) {
  const o = orders.get(l.order_id) || { ...l, items: [], list: 0, special: 0 }
  const unit = Number(l.unit_price_pkr) || 0
  const actual = !l.special && Number(l.list_price_pkr) > unit ? Number(l.list_price_pkr) : null
  o.items.push({ id: l.item_id, actual })
  if (l.special) o.special += unit * l.quantity
  else o.list += (actual ?? unit) * l.quantity
  orders.set(l.order_id, o)
}

const plan = []
for (const o of orders.values()) {
  // As the books measure it (lib/finance/sales.js discountPaisa): the regular lines' actual prices less what is
  // charged for them, the damaged / sample part being what it is
  const amount = Number(o.amount_pkr)
  const discount = Math.round((o.list - (amount - Math.min(o.special, amount))) * 100) / 100
  if (discount <= 0 || o.discount_type) continue
  const notes = `${o.payment_notes || ''} ${o.special_instructions || ''}`
  const ff = /\bf\s*&?\s*n\s*f\b|friends?\s*(and|&)\s*family/i.test(notes)
  const type = ff ? 'friends_family' : o.channel === 'Shopify' ? 'website_sale' : 'other'
  const pct = Math.round((discount / o.list) * 1000) / 10
  plan.push({
    ...o, discount, type,
    pct: type === 'friends_family' && Number.isInteger(pct) ? pct : null,
    note: type === 'website_sale' ? 'Website sale' : type === 'other' ? `Charged below the price list (${Math.round(pct)}% off)` : null,
  })
}

for (const p of plan) console.log(`${p.order_number}  ${p.channel.padEnd(9)} ${p.status.padEnd(16)} actual ${p.list}  total ${p.amount_pkr}  discount ${p.discount}  → ${p.type}${p.pct ? ` ${p.pct}%` : ''}${p.note ? ` (${p.note})` : ''}`)
console.log(`${plan.length} order${plan.length === 1 ? '' : 's'} with a discount in the last ${DAYS} days${apply ? '' : '. Nothing changed: run with --apply.'}`)

if (apply && plan.length) {
  const { afterOrderChange } = await import('../lib/finance/sales.js')
  for (const p of plan) {
    for (const it of p.items.filter((x) => x.actual != null)) await sql`UPDATE order_items SET list_price_pkr = ${it.actual} WHERE id = ${it.id}`
    await sql`UPDATE orders SET discount_type = ${p.type}, discount_pct = ${p.pct}, discount_note = ${p.note} WHERE id = ${p.order_id}`
    const r = await afterOrderChange(p.order_id, null)
    console.log(`  ${p.order_number}: marked; books ${r?.error ? `not in step: ${r.error}` : r?.revenue || 'in step'}`)
  }
}
