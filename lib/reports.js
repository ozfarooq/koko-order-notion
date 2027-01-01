// Reports: 47 business reports, each a set of summary cards, charts and a table, for the chosen dates and filters.
// One rule set everywhere, the same as the dashboard and the books:
//   - a sale is an order of type Sale that is not Cancelled or Returned, dated by its order date (Pakistan days)
//   - item-level figures (design, collection, size) share each order's amount across its items by their price,
//     so they always add up to the order totals (discounts included); orders without items show as their own row
//   - finance figures come from posted ledger entries only (closing and opening entries left out of the P&L)
// Each report states its permission; the router checks it before running.
import { neon } from '@neondatabase/serverless'
import { HttpError, num } from './db.js'
import { can } from './auth.js'

let _sql
const db = () => (_sql ??= neon(process.env.DATABASE_URL))
const run = (text, params = []) => db().query(text, params)
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100
const ISO = /^\d{4}-\d{2}-\d{2}$/
const pkToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5)
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null)
const pct = (a, b) => (b ? r2((a / b) * 100) : 0)

// Parameters for a query: p(value) adds one and returns its $n
function Q() { const params = []; return { params, p: (v) => `$${params.push(v)}` } }

// The chosen dates and the period of the same length before
function period(f) {
  const today = pkToday()
  let to = ISO.test(f.to || '') ? f.to : today
  let from = ISO.test(f.from || '') ? f.from : addDays(to, -29)
  if (from > to) [from, to] = [to, from]
  if (f.all) from = ISO.test(f.first || '') ? f.first : '2000-01-01'
  const days = daysBetween(from, to) + 1
  return { from, to, days, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), byDay: days <= 62, today }
}
const bucketOf = (P) => (P.byDay ? 'day' : 'month')
const bucketFmt = (P) => (P.byDay ? 'YYYY-MM-DD' : 'YYYY-MM')

// Shared SQL pieces
const CITY = `initcap(lower(trim(coalesce(nullif(trim(o.delivery_city), ''), nullif(trim(c.city), ''), 'Not recorded'))))`
function saleWhere(f, q, from, to) {
  const w = [`o.status NOT IN ('Cancelled','Returned')`, `o.order_type = 'Sale'`, `o.order_date BETWEEN ${q.p(from)}::date AND ${q.p(to)}::date`]
  if (f.channel) w.push(`o.channel = ${q.p(f.channel)}`)
  if (f.city) w.push(`lower(${CITY}) = lower(${q.p(f.city)})`)
  return w.join(' AND ')
}
// One row per order item with its share of the order amount
const ITEMS = (where) => `
  WITH it AS (
    SELECT o.id AS order_id, o.order_date, o.channel, i.product_id, i.quantity,
           coalesce(p.name, nullif(i.description, ''), 'Unnamed item') AS product, p.image_url,
           coalesce(col.name, 'Separates') AS collection, col.id AS collection_id, i.size,
           CASE WHEN sum(i.quantity * i.unit_price_pkr) OVER w > 0 THEN o.amount_pkr * i.quantity * i.unit_price_pkr / sum(i.quantity * i.unit_price_pkr) OVER w
                ELSE o.amount_pkr * i.quantity / nullif(sum(i.quantity) OVER w, 0) END AS value
    FROM orders o JOIN customers c ON c.id = o.customer_id JOIN order_items i ON i.order_id = o.id
    LEFT JOIN products p ON p.id = i.product_id LEFT JOIN collections col ON col.id = p.collection_id
    WHERE ${where}
    WINDOW w AS (PARTITION BY o.id))`
// Sizes written many ways come together
const SIZE = `CASE
  WHEN it.size IS NULL OR trim(it.size) = '' THEN 'Not set'
  WHEN upper(trim(it.size)) IN ('XS','X-SMALL','EXTRA SMALL','XSMALL') THEN 'XS'
  WHEN upper(trim(it.size)) IN ('S','SMALL') THEN 'S'
  WHEN upper(trim(it.size)) IN ('M','MEDIUM','MED') THEN 'M'
  WHEN upper(trim(it.size)) IN ('L','LARGE') THEN 'L'
  WHEN upper(trim(it.size)) IN ('XL','X-LARGE','EXTRA LARGE','XLARGE') THEN 'XL'
  WHEN upper(trim(it.size)) IN ('XXL','XX-LARGE','2XL') THEN 'XXL'
  WHEN lower(trim(it.size)) LIKE 'custom%' THEN 'Custom'
  ELSE initcap(trim(it.size)) END`
const SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Custom']

// Totals for sales over a period (cards and comparison)
async function saleTotals(f, from, to) {
  const q = Q()
  const [t] = await run(`SELECT coalesce(sum(o.amount_pkr), 0) AS sales, count(*)::int AS orders, coalesce(sum(pc.q), 0)::int AS pieces
    FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN LATERAL (SELECT sum(i.quantity) AS q FROM order_items i WHERE i.order_id = o.id) pc ON true
    WHERE ${saleWhere(f, q, from, to)}`, q.params)
  return { sales: num(t.sales), orders: t.orders, pieces: t.pieces, average: t.orders ? r2(num(t.sales) / t.orders) : 0 }
}
const card = (label, value, format = 'number', prev, hint) => ({ label, value, format, ...(prev !== undefined ? { prev } : {}), ...(hint ? { hint } : {}) })
const col = (key, label, format = 'text', extra = {}) => ({ key, label, format, ...extra })
const sumOf = (rows, k) => r2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0))

// Fills every day or month in the range, so charts show gaps as zero
function buckets(P) {
  const out = []
  if (P.byDay) { for (let d = P.from; d <= P.to; d = addDays(d, 1)) out.push(d) } else {
    let y = Number(P.from.slice(0, 4)), m = Number(P.from.slice(5, 7))
    const ey = Number(P.to.slice(0, 4)), em = Number(P.to.slice(5, 7))
    while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } }
  }
  return out
}
const months = (from, to) => buckets({ from, to, byDay: false })

// ── 1. Sales ─────────────────────────────────────────────────────────────
const salesFilters = ['dates', 'channel', 'city']

async function salesSummary(f) {
  const P = period(f)
  const [now, before] = await Promise.all([saleTotals(f, P.from, P.to), saleTotals(f, P.prevFrom, P.prevTo)])
  const series = async (from, to) => {
    const q = Q()
    return run(`SELECT to_char(o.order_date, '${bucketFmt(P)}') AS at, count(*)::int AS orders, coalesce(sum(o.amount_pkr), 0) AS sales, coalesce(sum(pc.q), 0)::int AS pieces
      FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN LATERAL (SELECT sum(i.quantity) AS q FROM order_items i WHERE i.order_id = o.id) pc ON true
      WHERE ${saleWhere(f, q, from, to)} GROUP BY 1`, q.params)
  }
  const [cur, prev] = await Promise.all([series(P.from, P.to), series(P.prevFrom, P.prevTo)])
  const prevB = buckets({ ...P, from: P.prevFrom, to: P.prevTo })
  const rows = buckets(P).map((at, i) => {
    const r = cur.find((x) => x.at === at) || { orders: 0, sales: 0, pieces: 0 }
    const pr = prev.find((x) => x.at === prevB[i]) || { sales: 0 }
    return { at, orders: r.orders, pieces: r.pieces, sales: num(r.sales), average: r.orders ? r2(num(r.sales) / r.orders) : 0, prevSales: num(pr.sales) }
  })
  return {
    cards: [card('Sales', now.sales, 'money', before.sales), card('Orders', now.orders, 'number', before.orders),
      card('Average order', now.average, 'money', before.average), card('Pieces sold', now.pieces, 'number', before.pieces)],
    charts: [{ type: 'area', title: 'Sales over time', x: 'at', xFormat: P.byDay ? 'day' : 'month', format: 'money', data: rows,
      series: [{ key: 'sales', label: 'Sales' }, { key: 'prevSales', label: 'Previous period', dashed: true }] }],
    table: { columns: [col('at', P.byDay ? 'Day' : 'Month', P.byDay ? 'day' : 'month'), col('orders', 'Orders', 'number'), col('pieces', 'Pieces', 'number'),
      col('sales', 'Sales', 'money'), col('average', 'Average order', 'money')],
    rows: rows.filter((r) => r.orders), totals: { at: 'Total', orders: now.orders, pieces: now.pieces, sales: now.sales, average: now.average } },
  }
}

// ── Sales detail and discounts ──────────────────────────────────────────
// What a discount is, everywhere: an order line's actual price (Catalogue › Price list) less what it sold for.
// Pieces filled from a damaged studio piece or a shoot sample are not discounts: their lower price is the piece's.
const DISCOUNT_KINDS = { friends_family: 'Friends & Family', website_sale: 'Website Sale', other: 'Other' }
// One row per order line: its actual price, and its share of what the order was charged
const LINES = (where) => `
  WITH ln AS (
    SELECT o.id AS order_id, o.order_number, o.order_date, o.channel, o.status, o.discount_type, o.discount_pct, o.discount_note,
           c.name AS customer, i.id AS item_id, i.product_id, i.quantity, i.size,
           coalesce(p.name, nullif(i.description, ''), 'Unnamed item') AS product, p.image_url,
           coalesce(col.name, 'Separates') AS collection, col.id AS collection_id,
           EXISTS (SELECT 1 FROM stock_pieces s WHERE s.order_id = o.id AND s.product_id = i.product_id AND (s.damaged OR s.kind = 'Sample')) AS special,
           i.quantity * coalesce(i.unit_price_pkr, 0) AS charged_line,
           i.quantity * greatest(coalesce(i.list_price_pkr, i.unit_price_pkr, 0), coalesce(i.unit_price_pkr, 0)) AS actual_line,
           CASE WHEN sum(i.quantity * i.unit_price_pkr) OVER w > 0 THEN o.amount_pkr * i.quantity * i.unit_price_pkr / sum(i.quantity * i.unit_price_pkr) OVER w
                ELSE o.amount_pkr * i.quantity / nullif(sum(i.quantity) OVER w, 0) END AS value
    FROM orders o JOIN customers c ON c.id = o.customer_id JOIN order_items i ON i.order_id = o.id
    LEFT JOIN products p ON p.id = i.product_id LEFT JOIN collections col ON col.id = p.collection_id
    WHERE ${where}
    WINDOW w AS (PARTITION BY o.id))`
const LINE_SIZE = SIZE.replace(/it\.size/g, 'ln.size')
const lineOut = (r) => {
  const value = r2(r.value)
  // A damaged or sample piece sold at its asking price: its actual price is what it sold for
  const actual = r.special ? value : r2(Math.max(num(r.actual_line), value))
  return { date: iso(r.order_date), orderNumber: r.order_number, orderLink: `/orders/${r.order_id}`, customer: r.customer, channel: r.channel || '—',
    product: r.product, image: r.image_url, collection: r.collection, size: r.size_label, pieces: r.quantity,
    actual, discount: r2(actual - value), sold: value, kind: actual - value > 0.5 ? (DISCOUNT_KINDS[r.discount_type] || 'Other') : '', status: r.status }
}

async function salesDetail(f) {
  const P = period(f)
  const q = Q()
  const where = saleWhere(f, q, P.from, P.to)
  const extra = []
  if (f.collection) extra.push(`ln.collection_id = ${q.p(Number(f.collection))}`)
  if (f.size) extra.push(`(${LINE_SIZE}) = ${q.p(f.size)}`)
  const rows = await run(`${LINES(where)} SELECT ln.*, ${LINE_SIZE} AS size_label FROM ln ${extra.length ? `WHERE ${extra.join(' AND ')}` : ''}
    ORDER BY ln.order_date DESC, ln.order_number DESC, ln.item_id`, q.params)
  const out = rows.map(lineOut)
  const sold = sumOf(out, 'sold'), actual = sumOf(out, 'actual'), discount = sumOf(out, 'discount')
  const byOutfit = new Map()
  for (const r of out) byOutfit.set(r.product, r2((byOutfit.get(r.product) || 0) + r.sold))
  return {
    cards: [card('Sales', sold, 'money'), card('At actual price', actual, 'money'), card('Discounts', discount, 'money', undefined, actual ? `${pct(discount, actual)}% of the actual price` : undefined),
      card('Pieces', sumOf(out, 'pieces'), 'number', undefined, `${new Set(out.map((r) => r.orderNumber)).size} orders`)],
    charts: [{ type: 'hbar', title: 'Top 10 outfits by sales', x: 'product', format: 'money',
      data: [...byOutfit.entries()].map(([product, sales]) => ({ product, sales })).sort((a, b) => b.sales - a.sales).slice(0, 10), series: [{ key: 'sales', label: 'Sales' }] }],
    table: { columns: [col('date', 'Date', 'day'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('customer', 'Customer'), col('channel', 'Channel'),
      col('product', 'Outfit', 'text', { image: 'image' }), col('collection', 'Collection'), col('size', 'Size'), col('pieces', 'Qty', 'number'),
      col('actual', 'Actual price', 'money'), col('discount', 'Discount', 'money'), col('sold', 'Sold for', 'money'), col('kind', 'Discount kind'), col('status', 'Status', 'status')],
    rows: out, totals: { date: 'Total', pieces: sumOf(out, 'pieces'), actual, discount, sold } },
    notes: ['Sold for is each outfit\'s share of what its order was charged, so the lines add up to the order totals. Pieces sold from damaged stock or shoot samples count at their asking price, not as discounts.'],
  }
}

async function discounts(f) {
  const P = period(f)
  const q = Q()
  const where = saleWhere(f, q, P.from, P.to)
  // Per order, measured as the books measure it: the regular lines' actual prices less what they were charged
  const orders = await run(`${LINES(where)}, od AS (
      SELECT order_id, order_number, order_date, channel, status, customer, discount_type, discount_pct, discount_note,
             sum(actual_line) FILTER (WHERE NOT special) AS actual_regular, coalesce(sum(charged_line) FILTER (WHERE special), 0) AS special,
             (SELECT amount_pkr FROM orders WHERE id = ln.order_id) AS amount, sum(quantity)::int AS pieces
      FROM ln GROUP BY order_id, order_number, order_date, channel, status, customer, discount_type, discount_pct, discount_note)
    SELECT od.*, greatest(0, coalesce(actual_regular, 0) - (amount - least(special, amount))) AS discount FROM od ORDER BY order_date DESC, order_number DESC`, q.params)
  const all = orders.map((r) => ({ ...r, discount: r2(r.discount), amount: r2(r.amount), actual: r2(num(r.amount) + num(r.discount)) }))
  const kindOf = (r) => DISCOUNT_KINDS[r.discount_type] || 'Other'
  const given = all.filter((r) => r.discount > 0.5 && (!f.discount || r.discount_type === f.discount || (f.discount === 'other' && !r.discount_type)))
  const gross = sumOf(all, 'actual'), net = sumOf(all, 'amount'), off = sumOf(given, 'discount')
  const kinds = [...new Set(given.map(kindOf))]
  const out = given.map((r) => ({ date: iso(r.order_date), orderNumber: r.order_number, orderLink: `/orders/${r.order_id}`, customer: r.customer, channel: r.channel || '—',
    kind: kindOf(r), pctGiven: r.discount_pct != null ? num(r.discount_pct) : r.actual ? pct(r.discount, r.actual) : 0, note: r.discount_note || '',
    actual: r.actual, discount: r.discount, total: r.amount, pieces: r.pieces, status: r.status }))
  return {
    cards: [card('Sales at actual price', gross, 'money'), card('Discounts given', off, 'money', undefined, gross ? `${pct(off, gross)}% of sales at actual price` : undefined),
      card('Net sales', net, 'money'), card('Discounted orders', out.length, 'number', undefined, `of ${all.length} orders`)],
    charts: [{ type: 'pie', title: 'Discounts by kind', x: 'kind', format: 'money', data: kinds.map((k) => ({ kind: k, amount: sumOf(out.filter((r) => r.kind === k), 'discount') })), series: [{ key: 'amount', label: 'Discount' }] },
      { type: 'stacked', title: 'Discounts over time', x: 'at', xFormat: P.byDay ? 'day' : 'month', format: 'money',
        data: buckets(P).map((at) => Object.fromEntries([['at', at], ...kinds.map((k) => [k, sumOf(out.filter((r) => r.kind === k && (P.byDay ? r.date === at : r.date.startsWith(at))), 'discount')])])),
        series: kinds.map((k) => ({ key: k, label: k })) }],
    table: { columns: [col('date', 'Date', 'day'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('customer', 'Customer'), col('channel', 'Channel'),
      col('kind', 'Kind'), col('pctGiven', '% off', 'percent'), col('actual', 'Actual price', 'money'), col('discount', 'Discount', 'money'), col('total', 'Charged', 'money'),
      col('note', 'Note'), col('status', 'Status', 'status')],
    rows: out, totals: { date: 'Total', actual: sumOf(out, 'actual'), discount: off, total: sumOf(out, 'total') } },
    notes: ['Discount = actual price (Catalogue › Price list) less what the order was charged. Pieces sold from damaged stock or shoot samples are not discounts. Cancelled and returned orders are left out.'],
  }
}

// ── Day-to-day reports ───────────────────────────────────────────────────
// An order's lines in one row: the outfits ("ONDINE (M), DUNE (L) ×2"), pieces, and what its discount is measured on
const ORDER_LINES = `LEFT JOIN LATERAL (
    SELECT string_agg(coalesce(p.name, nullif(i.description, ''), 'Item') || coalesce(' (' || nullif(i.size, '') || ')', '') || CASE WHEN i.quantity > 1 THEN ' ×' || i.quantity ELSE '' END, ', ' ORDER BY i.id) AS outfits,
           coalesce(sum(i.quantity), 0)::int AS pieces,
           coalesce(sum(i.quantity * greatest(coalesce(i.list_price_pkr, i.unit_price_pkr, 0), coalesce(i.unit_price_pkr, 0))) FILTER (WHERE NOT sp.special), 0) AS actual_regular,
           coalesce(sum(i.quantity * coalesce(i.unit_price_pkr, 0)) FILTER (WHERE sp.special), 0) AS special
    FROM order_items i LEFT JOIN products p ON p.id = i.product_id
    CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM stock_pieces s WHERE s.order_id = i.order_id AND s.product_id = i.product_id AND (s.damaged OR s.kind = 'Sample')) AS special) sp
    WHERE i.order_id = o.id) li ON true`
// The order's discount, as the books measure it
const ORDER_DISCOUNT = `CASE WHEN o.order_type = 'PR' THEN 0 ELSE greatest(0, li.actual_regular - (o.amount_pkr - least(li.special, o.amount_pkr))) END`
const ALL_STATUSES = ['New', 'In Tailoring', 'Ready', 'Payment Pending', 'Paid', 'Out for Delivery', 'Returned', 'Cancelled']
const OPEN_WORK = ['New', 'In Tailoring', 'Ready']
const FULFIL_LABEL = { courier: 'Courier', pickup: 'Studio pickup', hand_delivery: 'Hand delivery' }
const orderLink = (r) => `/orders/${r.id}`
const customerLink = (r) => `/customers/${r.customer_id}`

// 1. A day's sales: orders taken, money in by how it was paid, discounts given
async function dailySales(f) {
  const P = period(f)
  const q = Q()
  const w = [`o.order_date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date`, `o.order_type = 'Sale'`]
  if (f.channel) w.push(`o.channel = ${q.p(f.channel)}`)
  const [orders, pays] = await Promise.all([
    run(`SELECT o.id, o.order_number, o.order_date, o.channel, o.status, o.amount_pkr, o.advance_paid_pkr, o.balance_due_pkr, o.discount_type, c.id AS customer_id, c.name AS customer,
        li.outfits, li.pieces, ${ORDER_DISCOUNT} AS discount
      FROM orders o JOIN customers c ON c.id = o.customer_id ${ORDER_LINES} WHERE ${w.join(' AND ')} ORDER BY o.order_date DESC, o.order_number DESC`, q.params),
    run(`SELECT method, sum(amount) AS amount, count(*)::int AS n FROM customer_payments WHERE paid_on BETWEEN $1::date AND $2::date GROUP BY method`, [P.from, P.to]),
  ])
  const out = orders.map((r) => ({ date: iso(r.order_date), orderNumber: r.order_number, orderLink: orderLink(r), customer: r.customer, customerLink: customerLink(r), channel: r.channel || '—',
    outfits: r.outfits || '—', pieces: r.pieces, total: num(r.amount_pkr), discount: r2(r.discount), kind: num(r.discount) > 0.5 ? DISCOUNT_KINDS[r.discount_type] || 'Other' : '',
    paid: num(r.advance_paid_pkr), balance: num(r.balance_due_pkr), status: r.status }))
  const received = sumOf(pays, 'amount')
  const live = out.filter((r) => !['Cancelled', 'Returned'].includes(r.status))
  return {
    cards: [card('Orders taken', live.length, 'number', undefined, `${sumOf(live, 'pieces')} pieces`), card('Value of orders taken', sumOf(live, 'total'), 'money'),
      card('Money received', received, 'money', undefined, `${pays.reduce((t, p) => t + p.n, 0)} payments`), card('Discounts given', sumOf(live, 'discount'), 'money')],
    charts: [{ type: 'pie', title: 'Money received, by how it was paid', x: 'method', format: 'money', data: pays.map((p) => ({ method: METHODS[p.method] || p.method, amount: num(p.amount) })), series: [{ key: 'amount', label: 'Received' }] }],
    table: { columns: [col('date', 'Date', 'day'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('customer', 'Customer', 'text', { link: 'customerLink' }), col('channel', 'Channel'),
      col('outfits', 'Outfits'), col('total', 'Total', 'money'), col('discount', 'Discount', 'money'), col('kind', 'Discount kind'), col('paid', 'Paid', 'money'), col('balance', 'Balance', 'money'), col('status', 'Status', 'status')],
    rows: out, totals: { date: 'Total', total: sumOf(live, 'total'), discount: sumOf(live, 'discount'), paid: sumOf(live, 'paid'), balance: sumOf(live, 'balance') } },
    notes: ['Orders taken are those with an order date in the dates chosen (cancelled and returned ones are listed but not counted). Money received is every payment dated in them, for any order.'],
  }
}

// 2. Every order, for the accountant: who, what, how much, paid, owed, status
async function orderRegister(f) {
  const P = period(f)
  const q = Q()
  const w = [`o.order_date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date`]
  if (f.channel) w.push(`o.channel = ${q.p(f.channel)}`)
  if (f.orderStatus) w.push(`o.status = ${q.p(f.orderStatus)}`)
  const rows = await run(`SELECT o.id, o.order_number, o.shopify_order_number, o.order_date, o.delivery_date, o.channel, o.order_type, o.status, o.amount_pkr, o.advance_paid_pkr, o.balance_due_pkr,
      o.fulfilment, o.handed_over_on,
      c.id AS customer_id, c.name AS customer, c.phone, li.outfits, li.pieces, ${ORDER_DISCOUNT} AS discount
    FROM orders o JOIN customers c ON c.id = o.customer_id ${ORDER_LINES} WHERE ${w.join(' AND ')} ORDER BY o.order_date DESC, o.order_number DESC`, q.params)
  const out = rows.map((r) => ({ date: iso(r.order_date), orderNumber: r.order_number, orderLink: orderLink(r), website: r.shopify_order_number || '', customer: r.customer, customerLink: customerLink(r),
    phone: r.phone || '', channel: r.channel || '—', type: r.order_type === 'PR' ? 'PR / gift' : 'Sale', outfits: r.outfits || '—', pieces: r.pieces,
    total: num(r.amount_pkr), discount: r2(r.discount), paid: num(r.advance_paid_pkr), balance: num(r.balance_due_pkr), due: iso(r.delivery_date),
    delivery: FULFIL_LABEL[r.fulfilment] || 'Courier', handedOver: iso(r.handed_over_on), status: r.status }))
  const sales = out.filter((r) => r.type === 'Sale' && !['Cancelled', 'Returned'].includes(r.status))
  return {
    cards: [card('Orders', out.length, 'number', undefined, `${sales.length} live sales`), card('Value', sumOf(sales, 'total'), 'money'), card('Paid', sumOf(sales, 'paid'), 'money'), card('Still owed', sumOf(sales, 'balance'), 'money')],
    table: { columns: [col('date', 'Date', 'day'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('website', 'Website no.'), col('customer', 'Customer', 'text', { link: 'customerLink' }),
      col('phone', 'Phone'), col('channel', 'Channel'), col('type', 'Type'), col('outfits', 'Outfits'), col('pieces', 'Pieces', 'number'), col('total', 'Total', 'money'), col('discount', 'Discount', 'money'),
      col('paid', 'Paid', 'money'), col('balance', 'Balance', 'money'), col('due', 'Due', 'day'), col('delivery', 'Delivery'), col('handedOver', 'Handed over', 'day'), col('status', 'Status', 'status')],
    rows: out, totals: { date: 'Total (live sales)', pieces: sumOf(sales, 'pieces'), total: sumOf(sales, 'total'), discount: sumOf(sales, 'discount'), paid: sumOf(sales, 'paid'), balance: sumOf(sales, 'balance') } },
    notes: ['Every order with an order date in the dates chosen, PR / gifts and cancelled ones included; the totals count live sales only.'],
  }
}

// 3. Each design against its sizes, for stitching and stock ahead
async function sizeByDesign(f) {
  const P = period(f)
  const { q, where, extra } = await itemRows({ ...f, size: '' }, P)
  const rows = await run(`${ITEMS(where)} SELECT it.product, it.collection, max(it.image_url) AS image, ${SIZE} AS size, sum(it.quantity)::int AS pieces
    FROM it ${extra} GROUP BY it.product, it.collection, 4`, q.params)
  const known = SIZE_ORDER.concat(['Not set'])
  const sizes = [...known.filter((s) => rows.some((r) => r.size === s)), ...new Set(rows.map((r) => r.size).filter((s) => !known.includes(s)))]
  const by = new Map()
  for (const r of rows) {
    const k = `${r.product}|${r.collection}`
    const o = by.get(k) || { product: r.product, collection: r.collection, image: r.image, total: 0 }
    o[r.size] = (o[r.size] || 0) + r.pieces; o.total += r.pieces
    by.set(k, o)
  }
  const out = [...by.values()].sort((a, b) => b.total - a.total)
  const totals = Object.fromEntries([['product', 'Total'], ...sizes.map((s) => [s, out.reduce((t, r) => t + (r[s] || 0), 0)]), ['total', out.reduce((t, r) => t + r.total, 0)]])
  const topSize = [...sizes].sort((a, b) => totals[b] - totals[a])[0]
  return {
    cards: [card('Designs', out.length), card('Pieces', totals.total), card('Most ordered size', topSize || '—', 'text', undefined, topSize ? `${totals[topSize]} pcs` : undefined),
      card('Top design', out[0]?.product || '—', 'text', undefined, out[0] ? `${out[0].total} pcs` : undefined)],
    charts: [{ type: 'stacked', title: 'Top 10 designs by size', x: 'product', format: 'number', data: out.slice(0, 10), series: sizes.map((s) => ({ key: s, label: s })) }],
    table: { columns: [col('product', 'Design', 'text', { image: 'image' }), col('collection', 'Collection'), ...sizes.map((s) => col(s, s, 'number')), col('total', 'Total', 'number')],
      rows: out, totals },
  }
}

// 4. Who gave which discounts (the person who took the order)
async function discountsByStaff(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT coalesce(u.name, 'Not recorded') AS person, o.discount_type, o.amount_pkr, ${ORDER_DISCOUNT} AS discount
    FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN users u ON u.id = o.created_by ${ORDER_LINES}
    WHERE ${saleWhere(f, q, P.from, P.to)}`, q.params)
  const by = new Map()
  for (const r of rows) {
    const o = by.get(r.person) || { person: r.person, orders: 0, discounted: 0, actual: 0, discount: 0, ff: 0, web: 0, other: 0 }
    const d = r2(r.discount)
    o.orders++; o.actual += num(r.amount_pkr) + d
    if (d > 0.5) { o.discounted++; o.discount += d; o[r.discount_type === 'friends_family' ? 'ff' : r.discount_type === 'website_sale' ? 'web' : 'other'] += d }
    by.set(r.person, o)
  }
  const out = [...by.values()].map((o) => ({ ...o, actual: r2(o.actual), discount: r2(o.discount), ff: r2(o.ff), web: r2(o.web), other: r2(o.other), share: pct(o.discount, o.actual) }))
    .sort((a, b) => b.discount - a.discount)
  return {
    cards: [card('Discounts given', sumOf(out, 'discount'), 'money'), card('Discounted orders', sumOf(out, 'discounted'), 'number', undefined, `of ${sumOf(out, 'orders')} orders`),
      card('Friends & Family', sumOf(out, 'ff'), 'money'), card('Website Sale', sumOf(out, 'web'), 'money')],
    charts: [{ type: 'stacked', title: 'Discounts by person', x: 'person', format: 'money', data: out, series: [{ key: 'ff', label: 'Friends & Family' }, { key: 'web', label: 'Website Sale' }, { key: 'other', label: 'Other' }] }],
    table: { columns: [col('person', 'Taken by'), col('orders', 'Orders', 'number'), col('discounted', 'Discounted', 'number'), col('ff', 'Friends & Family', 'money'), col('web', 'Website Sale', 'money'),
      col('other', 'Other', 'money'), col('discount', 'Total discount', 'money'), col('share', '% of actual price', 'percent')],
    rows: out, totals: { person: 'Total', orders: sumOf(out, 'orders'), discounted: sumOf(out, 'discounted'), ff: sumOf(out, 'ff'), web: sumOf(out, 'web'), other: sumOf(out, 'other'), discount: sumOf(out, 'discount') } },
    notes: ['The person is who created the order in the CRM; website orders count under whoever imported them.'],
  }
}

// 5. Orders past their due date and not yet sent or handed over
async function overdue(f) {
  const q = Q()
  const w = [`o.status = ANY(${q.p(OPEN_WORK)})`, `o.delivery_date < (now() AT TIME ZONE 'Asia/Karachi')::date`]
  if (f.channel) w.push(`o.channel = ${q.p(f.channel)}`)
  const rows = await run(`SELECT o.id, o.order_number, o.order_date, o.delivery_date, o.channel, o.status, o.balance_due_pkr, o.fulfilment, c.id AS customer_id, c.name AS customer, c.phone, li.outfits,
      ((now() AT TIME ZONE 'Asia/Karachi')::date - o.delivery_date)::int AS late
    FROM orders o JOIN customers c ON c.id = o.customer_id ${ORDER_LINES} WHERE ${w.join(' AND ')} ORDER BY o.delivery_date`, q.params)
  const out = rows.map((r) => ({ due: iso(r.delivery_date), late: r.late, orderNumber: r.order_number, orderLink: orderLink(r), customer: r.customer, customerLink: customerLink(r), phone: r.phone || '',
    channel: r.channel || '—', outfits: r.outfits || '—', ordered: iso(r.order_date), balance: num(r.balance_due_pkr), delivery: FULFIL_LABEL[r.fulfilment] || 'Courier', status: r.status }))
  const bins = [['1–3 days', 1, 3], ['4–7 days', 4, 7], ['8–14 days', 8, 14], ['15+ days', 15, 1e6]]
  const most = out.reduce((m, r) => (!m || r.late > m.late ? r : m), null)
  return {
    cards: [card('Overdue orders', out.length), card('Average days late', out.length ? r2(out.reduce((t, r) => t + r.late, 0) / out.length) : 0, 'days'),
      card('Most late', most ? most.late : 0, 'days', undefined, most?.orderNumber), card('Not started (New)', out.filter((r) => r.status === 'New').length)],
    charts: [{ type: 'bar', title: 'How late', x: 'range', format: 'number', data: bins.map(([range, a, b]) => ({ range, orders: out.filter((r) => r.late >= a && r.late <= b).length })), series: [{ key: 'orders', label: 'Orders' }] }],
    table: { columns: [col('due', 'Due', 'day'), col('late', 'Days late', 'days'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('customer', 'Customer', 'text', { link: 'customerLink' }),
      col('phone', 'Phone'), col('outfits', 'Outfits'), col('channel', 'Channel'), col('delivery', 'Delivery'), col('ordered', 'Ordered', 'day'), col('balance', 'Balance', 'money'), col('status', 'Stage', 'status')],
    rows: out },
    notes: ['Orders still New, In Tailoring or Ready whose delivery date has passed.'],
  }
}

// 6. What to stitch next: open orders due soon, one line per outfit, with the tailoring notes
async function productionSheet(f) {
  const within = [7, 14, 30].includes(Number(f.within)) ? Number(f.within) : 14
  const q = Q()
  const w = [`o.status = ANY(${q.p(OPEN_WORK)})`, `(o.delivery_date IS NULL OR o.delivery_date <= (now() AT TIME ZONE 'Asia/Karachi')::date + ${q.p(within)}::int)`]
  if (f.channel) w.push(`o.channel = ${q.p(f.channel)}`)
  const rows = await run(`SELECT o.id, o.order_number, o.delivery_date, o.status, o.special_instructions, o.measurements->>'additionalNotes' AS m_notes, o.order_type, o.fulfilment,
      c.id AS customer_id, c.name AS customer, coalesce(p.name, nullif(i.description, ''), 'Item') AS product, p.image_url, i.size, i.quantity,
      ((now() AT TIME ZONE 'Asia/Karachi')::date - o.delivery_date)::int AS late
    FROM orders o JOIN customers c ON c.id = o.customer_id JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.id = i.product_id
    WHERE ${w.join(' AND ')} ORDER BY o.delivery_date NULLS LAST, o.order_number, i.id`, q.params)
  const whenOf = (r) => (r.delivery_date == null ? 'No date' : r.late > 0 ? `${r.late} days late` : r.late === 0 ? 'Today' : `In ${-r.late} days`)
  const out = rows.map((r) => ({ due: iso(r.delivery_date), when: whenOf(r), late: r.late > 0,
    orderNumber: r.order_number, orderLink: orderLink(r), customer: r.customer + (r.order_type === 'PR' ? ' (PR)' : ''), product: r.product, image: r.image_url, size: r.size || '—', pieces: r.quantity,
    notes: [r.special_instructions, r.m_notes].filter(Boolean).join(' · '), delivery: FULFIL_LABEL[r.fulfilment] || 'Courier', status: r.status }))
  const count = (rs) => new Set(rs.map((r) => r.orderNumber)).size
  return {
    subtitle: `Open orders due in the next ${within} days (and any without a date), one line per outfit`,
    cards: [card('Orders', count(out)), card('Pieces to make', sumOf(out, 'pieces')), card('Late', count(out.filter((r) => r.late))), card('Not started', count(out.filter((r) => r.status === 'New')))],
    table: { columns: [col('due', 'Due', 'day'), col('when', 'When'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('customer', 'Customer'), col('product', 'Outfit', 'text', { image: 'image' }),
      col('size', 'Size'), col('pieces', 'Qty', 'number'), col('notes', 'Notes'), col('delivery', 'Delivery'), col('status', 'Stage', 'status')],
    rows: out, totals: { due: 'Total', pieces: sumOf(out, 'pieces') } },
  }
}

// 7. How the courier does: delivery time and returns, by city
async function courierPerformance(f) {
  const P = period(f)
  const rows = await run(`SELECT ${CITY} AS city, sh.stage,
      CASE WHEN sh.stage = 'Delivered' AND sh.booked_at IS NOT NULL THEN extract(epoch FROM (sh.status_at - sh.booked_at)) / 86400 END AS days
    FROM shipments sh JOIN orders o ON o.id = sh.order_id JOIN customers c ON c.id = o.customer_id
    WHERE sh.cancelled_at IS NULL AND (sh.booked_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN $1::date AND $2::date`, [P.from, P.to])
  const by = new Map()
  for (const r of rows) {
    const o = by.get(r.city) || { city: r.city, parcels: 0, delivered: 0, problems: 0, returned: 0, moving: 0, d: [] }
    o.parcels++
    if (r.stage === 'Delivered') { o.delivered++; if (r.days != null) o.d.push(Number(r.days)) } else if (r.stage === 'Returned') o.returned++
    else if (r.stage === 'Delivery problem') o.problems++; else o.moving++
    by.set(r.city, o)
  }
  const avg = (a) => (a.length ? r2(a.reduce((t, x) => t + x, 0) / a.length) : null)
  const out = [...by.values()].map((o) => ({ city: o.city, parcels: o.parcels, delivered: o.delivered, problems: o.problems, returned: o.returned, moving: o.moving,
    days: avg(o.d), returnRate: pct(o.returned, o.parcels) })).sort((a, b) => b.parcels - a.parcels)
  const allDays = [...by.values()].flatMap((o) => o.d)
  return {
    cards: [card('Parcels', rows.length), card('Delivered', sumOf(out, 'delivered'), 'number', undefined, `${pct(sumOf(out, 'delivered'), rows.length)}%`),
      card('Average days to deliver', avg(allDays) ?? 0, 'days'), card('Returned', sumOf(out, 'returned'), 'number', undefined, `${pct(sumOf(out, 'returned'), rows.length)}%`)],
    charts: [{ type: 'hbar', title: 'Average days to deliver, by city', x: 'city', format: 'number', data: out.filter((r) => r.days != null).slice(0, 15), series: [{ key: 'days', label: 'Days' }] }],
    table: { columns: [col('city', 'City'), col('parcels', 'Parcels', 'number'), col('delivered', 'Delivered', 'number'), col('days', 'Days to deliver', 'number'), col('problems', 'Delivery problem', 'number'),
      col('returned', 'Returned', 'number'), col('moving', 'On the way', 'number'), col('returnRate', 'Return rate', 'percent')],
    rows: out, totals: { city: 'Total', parcels: rows.length, delivered: sumOf(out, 'delivered'), days: avg(allDays), problems: sumOf(out, 'problems'), returned: sumOf(out, 'returned'), moving: sumOf(out, 'moving') } },
    notes: ['Parcels booked in the dates chosen. Days to deliver runs from booking to the courier\'s Delivered status.'],
  }
}

// 8. Cash on delivery: delivered, and whether the courier's payout has reached the bank
async function codTracker(f) {
  const P = period(f)
  const rows = await run(`SELECT o.id, o.order_number, c.id AS customer_id, c.name AS customer, sh.tracking_number, sh.cod_amount,
      (sh.status_at AT TIME ZONE 'Asia/Karachi')::date AS delivered_on, po.payment_id, po.status AS payout_status, (po.paid_at AT TIME ZONE 'Asia/Karachi')::date AS paid_on
    FROM shipments sh JOIN orders o ON o.id = sh.order_id JOIN customers c ON c.id = o.customer_id
    LEFT JOIN LATERAL (SELECT p.payment_id, p.status, p.paid_at FROM courier_payouts p WHERE p.courier = sh.courier
      AND p.shipments @> jsonb_build_array(jsonb_build_object('tracking', sh.tracking_number, 'type', 'Delivered')) ORDER BY p.paid_at DESC NULLS LAST LIMIT 1) po ON true
    WHERE sh.cancelled_at IS NULL AND sh.stage = 'Delivered' AND coalesce(sh.cod_amount, 0) > 0
      AND (sh.status_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN $1::date AND $2::date
    ORDER BY sh.status_at DESC`, [P.from, P.to])
  const today = pkToday()
  const out = rows.map((r) => {
    const paid = !!r.payment_id && /^paid$/i.test(r.payout_status || '')
    return { orderNumber: r.order_number, orderLink: orderLink(r), customer: r.customer, customerLink: customerLink(r), tracking: r.tracking_number, cod: num(r.cod_amount),
      delivered: iso(r.delivered_on), payout: r.payment_id ? `#${r.payment_id}` : '',
      state: paid ? 'Paid out' : r.payment_id ? `${r.payout_status || 'Processed'}, not in the bank yet` : 'Waiting for a payout',
      paidOn: paid ? iso(r.paid_on) : null, days: daysBetween(iso(r.delivered_on), paid && r.paid_on ? iso(r.paid_on) : today), paid }
  })
  const inBank = out.filter((r) => r.paid), waiting = out.filter((r) => !r.paid)
  return {
    cards: [card('COD delivered', sumOf(out, 'cod'), 'money', undefined, `${out.length} parcels`), card('In the bank', sumOf(inBank, 'cod'), 'money'),
      card('Still with the courier', sumOf(waiting, 'cod'), 'money', undefined, `${waiting.length} parcels`),
      card('Average days to cash', inBank.length ? r2(inBank.reduce((t, r) => t + r.days, 0) / inBank.length) : 0, 'days')],
    table: { columns: [col('delivered', 'Delivered', 'day'), col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('customer', 'Customer', 'text', { link: 'customerLink' }), col('tracking', 'Tracking'),
      col('cod', 'COD', 'money'), col('payout', 'Payout'), col('state', 'Where the cash is'), col('paidOn', 'Paid on', 'day'), col('days', 'Days', 'days')],
    rows: out, totals: { delivered: 'Total', cod: sumOf(out, 'cod') } },
    notes: ['Cash-on-delivery parcels the courier delivered in the dates chosen. Days run from delivery to the payout reaching the bank, or to today while waiting.'],
  }
}

// 9. Each customer's buying: orders, outfits, usual size, spend, discounts, last order
async function customerHistory(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT c.id AS customer_id, c.name AS customer, c.phone, initcap(lower(trim(coalesce(c.city, '')))) AS city,
      count(DISTINCT o.id)::int AS orders, sum(li.pieces)::int AS pieces, sum(o.amount_pkr) AS spent, sum(${ORDER_DISCOUNT}) AS discounts,
      min(o.order_date) AS first_order, max(o.order_date) AS last_order,
      (SELECT mode() WITHIN GROUP (ORDER BY i.size) FROM order_items i JOIN orders o2 ON o2.id = i.order_id
        WHERE o2.customer_id = c.id AND nullif(i.size, '') IS NOT NULL AND i.size NOT ILIKE 'custom%') AS usual_size
    FROM orders o JOIN customers c ON c.id = o.customer_id ${ORDER_LINES}
    WHERE ${saleWhere(f, q, P.from, P.to)}
    GROUP BY c.id, c.name, c.phone, c.city ORDER BY spent DESC`, q.params)
  const out = rows.map((r) => ({ customer: r.customer, customerLink: customerLink(r), phone: r.phone || '', city: r.city || '—', orders: r.orders, pieces: r.pieces,
    spent: num(r.spent), discounts: r2(r.discounts), average: r.orders ? r2(num(r.spent) / r.orders) : 0, size: r.usual_size || '—', first: iso(r.first_order), last: iso(r.last_order) }))
  const repeat = out.filter((r) => r.orders > 1).length
  return {
    cards: [card('Customers', out.length), card('Spent', sumOf(out, 'spent'), 'money'), card('Bought more than once', repeat, 'number', undefined, `${pct(repeat, out.length)}%`),
      card('Discounts received', sumOf(out, 'discounts'), 'money')],
    table: { columns: [col('customer', 'Customer', 'text', { link: 'customerLink' }), col('phone', 'Phone'), col('city', 'City'), col('orders', 'Orders', 'number'), col('pieces', 'Outfits', 'number'),
      col('spent', 'Spent', 'money'), col('average', 'Average order', 'money'), col('discounts', 'Discounts', 'money'), col('size', 'Usual size'), col('first', 'First order', 'day'), col('last', 'Last order', 'day')],
    rows: out, totals: { customer: 'Total', orders: sumOf(out, 'orders'), pieces: sumOf(out, 'pieces'), spent: sumOf(out, 'spent'), discounts: sumOf(out, 'discounts') } },
    notes: ['Sales in the dates chosen; the usual size is the size each customer orders most, from all their orders.'],
  }
}

// 10. Of each month's new customers, how many came back
async function repeatRate(f) {
  const P = period(f)
  const rows = await run(`WITH s AS (SELECT o.customer_id, o.order_date FROM orders o WHERE o.order_type = 'Sale' AND o.status NOT IN ('Cancelled','Returned')),
      firsts AS (SELECT customer_id, min(order_date) AS first FROM s GROUP BY customer_id)
    SELECT to_char(f.first, 'YYYY-MM') AS month, count(*)::int AS customers,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM s WHERE s.customer_id = f.customer_id AND s.order_date > f.first AND s.order_date <= f.first + 90))::int AS back90,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM s WHERE s.customer_id = f.customer_id AND s.order_date > f.first AND s.order_date <= f.first + 180))::int AS back180,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM s WHERE s.customer_id = f.customer_id AND s.order_date > f.first))::int AS back_ever,
      bool_and(f.first + 90 <= (now() AT TIME ZONE 'Asia/Karachi')::date) AS full90, bool_and(f.first + 180 <= (now() AT TIME ZONE 'Asia/Karachi')::date) AS full180
    FROM firsts f WHERE f.first BETWEEN $1::date AND $2::date GROUP BY 1 ORDER BY 1`, [P.from, P.to])
  const out = rows.map((r) => ({ at: r.month, customers: r.customers, back90: r.back90, rate90: pct(r.back90, r.customers), back180: r.back180, rate180: pct(r.back180, r.customers),
    backEver: r.back_ever, rateEver: pct(r.back_ever, r.customers), note: !r.full90 ? 'Too recent for 90 days' : !r.full180 ? 'Too recent for 180 days' : '' }))
  const n = sumOf(out, 'customers')
  return {
    cards: [card('New customers', n), card('Back within 90 days', pct(sumOf(out, 'back90'), n), 'percent'), card('Back within 180 days', pct(sumOf(out, 'back180'), n), 'percent'),
      card('Came back at all', pct(sumOf(out, 'backEver'), n), 'percent')],
    charts: [{ type: 'combo', title: 'New customers and how many came back', x: 'at', xFormat: 'month', format: 'number', data: out,
      series: [{ key: 'customers', label: 'New customers' }, { key: 'backEver', label: 'Came back' }, { key: 'rateEver', label: 'Came back %', line: true, axis: 'right' }] }],
    table: { columns: [col('at', 'First order in', 'month'), col('customers', 'New customers', 'number'), col('back90', 'Back in 90 days', 'number'), col('rate90', '%', 'percent'),
      col('back180', 'Back in 180 days', 'number'), col('rate180', '%', 'percent'), col('backEver', 'Came back at all', 'number'), col('rateEver', '%', 'percent'), col('note', 'Note')],
    rows: out, totals: { at: 'Total', customers: n, back90: sumOf(out, 'back90'), back180: sumOf(out, 'back180'), backEver: sumOf(out, 'backEver') } },
    notes: ['A customer is new in the month of their first sale. Recent months have not had 90 or 180 days yet to come back, so their rates will still rise.'],
  }
}

// 11. Designs that haven't sold in a while, and the stock sitting on them
async function slowMoving(f) {
  const days = [60, 90, 180, 365].includes(Number(f.days)) ? Number(f.days) : 90
  const rows = await run(`SELECT p.id, p.name, p.image_url, coalesce(col.name, 'Separates') AS collection, p.list_price_pkr,
      (SELECT max(o.order_date) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = p.id AND o.order_type = 'Sale' AND o.status NOT IN ('Cancelled','Returned')) AS last_sold,
      (SELECT coalesce(sum(i.quantity), 0) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE i.product_id = p.id AND o.order_type = 'Sale' AND o.status NOT IN ('Cancelled','Returned'))::int AS sold,
      (SELECT count(*) FROM stock_pieces s WHERE s.product_id = p.id AND s.kind = 'Stock' AND s.status = 'At Studio')::int AS stock,
      (SELECT count(*) FROM stock_pieces s WHERE s.product_id = p.id AND s.kind = 'Sample' AND s.status = 'At Studio')::int AS samples
    FROM products p LEFT JOIN collections col ON col.id = p.collection_id WHERE p.is_active AND p.collection_id IS NOT NULL`)
  const today = pkToday()
  const out = rows.map((r) => ({ product: r.name, image: r.image_url, collection: r.collection, price: num(r.list_price_pkr), lastSold: iso(r.last_sold),
    since: r.last_sold ? daysBetween(iso(r.last_sold), today) : null, sold: r.sold, stock: r.stock, samples: r.samples }))
    .filter((r) => r.since == null || r.since >= days).sort((a, b) => (b.since ?? 1e6) - (a.since ?? 1e6))
  return {
    subtitle: `Designs on the website with no sale in ${days} days or more`,
    cards: [card('Slow designs', out.length), card('Never sold', out.filter((r) => r.since == null).length), card('Studio stock on them', sumOf(out, 'stock'), 'number', undefined, 'pieces at the studio'),
      card('Stock value at actual price', r2(out.reduce((t, r) => t + r.stock * (r.price || 0), 0)), 'money')],
    table: { columns: [col('product', 'Design', 'text', { image: 'image' }), col('collection', 'Collection'), col('price', 'Actual price', 'money'), col('lastSold', 'Last sold', 'day'),
      col('since', 'Days since', 'days'), col('sold', 'Sold ever', 'number'), col('stock', 'Studio stock', 'number'), col('samples', 'Samples', 'number')],
    rows: out, totals: { product: 'Total', sold: sumOf(out, 'sold'), stock: sumOf(out, 'stock'), samples: sumOf(out, 'samples') } },
  }
}

// 12. Every shoot sample: size, where it is, and whether it has been sold
async function shootSamples(f) {
  const q = Q()
  const w = [`s.kind = 'Sample'`]
  if (f.stockStatus) w.push(`s.status = ${q.p(f.stockStatus)}`)
  const [rows, missing] = await Promise.all([
    run(`SELECT s.id, s.size, s.status, s.location_note, s.notes, s.damaged, p.name AS product, p.image_url, coalesce(col.name, 'Separates') AS collection,
        o.id AS order_id, o.order_number
      FROM stock_pieces s JOIN products p ON p.id = s.product_id LEFT JOIN collections col ON col.id = p.collection_id LEFT JOIN orders o ON o.id = s.order_id
      WHERE ${w.join(' AND ')} ORDER BY col.name NULLS LAST, p.name, s.size`, q.params),
    run(`SELECT count(*)::int AS n FROM products p WHERE p.is_active AND p.collection_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM stock_pieces s WHERE s.product_id = p.id AND s.kind = 'Sample')`),
  ])
  const out = rows.map((r) => ({ product: r.product, image: r.image_url, collection: r.collection, size: r.size, status: r.status, where: r.location_note || '',
    notes: [r.damaged ? 'Damaged' : '', r.notes].filter(Boolean).join(' · '), orderNumber: r.order_number || '', orderLink: r.order_id ? `/orders/${r.order_id}` : null }))
  return {
    cards: [card('Samples', out.length), card('At the studio', out.filter((r) => r.status === 'At Studio').length), card('Sold or gifted', out.filter((r) => ['Sold', 'Gifted'].includes(r.status)).length),
      card('Designs without a sample', missing[0]?.n || 0)],
    table: { columns: [col('product', 'Outfit', 'text', { image: 'image' }), col('collection', 'Collection'), col('size', 'Size'), col('status', 'Status', 'status'), col('where', 'Where'),
      col('orderNumber', 'Order', 'text', { link: 'orderLink' }), col('notes', 'Notes')],
    rows: out },
  }
}

async function itemRows(f, P) {
  const q = Q()
  const where = saleWhere(f, q, P.from, P.to)
  const extra = []
  if (f.collection) extra.push(`it.collection_id = ${q.p(Number(f.collection))}`)
  if (f.size) extra.push(`(${SIZE}) = ${q.p(f.size)}`)
  return { q, where, extra: extra.length ? `WHERE ${extra.join(' AND ')}` : '' }
}

async function salesByDesign(f) {
  const P = period(f)
  const { q, where, extra } = await itemRows(f, P)
  const rows = await run(`${ITEMS(where)} SELECT it.product_id, it.product, it.collection, max(it.image_url) AS image,
      sum(it.quantity)::int AS pieces, count(DISTINCT it.order_id)::int AS orders, sum(it.value) AS sales
    FROM it ${extra} GROUP BY it.product_id, it.product, it.collection ORDER BY sales DESC NULLS LAST, pieces DESC`, q.params)
  const total = sumOf(rows, 'sales')
  const out = rows.map((r) => ({ product: r.product, collection: r.collection, image: r.image, pieces: r.pieces, orders: r.orders,
    sales: r2(r.sales), average: r.pieces ? r2(num(r.sales) / r.pieces) : 0, share: pct(num(r.sales), total) }))
  // Orders with no items listed still count in sales: shown on their own so the total matches
  const t = !f.collection && !f.size ? await saleTotals(f, P.from, P.to) : null
  if (t && Math.abs(t.sales - total) >= 1) out.push({ product: 'Orders with no items listed', collection: '—', pieces: 0, orders: null, sales: r2(t.sales - total), average: 0, share: pct(t.sales - total, t.sales) })
  return {
    cards: [card('Designs sold', rows.length), card('Pieces', sumOf(rows, 'pieces')), card('Sales', sumOf(out, 'sales'), 'money'),
      card('Top design', rows[0]?.product || '—', 'text', undefined, rows[0] ? `${rows[0].pieces} pcs` : undefined)],
    charts: [{ type: 'hbar', title: 'Top 10 designs by sales', x: 'product', format: 'money', data: out.filter((r) => r.orders !== null).slice(0, 10), series: [{ key: 'sales', label: 'Sales' }] }],
    table: { columns: [col('product', 'Design', 'text', { image: 'image' }), col('collection', 'Collection'), col('pieces', 'Pieces', 'number'), col('orders', 'Orders', 'number'),
      col('sales', 'Sales', 'money'), col('average', 'Per piece', 'money'), col('share', 'Share', 'percent')],
    rows: out, totals: { product: 'Total', pieces: sumOf(out, 'pieces'), sales: sumOf(out, 'sales'), share: out.length ? 100 : 0 } },
  }
}

async function salesByCollection(f) {
  const P = period(f)
  const { q, where, extra } = await itemRows(f, P)
  const rows = await run(`${ITEMS(where)} SELECT it.collection, count(DISTINCT it.product_id)::int AS designs, sum(it.quantity)::int AS pieces,
      count(DISTINCT it.order_id)::int AS orders, sum(it.value) AS sales FROM it ${extra} GROUP BY it.collection ORDER BY sales DESC NULLS LAST`, q.params)
  const total = sumOf(rows, 'sales')
  const out = rows.map((r) => ({ collection: r.collection, designs: r.designs, pieces: r.pieces, orders: r.orders, sales: r2(r.sales), share: pct(num(r.sales), total) }))
  return {
    cards: [card('Collections', rows.length), card('Pieces', sumOf(rows, 'pieces')), card('Sales', total, 'money'), card('Best collection', out[0]?.collection || '—', 'text', undefined, out[0] ? `${out[0].share}% of sales` : undefined)],
    charts: [{ type: 'pie', title: 'Share of sales', x: 'collection', format: 'money', data: out, series: [{ key: 'sales', label: 'Sales' }] },
      { type: 'bar', title: 'Pieces by collection', x: 'collection', format: 'number', data: out, series: [{ key: 'pieces', label: 'Pieces' }] }],
    table: { columns: [col('collection', 'Collection'), col('designs', 'Designs', 'number'), col('pieces', 'Pieces', 'number'), col('orders', 'Orders', 'number'), col('sales', 'Sales', 'money'), col('share', 'Share', 'percent')],
      rows: out, totals: { collection: 'Total', pieces: sumOf(out, 'pieces'), sales: total, share: out.length ? 100 : 0 } },
  }
}

async function salesBySize(f) {
  const P = period(f)
  const { q, where, extra } = await itemRows(f, P)
  const rows = await run(`${ITEMS(where)} SELECT ${SIZE} AS size, sum(it.quantity)::int AS pieces, sum(it.value) AS sales FROM it ${extra} GROUP BY 1`, q.params)
  const rank = (s) => { const i = SIZE_ORDER.indexOf(s); return i < 0 ? (s === 'Not set' ? 99 : 50) : i }
  rows.sort((a, b) => rank(a.size) - rank(b.size) || a.size.localeCompare(b.size))
  const pieces = sumOf(rows, 'pieces')
  const out = rows.map((r) => ({ size: r.size, pieces: r.pieces, share: pct(r.pieces, pieces), sales: r2(r.sales) }))
  const top = [...out].sort((a, b) => b.pieces - a.pieces)[0]
  return {
    cards: [card('Pieces', pieces), card('Most ordered size', top?.size || '—', 'text', undefined, top ? `${top.share}% of pieces` : undefined),
      card('Custom sizes', out.find((r) => r.size === 'Custom')?.pieces || 0), card('Sales', sumOf(out, 'sales'), 'money')],
    charts: [{ type: 'bar', title: 'Pieces by size', x: 'size', format: 'number', data: out, series: [{ key: 'pieces', label: 'Pieces' }] },
      { type: 'pie', title: 'Share of pieces', x: 'size', format: 'number', data: out, series: [{ key: 'pieces', label: 'Pieces' }] }],
    table: { columns: [col('size', 'Size'), col('pieces', 'Pieces', 'number'), col('share', 'Share of pieces', 'percent'), col('sales', 'Sales', 'money')],
      rows: out, totals: { size: 'Total', pieces, share: out.length ? 100 : 0, sales: sumOf(out, 'sales') } },
  }
}

async function salesByChannel(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT coalesce(nullif(o.channel, ''), 'Other') AS channel, to_char(o.order_date, '${bucketFmt(P)}') AS at,
      count(*)::int AS orders, sum(o.amount_pkr) AS sales FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE ${saleWhere({ ...f, channel: null }, q, P.from, P.to)} GROUP BY 1, 2`, q.params)
  const names = [...new Set(rows.map((r) => r.channel))]
  const by = names.map((ch) => {
    const rs = rows.filter((r) => r.channel === ch)
    const orders = rs.reduce((s, r) => s + r.orders, 0), sales = r2(rs.reduce((s, r) => s + num(r.sales), 0))
    return { channel: ch, orders, sales, average: orders ? r2(sales / orders) : 0 }
  }).sort((a, b) => b.sales - a.sales)
  const total = sumOf(by, 'sales')
  by.forEach((r) => { r.share = pct(r.sales, total) })
  const trend = buckets(P).map((at) => Object.fromEntries([['at', at], ...names.map((ch) => [ch, r2(num(rows.find((r) => r.at === at && r.channel === ch)?.sales))])]))
  return {
    cards: [card('Channels', by.length), card('Sales', total, 'money'), card('Orders', sumOf(by, 'orders')), card('Top channel', by[0]?.channel || '—', 'text', undefined, by[0] ? `${by[0].share}% of sales` : undefined)],
    charts: [{ type: 'pie', title: 'Share of sales by channel', x: 'channel', format: 'money', data: by, series: [{ key: 'sales', label: 'Sales' }] },
      { type: 'stacked', title: 'Sales by channel over time', x: 'at', xFormat: P.byDay ? 'day' : 'month', format: 'money', data: trend, series: names.map((n) => ({ key: n, label: n })) }],
    table: { columns: [col('channel', 'Channel'), col('orders', 'Orders', 'number'), col('sales', 'Sales', 'money'), col('average', 'Average order', 'money'), col('share', 'Share', 'percent')],
      rows: by, totals: { channel: 'Total', orders: sumOf(by, 'orders'), sales: total, share: by.length ? 100 : 0 } },
  }
}

async function salesByCity(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT ${CITY} AS city, count(*)::int AS orders, count(DISTINCT o.customer_id)::int AS customers, sum(o.amount_pkr) AS sales,
      count(*) FILTER (WHERE o.tracking_number IS NOT NULL)::int AS couriered
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${saleWhere({ ...f, city: null }, q, P.from, P.to)} GROUP BY 1 ORDER BY sales DESC`, q.params)
  const total = sumOf(rows, 'sales')
  const out = rows.map((r) => ({ city: r.city, orders: r.orders, customers: r.customers, couriered: r.couriered, sales: r2(r.sales), share: pct(num(r.sales), total) }))
  return {
    cards: [card('Cities', out.filter((r) => r.city !== 'Not Recorded').length), card('Sales', total, 'money'), card('Orders', sumOf(out, 'orders')), card('Top city', out[0]?.city || '—', 'text', undefined, out[0] ? `${out[0].share}% of sales` : undefined)],
    charts: [{ type: 'hbar', title: 'Top 15 cities by sales', x: 'city', format: 'money', data: out.slice(0, 15), series: [{ key: 'sales', label: 'Sales' }] }],
    table: { columns: [col('city', 'City'), col('orders', 'Orders', 'number'), col('customers', 'Customers', 'number'), col('couriered', 'Sent by courier', 'number'), col('sales', 'Sales', 'money'), col('share', 'Share', 'percent')],
      rows: out, totals: { city: 'Total', orders: sumOf(out, 'orders'), sales: total, share: out.length ? 100 : 0 } },
  }
}

async function prGifts(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT o.order_number, o.order_date::text AS date, coalesce(nullif(o.pr_handle, ''), c.name) AS handle, c.name AS customer,
      string_agg(coalesce(p.name, i.description), ', ' ORDER BY i.id) AS outfits, coalesce(sum(i.quantity * i.unit_price_pkr), 0) AS value,
      to_char(o.order_date, 'YYYY-MM') AS month
    FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.id = i.product_id
    WHERE o.order_type <> 'Sale' AND o.status NOT IN ('Cancelled','Returned') AND o.order_date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date
    GROUP BY o.id, c.name ORDER BY o.order_date DESC`, q.params)
  const out = rows.map((r) => ({ date: r.date, order: r.order_number, handle: r.handle, customer: r.customer, outfits: r.outfits || '—', value: r2(r.value), month: r.month }))
  const monthly = months(P.from, P.to).map((m) => ({ at: m, value: sumOf(out.filter((r) => r.month === m), 'value'), gifts: out.filter((r) => r.month === m).length }))
  return {
    cards: [card('Gifts sent', out.length), card('Value given (at price)', sumOf(out, 'value'), 'money'), card('Influencers', new Set(out.map((r) => r.handle)).size)],
    charts: [{ type: 'bar', title: 'Gift value by month', x: 'at', xFormat: 'month', format: 'money', data: monthly, series: [{ key: 'value', label: 'Value' }] }],
    table: { columns: [col('date', 'Date', 'date'), col('order', 'Order'), col('handle', 'Influencer'), col('outfits', 'Outfits'), col('value', 'Value', 'money')],
      rows: out, totals: { date: 'Total', value: sumOf(out, 'value') } },
    notes: ['Gifts are valued at the outfits\' selling prices and are never counted as sales.'],
  }
}

async function cancellations(f) {
  const P = period(f)
  const q = Q()
  const w = [`o.status IN ('Cancelled','Returned')`, `coalesce(o.status_changed_on, o.order_date) BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date`]
  if (f.channel) w.push(`o.channel = ${q.p(f.channel)}`)
  const rows = await run(`SELECT o.order_number, c.name AS customer, o.channel, o.status, o.order_date::text AS ordered,
      coalesce(o.status_changed_on, o.order_date)::text AS changed, o.amount_pkr AS value,
      coalesce((SELECT sum(cp.amount) FROM customer_payments cp WHERE cp.order_id = o.id), 0) AS held,
      to_char(coalesce(o.status_changed_on, o.order_date), 'YYYY-MM') AS month
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${w.join(' AND ')} ORDER BY 6 DESC`, q.params)
  const q2 = Q()
  const [{ n }] = await run(`SELECT count(*)::int AS n FROM orders o WHERE o.order_type = 'Sale' AND o.order_date BETWEEN ${q2.p(P.from)}::date AND ${q2.p(P.to)}::date${f.channel ? ` AND o.channel = ${q2.p(f.channel)}` : ''}`, q2.params)
  const out = rows.map((r) => ({ changed: r.changed, order: r.order_number, customer: r.customer, channel: r.channel, status: r.status, ordered: r.ordered, value: r2(r.value), held: r2(r.held),
    settlement: num(r.held) > 0 ? 'Money still held: refund or keep' : 'Nothing held', month: r.month }))
  const cancelled = out.filter((r) => r.status === 'Cancelled'), returned = out.filter((r) => r.status === 'Returned')
  const monthly = months(P.from, P.to).map((m) => ({ at: m, Cancelled: cancelled.filter((r) => r.month === m).length, Returned: returned.filter((r) => r.month === m).length }))
  return {
    cards: [card('Cancelled', cancelled.length, 'number', undefined, `PKR ${Math.round(sumOf(cancelled, 'value')).toLocaleString()}`),
      card('Returned', returned.length, 'number', undefined, `PKR ${Math.round(sumOf(returned, 'value')).toLocaleString()}`),
      card('Rate', pct(out.length, n), 'percent', undefined, `of ${n} orders placed in these dates`), card('Money still held', sumOf(out, 'held'), 'money')],
    charts: [{ type: 'stacked', title: 'Cancellations and returns by month', x: 'at', xFormat: 'month', format: 'number', data: monthly, series: [{ key: 'Cancelled', label: 'Cancelled' }, { key: 'Returned', label: 'Returned' }] }],
    table: { columns: [col('changed', 'Date', 'date'), col('order', 'Order'), col('customer', 'Customer'), col('channel', 'Channel'), col('status', 'Status', 'status'), col('value', 'Order value', 'money'), col('held', 'Paid and not refunded', 'money'), col('settlement', 'What to do')],
      rows: out, totals: { changed: 'Total', value: sumOf(out, 'value'), held: sumOf(out, 'held') } },
  }
}

// ── 2. Orders and production ─────────────────────────────────────────────
// When an order was finished: the first time it went Out for Delivery or Paid (from its history), or was booked with Trax
const COMPLETED = `
  WITH done AS (
    SELECT o.id, o.order_number, c.name AS customer, o.order_date, o.delivery_date, o.channel,
      least(
        (SELECT min((a.at AT TIME ZONE 'Asia/Karachi')::date) FROM audit_log a WHERE a.entity = 'order' AND a.entity_id = o.id::text
          AND a.action = 'order.update' AND a.changes->>'status' IN ('Out for Delivery', 'Paid')),
        (SELECT min((sh.booked_at AT TIME ZONE 'Asia/Karachi')::date) FROM shipments sh WHERE sh.order_id = o.id)
      ) AS completed
    FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.order_type = 'Sale' AND o.status NOT IN ('Cancelled', 'Returned'))`

async function turnaround(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`${COMPLETED} SELECT order_number, customer, channel, order_date::text AS ordered, completed::text AS completed, delivery_date::text AS due,
      (completed - order_date) AS days FROM done WHERE completed BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date
      ${f.channel ? `AND channel = ${q.p(f.channel)}` : ''} ORDER BY completed DESC`, q.params)
  const days = rows.map((r) => Number(r.days)).filter((d) => d >= 0).sort((a, b) => a - b)
  const median = days.length ? days[Math.floor(days.length / 2)] : 0
  const bins = [['0–7 days', 0, 7], ['8–14 days', 8, 14], ['15–21 days', 15, 21], ['22–30 days', 22, 30], ['31–45 days', 31, 45], ['46+ days', 46, 1e9]]
  return {
    cards: [card('Orders finished', rows.length), card('Average', days.length ? r2(days.reduce((s, d) => s + d, 0) / days.length) : 0, 'days'), card('Median', median, 'days'), card('Longest', days.at(-1) || 0, 'days')],
    charts: [{ type: 'bar', title: 'How long orders took (order to dispatch)', x: 'range', format: 'number', data: bins.map(([range, a, b]) => ({ range, orders: days.filter((d) => d >= a && d <= b).length })), series: [{ key: 'orders', label: 'Orders' }] }],
    table: { columns: [col('order', 'Order'), col('customer', 'Customer'), col('ordered', 'Ordered', 'date'), col('completed', 'Dispatched', 'date'), col('days', 'Days', 'number'), col('due', 'Due', 'date')],
      rows: rows.map((r) => ({ order: r.order_number, customer: r.customer, ordered: r.ordered, completed: r.completed, days: Number(r.days), due: r.due })) },
    notes: ['Dispatched = the first time the order went Out for Delivery or Paid, or was booked with Trax. Orders brought in from older records have no history and are left out.'],
  }
}

async function onTime(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`${COMPLETED} SELECT order_number, customer, order_date::text AS ordered, completed::text AS completed, delivery_date::text AS due,
      (completed - delivery_date) AS late, to_char(completed, 'YYYY-MM') AS month FROM done
      WHERE delivery_date IS NOT NULL AND completed BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date ${f.channel ? `AND channel = ${q.p(f.channel)}` : ''} ORDER BY late DESC`, q.params)
  const late = rows.filter((r) => Number(r.late) > 0)
  const monthly = months(P.from, P.to).map((m) => { const rs = rows.filter((r) => r.month === m); return { at: m, onTime: rs.length ? pct(rs.length - rs.filter((r) => Number(r.late) > 0).length, rs.length) : null } })
  return {
    cards: [card('On time', pct(rows.length - late.length, rows.length), 'percent', undefined, `${rows.length - late.length} of ${rows.length} orders`), card('Late', late.length),
      card('Average days late', late.length ? r2(late.reduce((s, r) => s + Number(r.late), 0) / late.length) : 0, 'days')],
    charts: [{ type: 'line', title: 'Orders dispatched on or before their due date', x: 'at', xFormat: 'month', format: 'percent', data: monthly, series: [{ key: 'onTime', label: 'On time %' }] }],
    table: { columns: [col('order', 'Order'), col('customer', 'Customer'), col('due', 'Due', 'date'), col('completed', 'Dispatched', 'date'), col('late', 'Days late', 'number')],
      rows: late.map((r) => ({ order: r.order_number, customer: r.customer, due: r.due, completed: r.completed, late: Number(r.late) })) },
    notes: ['The table lists the late orders. Orders without a due date are left out.'],
  }
}

async function workload(f) {
  const today = pkToday()
  const q = Q()
  const rows = await run(`SELECT o.order_number, c.name AS customer, o.status, o.delivery_date::text AS due, (o.delivery_date - ${q.p(today)}::date) AS days_left,
      string_agg(coalesce(p.name, i.description) || coalesce(' (' || i.size || ')', ''), ', ' ORDER BY i.id) AS outfits
    FROM orders o JOIN customers c ON c.id = o.customer_id LEFT JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.id = i.product_id
    WHERE o.status IN ('New', 'In Tailoring', 'Ready') ${f.status ? `AND o.status = ${q.p(f.status)}` : ''}
    GROUP BY o.id, c.name ORDER BY o.delivery_date NULLS LAST, o.order_number`, q.params)
  const weekOf = (d) => (d == null ? 'No due date' : d < 0 ? 'Overdue' : d <= 6 ? 'This week' : d <= 13 ? 'Next week' : d <= 27 ? 'In 3–4 weeks' : 'Later')
  const groups = ['Overdue', 'This week', 'Next week', 'In 3–4 weeks', 'Later', 'No due date']
  const out = rows.map((r) => ({ due: r.due, order: r.order_number, customer: r.customer, status: r.status, outfits: r.outfits || '—', daysLeft: r.days_left == null ? null : Number(r.days_left), when: weekOf(r.days_left == null ? null : Number(r.days_left)) }))
  return {
    cards: [card('Open orders', out.length), card('Overdue', out.filter((r) => r.when === 'Overdue').length), card('Due this week', out.filter((r) => r.when === 'This week').length), card('In tailoring', out.filter((r) => r.status === 'In Tailoring').length)],
    charts: [{ type: 'stacked', title: 'Open orders by when they are due', x: 'when', format: 'number',
      data: groups.map((g) => ({ when: g, New: out.filter((r) => r.when === g && r.status === 'New').length, 'In Tailoring': out.filter((r) => r.when === g && r.status === 'In Tailoring').length, Ready: out.filter((r) => r.when === g && r.status === 'Ready').length })),
      series: [{ key: 'New', label: 'New' }, { key: 'In Tailoring', label: 'In Tailoring' }, { key: 'Ready', label: 'Ready' }] }],
    table: { columns: [col('due', 'Due', 'date'), col('order', 'Order'), col('customer', 'Customer'), col('status', 'Stage', 'status'), col('outfits', 'Outfits'), col('daysLeft', 'Days left', 'number')], rows: out },
    notes: ['Today\'s open work; the date filter does not apply.'],
  }
}

// ── 3. Payments and receivables ──────────────────────────────────────────
const METHODS = { bank: 'Bank Alfalah', cash: 'Cash', trax_cod: 'Trax COD', director_omer: 'Paid to Omer', director_usman: 'Paid to Usman' }

// Reseller payments (Resellers › Statements) count as money received: the PKR credited to the bank, under their own
// "Paid by", with the statement month in the Order column. Only for logins that may see reseller money.
const RESELLER_METHOD = { id: 'reseller', name: 'Reseller transfer' }

async function moneyReceived(f, user) {
  const P = period(f)
  const q = Q()
  const customerRows = f.method === RESELLER_METHOD.id ? [] : await run(`SELECT cp.paid_on::text AS date, o.order_number, c.name AS customer, cp.method, coalesce(cp.reference, '') AS reference, cp.amount,
      to_char(cp.paid_on, '${bucketFmt(P)}') AS at
    FROM customer_payments cp JOIN orders o ON o.id = cp.order_id JOIN customers c ON c.id = o.customer_id
    WHERE cp.paid_on BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date ${f.method ? `AND cp.method = ${q.p(f.method)}` : ''} ORDER BY cp.paid_on DESC, cp.id DESC`, q.params)
  const withResellers = can(user, 'fc:money') && (!f.method || f.method === RESELLER_METHOD.id)
  const resellerRows = withResellers ? await run(`SELECT rp.paid_on::text AS date, r.name AS reseller, to_char(rp.period, 'Mon YYYY') AS period, coalesce(rp.reference, '') AS reference,
      rp.amount_pkr, rp.amount, rp.currency, to_char(rp.paid_on, '${bucketFmt(P)}') AS at
    FROM reseller_payments rp JOIN resellers r ON r.id = rp.reseller_id
    WHERE rp.paid_on BETWEEN $1::date AND $2::date ORDER BY rp.paid_on DESC, rp.id DESC`, [P.from, P.to]) : []
  const statement = (month) => (month ? `Statement ${month}` : 'Reseller payment')
  // A payment in another currency without its PKR amount can't be added up: listed in the notes instead
  const noPkr = resellerRows.filter((r) => r.amount_pkr == null && r.currency !== 'PKR')
  const out = [
    ...customerRows.map((r) => ({ date: r.date, order: r.order_number, customer: r.customer, method: METHODS[r.method] || r.method, reference: r.reference, amount: r2(r.amount), at: r.at })),
    ...resellerRows.filter((r) => !noPkr.includes(r)).map((r) => ({ date: r.date, order: statement(r.period), customer: r.reseller, method: RESELLER_METHOD.name, reference: r.reference,
      amount: r2(r.amount_pkr ?? r.amount), at: r.at })),
  ].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  const ins = out.filter((r) => r.amount > 0), refunds = out.filter((r) => r.amount < 0)
  const methods = [...new Set(out.map((r) => r.method))]
  const fromResellers = sumOf(ins.filter((r) => r.method === RESELLER_METHOD.name), 'amount')
  return {
    cards: [card('Received', sumOf(ins, 'amount'), 'money', undefined, fromResellers ? `incl. PKR ${Math.round(fromResellers).toLocaleString('en-PK')} from resellers` : undefined),
      card('Refunded', -sumOf(refunds, 'amount'), 'money'), card('Net', sumOf(out, 'amount'), 'money'), card('Payments', ins.length)],
    charts: [{ type: 'pie', title: 'By how it was paid', x: 'method', format: 'money', data: methods.map((m) => ({ method: m, amount: sumOf(ins.filter((r) => r.method === m), 'amount') })), series: [{ key: 'amount', label: 'Received' }] },
      { type: 'stacked', title: 'Money received over time', x: 'at', xFormat: P.byDay ? 'day' : 'month', format: 'money', data: buckets(P).map((at) => Object.fromEntries([['at', at], ...methods.map((m) => [m, sumOf(ins.filter((r) => r.at === at && r.method === m), 'amount')])])), series: methods.map((m) => ({ key: m, label: m })) }],
    table: { columns: [col('date', 'Date', 'date'), col('order', 'Order'), col('customer', 'Customer'), col('method', 'Method'), col('reference', 'Reference'), col('amount', 'Amount', 'money')],
      rows: out, totals: { date: 'Total', amount: sumOf(out, 'amount') } },
    notes: [
      ...(withResellers ? ['Reseller transfers are the PKR credited to the bank for a reseller statement (Resellers › Statements); the Order column shows the statement month.'] : []),
      ...noPkr.map((r) => `${r.reseller} paid ${r.currency} ${r2(r.amount).toLocaleString('en-PK')} on ${r.date} with no PKR amount recorded, so it is not in the totals. Add the PKR credited on the statement.`),
    ],
  }
}

async function outstanding(f) {
  const today = pkToday()
  const q = Q()
  const rows = await run(`SELECT c.name AS customer, c.phone, o.order_number, o.order_date::text AS ordered, o.delivery_date::text AS due, o.status, o.channel,
      o.amount_pkr AS total, o.advance_paid_pkr AS paid, o.balance_due_pkr AS balance, (${q.p(today)}::date - o.order_date) AS age
    FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.status NOT IN ('Cancelled', 'Returned') AND o.order_type = 'Sale' AND o.balance_due_pkr > 0 ${f.channel ? `AND o.channel = ${q.p(f.channel)}` : ''}
    ORDER BY o.balance_due_pkr DESC`, q.params)
  const out = rows.map((r) => ({ customer: r.customer, phone: r.phone || '', order: r.order_number, ordered: r.ordered, due: r.due, status: r.status, total: r2(r.total), paid: r2(r.paid), balance: r2(r.balance), age: Number(r.age) }))
  const bins = [['0–30 days', 0, 30], ['31–60 days', 31, 60], ['61–90 days', 61, 90], ['Over 90 days', 91, 1e9]]
  return {
    cards: [card('Outstanding', sumOf(out, 'balance'), 'money'), card('Orders', out.length), card('Customers', new Set(out.map((r) => r.customer)).size), card('Over 60 days', sumOf(out.filter((r) => r.age > 60), 'balance'), 'money')],
    charts: [{ type: 'bar', title: 'Balance by age (since the order date)', x: 'range', format: 'money', data: bins.map(([range, a, b]) => ({ range, balance: sumOf(out.filter((r) => r.age >= a && r.age <= b), 'balance') })), series: [{ key: 'balance', label: 'Balance' }] }],
    table: { columns: [col('customer', 'Customer'), col('phone', 'Phone'), col('order', 'Order'), col('ordered', 'Ordered', 'date'), col('status', 'Status', 'status'), col('total', 'Total', 'money'), col('paid', 'Paid', 'money'), col('balance', 'Balance', 'money'), col('age', 'Days', 'number')],
      rows: out, totals: { customer: 'Total', total: sumOf(out, 'total'), paid: sumOf(out, 'paid'), balance: sumOf(out, 'balance') } },
    notes: ['Balances as of today; the date filter does not apply.'],
  }
}

async function courier(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT o.order_number, c.name AS customer, ${CITY} AS city, sh.tracking_number, cr.name AS courier,
      coalesce((sh.booked_at AT TIME ZONE 'Asia/Karachi')::date, o.order_date)::text AS booked, coalesce(sh.status, 'Booked') AS status, sh.stage,
      sh.booked_weight AS booked_kg, sh.courier_weight AS courier_kg, coalesce((sh.charges->>'total')::numeric, 0) AS charges, o.balance_due_pkr,
      coalesce((SELECT sum(l.collection) FROM fin_courier_settlement_lines l JOIN fin_courier_settlements s ON s.id = l.settlement_id AND s.status = 'Posted' WHERE l.order_id = o.id), 0) AS collected,
      coalesce((SELECT sum(l.net) FROM fin_courier_settlement_lines l JOIN fin_courier_settlements s ON s.id = l.settlement_id AND s.status = 'Posted' WHERE l.order_id = o.id), 0) AS settled,
      to_char(coalesce((sh.booked_at AT TIME ZONE 'Asia/Karachi')::date, o.order_date), 'YYYY-MM') AS month
    FROM shipments sh JOIN orders o ON o.id = sh.order_id JOIN customers c ON c.id = o.customer_id JOIN couriers cr ON cr.code = sh.courier
    WHERE sh.cancelled_at IS NULL AND coalesce((sh.booked_at AT TIME ZONE 'Asia/Karachi')::date, o.order_date) BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date
    ORDER BY 5 DESC`, q.params)
  // The connector's stage, in this report's four
  const stage = (s) => ({ Returned: 'Returned', Cancelled: 'Returned', Delivered: 'Delivered', 'Awaiting pickup': 'Booked', 'Not tracked': 'Booked' }[s] || 'On the way')
  const out = rows.map((r) => ({ booked: r.booked, order: r.order_number, customer: r.customer, city: r.city, courier: r.courier, tracking: r.tracking_number, status: r.status, stage: stage(r.stage),
    bookedKg: r.booked_kg == null ? null : Number(r.booked_kg), courierKg: r.courier_kg == null ? null : Number(r.courier_kg), charges: r2(r.charges), collected: r2(r.collected), settled: r2(r.settled), month: r.month }))
  const stages = ['Booked', 'On the way', 'Delivered', 'Returned']
  return {
    cards: [card('Parcels', out.length), card('Delivered', pct(out.filter((r) => r.stage === 'Delivered').length, out.length), 'percent', undefined, `${out.filter((r) => r.stage === 'Delivered').length} parcels`),
      card('Courier charges', sumOf(out, 'charges'), 'money', undefined, 'as the couriers report them'), card('Paid out by couriers', sumOf(out, 'settled'), 'money', undefined, 'from imported invoices')],
    charts: [{ type: 'pie', title: 'Where parcels are', x: 'stage', format: 'number', data: stages.map((s) => ({ stage: s, parcels: out.filter((r) => r.stage === s).length })).filter((r) => r.parcels), series: [{ key: 'parcels', label: 'Parcels' }] },
      { type: 'bar', title: 'Courier charges by month', x: 'at', xFormat: 'month', format: 'money', data: months(P.from, P.to).map((m) => ({ at: m, charges: sumOf(out.filter((r) => r.month === m), 'charges') })), series: [{ key: 'charges', label: 'Charges' }] }],
    table: { columns: [col('booked', 'Booked', 'date'), col('order', 'Order'), col('customer', 'Customer'), col('city', 'City'), col('courier', 'Courier'), col('tracking', 'Tracking'), col('stage', 'Stage', 'status'),
      col('bookedKg', 'Booked kg', 'number'), col('courierKg', 'Courier kg', 'number'), col('charges', 'Charges', 'money'), col('collected', 'COD collected', 'money'), col('settled', 'Paid out', 'money')],
      rows: out, totals: { booked: 'Total', charges: sumOf(out, 'charges'), collected: sumOf(out, 'collected'), settled: sumOf(out, 'settled') } },
    notes: ['Charges show once the courier has weighed the parcel. COD collected and paid out come from courier invoices imported in Finance.'],
  }
}

// ── 4. Revenue, profit and expenses (from the ledger) ────────────────────
const LEDGER = (q, from, to) => `FROM fin_lines l JOIN fin_entries e ON e.id = l.entry_id AND e.status <> 'Draft' AND e.entry_type NOT IN ('CL', 'OB')
  JOIN fin_accounts a ON a.id = l.account_id WHERE e.entry_date BETWEEN ${q.p(from)}::date AND ${q.p(to)}::date`

async function profitByMonth(f) {
  const P = period(f)
  // One query for every month, each month then grouped by the books' own profit-or-loss rules (plFrom), so
  // every figure matches Finance › Reports › Profit or loss for that month
  const { plFrom } = await import('./finance/reports.js')
  const { toPaisa, fromPaisa } = await import('./finance/money.js')
  const q = Q()
  const rows = await run(`SELECT a.id, a.code, a.name, a.type, a.is_contra, a.fs_line, a.system_key, a.is_current, a.cash_flow_class,
      to_char(m.eff, 'YYYY-MM') AS month, sum(l.debit) AS xd, sum(l.credit) AS xc
    FROM fin_lines l JOIN (SELECT *, (entry_date - CASE WHEN entry_type = 'OB' THEN 1 ELSE 0 END) AS eff FROM fin_entries) m
      ON m.id = l.entry_id AND m.status <> 'Draft' AND m.entry_type <> 'CL'
    JOIN fin_accounts a ON a.id = l.account_id
    WHERE a.type IN ('income', 'cogs', 'expense', 'tax') AND m.eff BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date
    GROUP BY a.id, 10`, q.params)
  const money = (p) => num(fromPaisa(p))
  const out = months(P.from, P.to).map((m) => {
    const pl = plFrom(rows.filter((r) => r.month === m).map((r) => ({ ...r, xd: toPaisa(r.xd), xc: toPaisa(r.xc) })))
    const revenue = money(pl.revenue), cost = money(pl.cogs), gross = money(pl.gross), operating = money(pl.operating), profit = money(pl.profit)
    return { at: m, revenue, cost, gross, grossPct: pct(gross, revenue), expenses: r2(gross - operating), other: r2(operating - profit), profit, profitPct: pct(profit, revenue) }
  })
  const T = { revenue: sumOf(out, 'revenue'), cost: sumOf(out, 'cost'), gross: sumOf(out, 'gross'), expenses: sumOf(out, 'expenses'), other: sumOf(out, 'other'), profit: sumOf(out, 'profit') }
  return {
    cards: [card('Revenue', T.revenue, 'money'), card('Gross profit', T.gross, 'money', undefined, `${pct(T.gross, T.revenue)}% margin`), card('Operating expenses', T.expenses, 'money'), card('Net profit', T.profit, 'money', undefined, `${pct(T.profit, T.revenue)}% of revenue`)],
    charts: [{ type: 'combo', title: 'Revenue, costs and profit by month', x: 'at', xFormat: 'month', format: 'money', data: out,
      series: [{ key: 'revenue', label: 'Revenue' }, { key: 'cost', label: 'Cost of sales' }, { key: 'expenses', label: 'Operating expenses' }, { key: 'profit', label: 'Net profit', line: true }] }],
    table: { columns: [col('at', 'Month', 'month'), col('revenue', 'Revenue', 'money'), col('cost', 'Cost of sales', 'money'), col('gross', 'Gross profit', 'money'), col('grossPct', 'Gross %', 'percent'),
      col('expenses', 'Operating expenses', 'money'), col('other', 'Other income, finance and tax (net cost)', 'money'), col('profit', 'Net profit', 'money'), col('profitPct', 'Net %', 'percent')],
      rows: out.filter((r) => r.revenue || r.cost || r.expenses || r.other), totals: { at: 'Total', ...T, grossPct: pct(T.gross, T.revenue), profitPct: pct(T.profit, T.revenue) } },
    notes: ["Each month follows the books' profit or loss, the same as Finance › Reports › Profit or loss. A negative figure in the other column is net other income (for example an exchange gain)."],
  }
}

async function margins(f) {
  const P = period(f)
  const { profitReport } = await import('./finance/costing.js')
  const r = await profitReport({ from: P.from, to: P.to })
  const m = (x) => num(x)
  const designs = r.designs.map((d) => ({ product: d.name, collection: d.collection || '—', units: d.units, revenue: m(d.revenue), cost: m(d.cost), selling: m(d.selling),
    contribution: m(d.contribution), margin: pct(m(d.contribution), m(d.revenue)), missing: d.missingCost ? `${d.missingCost} without a cost card` : '' }))
  const colls = r.collections.map((c) => ({ collection: c.collection, revenue: m(c.revenue), contribution: m(c.contribution), margin: pct(m(c.contribution), m(c.revenue)) }))
  const T = { revenue: sumOf(designs, 'revenue'), cost: sumOf(designs, 'cost'), selling: sumOf(designs, 'selling'), contribution: sumOf(designs, 'contribution') }
  return {
    cards: [card('Revenue', T.revenue, 'money'), card('Making cost', T.cost, 'money'), card('Contribution', T.contribution, 'money'), card('Margin', pct(T.contribution, T.revenue), 'percent')],
    charts: [{ type: 'bar', title: 'Margin by collection', x: 'collection', format: 'percent', data: colls, series: [{ key: 'margin', label: 'Margin %' }] }],
    table: { columns: [col('product', 'Design'), col('collection', 'Collection'), col('units', 'Pieces', 'number'), col('revenue', 'Revenue', 'money'), col('cost', 'Making cost', 'money'),
      col('selling', 'Courier and commission', 'money'), col('contribution', 'Contribution', 'money'), col('margin', 'Margin', 'percent'), col('missing', 'Note')],
      rows: designs, totals: { product: 'Total', units: sumOf(designs, 'units'), ...T, margin: pct(T.contribution, T.revenue) } },
    notes: ['Revenue from the books; making cost from each design\'s active cost card, the same as Finance › Costing.'],
  }
}

async function expensesByCategory(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT a.code, a.name, a.type, to_char(e.entry_date, 'YYYY-MM') AS month, sum(l.debit - l.credit) AS amount ${LEDGER(q, P.from, P.to)} AND a.type IN ('expense','cogs') GROUP BY 1, 2, 3, 4`, q.params)
  const q2 = Q()
  const prev = await run(`SELECT a.code, sum(l.debit - l.credit) AS amount ${LEDGER(q2, P.prevFrom, P.prevTo)} AND a.type IN ('expense','cogs') GROUP BY 1`, q2.params)
  const cats = new Map()
  for (const r of rows) { const c = cats.get(r.code) || { category: `${r.code} ${r.name}`, name: r.name, type: r.type === 'cogs' ? 'Cost of sales' : 'Expense', amount: 0 }; c.amount += num(r.amount); cats.set(r.code, c) }
  const out = [...cats.entries()].map(([code, c]) => ({ ...c, amount: r2(c.amount), prev: r2(num(prev.find((p) => p.code === code)?.amount)) })).filter((c) => c.amount || c.prev).sort((a, b) => b.amount - a.amount)
  const total = sumOf(out, 'amount')
  out.forEach((c) => { c.share = pct(c.amount, total); c.change = c.prev ? pct(c.amount - c.prev, c.prev) : null })
  const top = out.slice(0, 6).map((c) => c.name)
  const monthly = months(P.from, P.to).map((m) => {
    const o = { at: m }
    for (const r of rows.filter((x) => x.month === m)) { const k = top.includes(r.name) ? r.name : 'Other'; o[k] = r2((o[k] || 0) + num(r.amount)) }
    return o
  })
  return {
    cards: [card('Total spent', total, 'money', sumOf(out, 'prev')), card('Cost of sales', sumOf(out.filter((c) => c.type === 'Cost of sales'), 'amount'), 'money'),
      card('Expenses', sumOf(out.filter((c) => c.type === 'Expense'), 'amount'), 'money'), card('Biggest', out[0]?.name || '—', 'text', undefined, out[0] ? `${out[0].share}%` : undefined)],
    charts: [{ type: 'pie', title: 'Where the money went', x: 'name', format: 'money', data: out.slice(0, 8), series: [{ key: 'amount', label: 'Spent' }] },
      { type: 'stacked', title: 'Spending by month', x: 'at', xFormat: 'month', format: 'money', data: monthly, series: [...top, ...(out.length > 6 ? ['Other'] : [])].map((k) => ({ key: k, label: k })) }],
    table: { columns: [col('category', 'Category'), col('type', 'Type'), col('amount', 'Amount', 'money'), col('share', 'Share', 'percent'), col('prev', 'Period before', 'money'), col('change', 'Change', 'percent')],
      rows: out, totals: { category: 'Total', amount: total, share: out.length ? 100 : 0, prev: sumOf(out, 'prev') } },
    notes: ['From posted entries in the books: cost of sales and expense accounts.'],
  }
}

async function expenseDetail(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT x.expense_date::text AS date, coalesce(s.name, '—') AS supplier, a.code || ' ' || a.name AS category, coalesce(x.description, '') AS description,
      coalesce(x.reference, '') AS reference, x.paid_from, x.amount, coalesce(x.tax_amount, 0) AS tax, x.status, x.paid_on::text AS paid_on
    FROM fin_expenses x JOIN fin_accounts a ON a.id = x.account_id LEFT JOIN fin_suppliers s ON s.id = x.supplier_id
    WHERE x.status <> 'Draft' AND x.status <> 'Void' AND x.expense_date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date
    ${f.supplier ? `AND x.supplier_id = ${q.p(Number(f.supplier))}` : ''} ORDER BY x.expense_date DESC, x.id DESC`, q.params)
  const out = rows.map((r) => ({ date: r.date, supplier: r.supplier, category: r.category, description: r.description, reference: r.reference, paidFrom: r.paid_from || '', amount: r2(r.amount), tax: r2(r.tax), status: r.paid_on ? 'Paid' : r.status }))
  const sup = new Map(); out.forEach((r) => sup.set(r.supplier, r2((sup.get(r.supplier) || 0) + r.amount)))
  return {
    cards: [card('Expenses', out.length), card('Total', sumOf(out, 'amount'), 'money'), card('Tax on them', sumOf(out, 'tax'), 'money'), card('Suppliers', sup.size)],
    charts: [{ type: 'hbar', title: 'Top suppliers', x: 'supplier', format: 'money', data: [...sup.entries()].map(([supplier, amount]) => ({ supplier, amount })).sort((a, b) => b.amount - a.amount).slice(0, 10), series: [{ key: 'amount', label: 'Spent' }] }],
    table: { columns: [col('date', 'Date', 'date'), col('supplier', 'Supplier'), col('category', 'Category'), col('description', 'Description'), col('reference', 'Reference'), col('amount', 'Amount', 'money'), col('tax', 'Tax', 'money'), col('status', 'Status', 'status')],
      rows: out, totals: { date: 'Total', amount: sumOf(out, 'amount'), tax: sumOf(out, 'tax') } },
  }
}

async function payroll(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT s.id, s.name, coalesce(s.role_title, '') AS role, s.is_production, to_char(r.week_ending, 'YYYY-MM') AS month,
      count(*)::int AS weeks, sum(pl.gross_pay) AS gross, sum(pl.advance_recovered) AS recovered
    FROM fin_payroll_lines pl JOIN fin_payroll_runs r ON r.id = pl.run_id AND r.status = 'Posted' JOIN fin_staff s ON s.id = pl.staff_id
    WHERE r.week_ending BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date GROUP BY 1, 2, 3, 4, 5`, q.params)
  const q2 = Q()
  const direct = await run(`SELECT s.id, s.name, coalesce(s.role_title, '') AS role, s.is_production, to_char(pp.week_ending, 'YYYY-MM') AS month, count(*)::int AS weeks, sum(pp.amount) AS gross
    FROM fin_staff_payment_parts pp JOIN fin_staff_payments p ON p.id = pp.payment_id AND p.status = 'Posted' JOIN fin_staff s ON s.id = p.staff_id
    WHERE pp.kind = 'salary' AND pp.direct AND pp.week_ending BETWEEN ${q2.p(P.from)}::date AND ${q2.p(P.to)}::date GROUP BY 1, 2, 3, 4, 5`, q2.params)
  const people = new Map()
  for (const r of [...rows, ...direct]) {
    const p = people.get(r.id) || { name: r.name, role: r.role, team: r.is_production ? 'Production' : 'Admin', weeks: 0, gross: 0, recovered: 0 }
    p.weeks += r.weeks; p.gross += num(r.gross); p.recovered += num(r.recovered); people.set(r.id, p)
  }
  const out = [...people.values()].map((p) => ({ ...p, gross: r2(p.gross), recovered: r2(p.recovered), net: r2(p.gross - p.recovered) })).sort((a, b) => b.gross - a.gross)
  const all = [...rows, ...direct]
  const monthly = months(P.from, P.to).map((m) => ({ at: m, Production: r2(all.filter((r) => r.month === m && r.is_production).reduce((s, r) => s + num(r.gross), 0)), Admin: r2(all.filter((r) => r.month === m && !r.is_production).reduce((s, r) => s + num(r.gross), 0)) }))
  return {
    cards: [card('Wages earned', sumOf(out, 'gross'), 'money'), card('Advances recovered', sumOf(out, 'recovered'), 'money'), card('Net pay', sumOf(out, 'net'), 'money'), card('People paid', out.length)],
    charts: [{ type: 'stacked', title: 'Wages by month', x: 'at', xFormat: 'month', format: 'money', data: monthly, series: [{ key: 'Production', label: 'Production' }, { key: 'Admin', label: 'Admin' }] },
      { type: 'pie', title: 'Share by person', x: 'name', format: 'money', data: out.slice(0, 8), series: [{ key: 'gross', label: 'Wages' }] }],
    table: { columns: [col('name', 'Person'), col('role', 'Role'), col('team', 'Team'), col('weeks', 'Weeks', 'number'), col('gross', 'Wages earned', 'money'), col('recovered', 'Advances recovered', 'money'), col('net', 'Net pay', 'money')],
      rows: out, totals: { name: 'Total', weeks: sumOf(out, 'weeks'), gross: sumOf(out, 'gross'), recovered: sumOf(out, 'recovered'), net: sumOf(out, 'net') } },
    notes: ['Posted payroll weeks ending in these dates, plus salaries paid directly for a week.'],
  }
}

async function staffAdvances() {
  const { listStaff } = await import('./finance/payroll.js')
  const staff = await listStaff()
  const out = staff.map((s) => ({ name: s.name, role: s.roleTitle || s.role_title || '', advances: num(s.advances), wages: num(s.owedWages), claims: num(s.owedClaims), active: s.isActive === false ? 'Left' : 'Active' }))
    .filter((s) => s.advances || s.wages || s.claims).sort((a, b) => b.advances - a.advances)
  return {
    cards: [card('Advances outstanding', sumOf(out, 'advances'), 'money'), card('Wages owed to staff', sumOf(out, 'wages'), 'money'), card('Claims owed to staff', sumOf(out, 'claims'), 'money'), card('People', out.length)],
    charts: [{ type: 'hbar', title: 'Advances outstanding by person', x: 'name', format: 'money', data: out.filter((r) => r.advances > 0), series: [{ key: 'advances', label: 'Advance' }] }],
    table: { columns: [col('name', 'Person'), col('role', 'Role'), col('advances', 'Advance to recover', 'money'), col('wages', 'Wages owed', 'money'), col('claims', 'Claims owed', 'money'), col('active', 'Status')],
      rows: out, totals: { name: 'Total', advances: sumOf(out, 'advances'), wages: sumOf(out, 'wages'), claims: sumOf(out, 'claims') } },
    notes: ['Balances today from the books; the date filter does not apply.'],
  }
}

async function cashFlowMonthly(f) {
  const P = period(f)
  const q = Q()
  // Net cash change per entry, so moving money between cash accounts (bank to cash) is not counted as in and out
  const rows = await run(`SELECT to_char(e.entry_date, 'YYYY-MM') AS month, sum(l.debit - l.credit) AS net
    FROM fin_lines l JOIN fin_entries e ON e.id = l.entry_id AND e.status <> 'Draft' JOIN fin_accounts a ON a.id = l.account_id AND a.cash_flow_class = 'cash'
    WHERE e.entry_date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date AND e.entry_type <> 'OB' GROUP BY e.id, 1 HAVING sum(l.debit - l.credit) <> 0`, q.params)
  const q2 = Q()
  const [{ opening }] = await run(`SELECT coalesce(sum(l.debit - l.credit), 0) AS opening FROM fin_lines l JOIN fin_entries e ON e.id = l.entry_id AND e.status <> 'Draft'
    JOIN fin_accounts a ON a.id = l.account_id AND a.cash_flow_class = 'cash' WHERE (e.entry_date < ${q2.p(P.from)}::date OR (e.entry_type = 'OB' AND e.entry_date <= ${q2.p(P.from)}::date))`, q2.params)
  let bal = num(opening)
  const out = months(P.from, P.to).map((m) => {
    const rs = rows.filter((r) => r.month === m)
    const inn = r2(rs.filter((r) => num(r.net) > 0).reduce((s, r) => s + num(r.net), 0)), outflow = r2(-rs.filter((r) => num(r.net) < 0).reduce((s, r) => s + num(r.net), 0))
    const open = r2(bal); bal = r2(bal + inn - outflow)
    return { at: m, opening: open, in: inn, out: outflow, net: r2(inn - outflow), closing: bal }
  })
  return {
    cards: [card('Opening cash', r2(num(opening)), 'money'), card('Money in', sumOf(out, 'in'), 'money'), card('Money out', sumOf(out, 'out'), 'money'), card('Closing cash', bal, 'money')],
    charts: [{ type: 'combo', title: 'Cash in and out by month', x: 'at', xFormat: 'month', format: 'money', data: out,
      series: [{ key: 'in', label: 'Money in' }, { key: 'out', label: 'Money out' }, { key: 'closing', label: 'Cash at month end', line: true }] }],
    table: { columns: [col('at', 'Month', 'month'), col('opening', 'Opening', 'money'), col('in', 'In', 'money'), col('out', 'Out', 'money'), col('net', 'Net', 'money'), col('closing', 'Closing', 'money')],
      rows: out.filter((r) => r.in || r.out), totals: { at: 'Total', in: sumOf(out, 'in'), out: sumOf(out, 'out'), net: sumOf(out, 'net') } },
    notes: ['Bank and cash accounts in the books. Moving money between them is not counted as in or out.'],
  }
}

// ── 5. Resellers ─────────────────────────────────────────────────────────
const resellerWhere = (f, q, alias = 'd') => (f.reseller ? `AND ${alias}.reseller_id = ${q.p(Number(f.reseller))}` : '')

async function resellerSales(f) {
  const P = period(f)
  const q = Q()
  const sold = await run(`SELECT to_char(d.sold_on, 'YYYY-MM') AS month, d.currency, count(*)::int AS pieces, sum(d.price) AS price, sum(d.commission_amount) AS commission, sum(d.net_to_koko) AS payable
    FROM consignment_items_detail d WHERE d.status IN ('Sold','Paid') AND d.sold_on BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date ${resellerWhere(f, q)} GROUP BY 1, 2`, q.params)
  const q2 = Q()
  const paid = await run(`SELECT to_char(coalesce(rp.period, date_trunc('month', rp.paid_on)), 'YYYY-MM') AS month, sum(rp.amount) AS amount, sum(rp.amount_pkr) AS pkr
    FROM reseller_payments rp WHERE coalesce(rp.period, date_trunc('month', rp.paid_on)) BETWEEN date_trunc('month', ${q2.p(P.from)}::date) AND ${q2.p(P.to)}::date ${resellerWhere(f, q2, 'rp')} GROUP BY 1`, q2.params)
  const cur = sold[0]?.currency || 'AED'
  const out = months(P.from, P.to).map((m) => {
    const s = sold.filter((r) => r.month === m), p = paid.find((r) => r.month === m)
    const payable = r2(s.reduce((x, r) => x + num(r.payable), 0)), received = r2(num(p?.amount))
    return { at: m, pieces: s.reduce((x, r) => x + r.pieces, 0), price: r2(s.reduce((x, r) => x + num(r.price), 0)), commission: r2(s.reduce((x, r) => x + num(r.commission), 0)), payable, received, pkr: r2(num(p?.pkr)), due: r2(payable - received) }
  })
  return {
    currency: cur,
    cards: [card('Pieces sold', sumOf(out, 'pieces')), card(`Payable to Koko (${cur})`, sumOf(out, 'payable'), 'currency'), card(`Received (${cur})`, sumOf(out, 'received'), 'currency'), card('Received in PKR', sumOf(out, 'pkr'), 'money')],
    charts: [{ type: 'combo', title: `Reseller sales by month (${cur})`, x: 'at', xFormat: 'month', format: 'currency', data: out,
      series: [{ key: 'payable', label: 'Payable to Koko' }, { key: 'received', label: 'Received' }, { key: 'pieces', label: 'Pieces sold', line: true, axis: 'right' }] }],
    table: { columns: [col('at', 'Month', 'month'), col('pieces', 'Pieces', 'number'), col('price', `Sold at (${cur})`, 'currency'), col('commission', `Commission (${cur})`, 'currency'), col('payable', `Payable (${cur})`, 'currency'),
      col('received', `Received (${cur})`, 'currency'), col('pkr', 'Received PKR', 'money'), col('due', `Still due (${cur})`, 'currency')],
      rows: out.filter((r) => r.pieces || r.received || r.payable), totals: { at: 'Total', pieces: sumOf(out, 'pieces'), price: sumOf(out, 'price'), commission: sumOf(out, 'commission'), payable: sumOf(out, 'payable'), received: sumOf(out, 'received'), pkr: sumOf(out, 'pkr'), due: sumOf(out, 'due') } },
  }
}

async function resellerStockAge(f) {
  const today = pkToday()
  const q = Q()
  const rows = await run(`SELECT d.reseller_name AS reseller, coalesce(d.reseller_code, '') AS code, d.product_name AS product, coalesce(d.size, '') AS size, d.handover_date::text AS handed,
      (${q.p(today)}::date - d.handover_date) AS days, d.price, d.currency
    FROM consignment_items_detail d WHERE d.status = 'At Store' ${resellerWhere(f, q)} ORDER BY d.handover_date`, q.params)
  const out = rows.map((r) => ({ reseller: r.reseller, code: r.code, product: r.product, size: r.size, handed: r.handed, days: Number(r.days), price: r2(r.price), currency: r.currency }))
  const bins = [['0–30 days', 0, 30], ['31–60 days', 31, 60], ['61–90 days', 61, 90], ['91–180 days', 91, 180], ['Over 180 days', 181, 1e9]]
  return {
    currency: out[0]?.currency || 'AED',
    cards: [card('Pieces at stores', out.length), card(`Stock value (${out[0]?.currency || 'AED'})`, sumOf(out, 'price'), 'currency'), card('Average days there', out.length ? r2(out.reduce((s, r) => s + r.days, 0) / out.length) : 0, 'days'), card('Over 90 days', out.filter((r) => r.days > 90).length)],
    charts: [{ type: 'bar', title: 'How long pieces have been at the store', x: 'range', format: 'number', data: bins.map(([range, a, b]) => ({ range, pieces: out.filter((r) => r.days >= a && r.days <= b).length })), series: [{ key: 'pieces', label: 'Pieces' }] }],
    table: { columns: [col('code', 'Code'), col('product', 'Design'), col('size', 'Size'), col('reseller', 'Reseller'), col('handed', 'Handed over', 'date'), col('days', 'Days there', 'number'), col('price', 'Price', 'currency')],
      rows: out, totals: { code: 'Total', price: sumOf(out, 'price') } },
    notes: ['Stock at the stores today; the date filter does not apply.'],
  }
}

async function sellThrough(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT d.product_name AS product, count(*)::int AS sent, count(*) FILTER (WHERE d.status IN ('Sold','Paid'))::int AS sold,
      count(*) FILTER (WHERE d.status = 'Returned')::int AS returned, count(*) FILTER (WHERE d.status = 'At Store')::int AS at_store
    FROM consignment_items_detail d WHERE d.handover_date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date ${resellerWhere(f, q)} GROUP BY 1 ORDER BY sold DESC, sent DESC`, q.params)
  const out = rows.map((r) => ({ product: r.product, sent: r.sent, sold: r.sold, returned: r.returned, atStore: r.at_store, rate: pct(r.sold, r.sent) }))
  const T = { sent: sumOf(out, 'sent'), sold: sumOf(out, 'sold'), returned: sumOf(out, 'returned'), atStore: sumOf(out, 'atStore') }
  return {
    cards: [card('Pieces sent', T.sent), card('Sold', T.sold), card('Sell-through', pct(T.sold, T.sent), 'percent'), card('Still at store', T.atStore)],
    charts: [{ type: 'groupedh', title: 'Sent vs sold, top designs', x: 'product', format: 'number', data: out.slice(0, 12), series: [{ key: 'sent', label: 'Sent' }, { key: 'sold', label: 'Sold' }] }],
    table: { columns: [col('product', 'Design'), col('sent', 'Sent', 'number'), col('sold', 'Sold', 'number'), col('returned', 'Returned', 'number'), col('atStore', 'At store', 'number'), col('rate', 'Sell-through', 'percent')],
      rows: out, totals: { product: 'Total', ...T, rate: pct(T.sold, T.sent) } },
    notes: ['Pieces handed over in these dates, and what has happened to them since.'],
  }
}

async function resellerPayments(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT rp.paid_on::text AS date, r.name AS reseller, to_char(coalesce(rp.period, date_trunc('month', rp.paid_on)), 'YYYY-MM') AS month,
      rp.amount, rp.currency, rp.amount_pkr, coalesce(rp.reference, '') AS reference, coalesce(rp.difference_reason, '') AS reason
    FROM reseller_payments rp JOIN resellers r ON r.id = rp.reseller_id WHERE rp.paid_on BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date ${resellerWhere(f, q, 'rp')} ORDER BY rp.paid_on DESC`, q.params)
  const out = rows.map((r) => ({ date: r.date, reseller: r.reseller, month: r.month, amount: r2(r.amount), currency: r.currency, pkr: r.amount_pkr == null ? null : r2(r.amount_pkr),
    rate: r.amount_pkr && num(r.amount) ? r2(num(r.amount_pkr) / num(r.amount)) : null, reference: r.reference, reason: r.reason }))
  const withPkr = out.filter((r) => r.pkr != null)
  const cur = out[0]?.currency || 'AED'
  return {
    currency: cur,
    cards: [card('Payments', out.length), card(`Received (${cur})`, sumOf(out, 'amount'), 'currency'), card('Received in PKR', sumOf(withPkr, 'pkr'), 'money'),
      card('Average rate', sumOf(withPkr, 'amount') ? r2(sumOf(withPkr, 'pkr') / sumOf(withPkr, 'amount')) : 0, 'number', undefined, `PKR per ${cur}`)],
    charts: [{ type: 'bar', title: `Payments received (${cur})`, x: 'date', xFormat: 'day', format: 'currency', data: [...out].reverse(), series: [{ key: 'amount', label: 'Received' }] }],
    table: { columns: [col('date', 'Paid on', 'date'), col('reseller', 'Reseller'), col('month', 'For', 'month'), col('amount', `Amount (${cur})`, 'currency'), col('pkr', 'PKR', 'money'), col('rate', 'Rate', 'number'), col('reference', 'Reference'), col('reason', 'Difference note')],
      rows: out, totals: { date: 'Total', amount: sumOf(out, 'amount'), pkr: sumOf(withPkr, 'pkr') } },
  }
}

// ── 6. Customers ─────────────────────────────────────────────────────────
async function topCustomers(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT c.id, c.name, coalesce(c.phone, '') AS phone, ${CITY.replace(/o\.delivery_city/g, 'max(o.delivery_city)')} AS city,
      count(*)::int AS orders, sum(o.amount_pkr) AS spend, max(o.order_date)::text AS last,
      (SELECT min(o2.order_date) FROM orders o2 WHERE o2.customer_id = c.id AND o2.order_type = 'Sale' AND o2.status NOT IN ('Cancelled','Returned'))::text AS first
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${saleWhere(f, q, P.from, P.to)} GROUP BY c.id ORDER BY spend DESC LIMIT 500`, q.params)
  const out = rows.map((r) => ({ name: r.name, phone: r.phone, city: r.city, orders: r.orders, spend: r2(r.spend), average: r2(num(r.spend) / r.orders), first: r.first, last: r.last }))
  const total = sumOf(out, 'spend')
  const top10 = sumOf(out.slice(0, 10), 'spend')
  return {
    cards: [card('Customers who bought', out.length), card('Sales', total, 'money'), card('Top 10 share', pct(top10, total), 'percent'), card('Average per customer', out.length ? r2(total / out.length) : 0, 'money')],
    charts: [{ type: 'hbar', title: 'Top 10 customers by spend', x: 'name', format: 'money', data: out.slice(0, 10), series: [{ key: 'spend', label: 'Spend' }] }],
    table: { columns: [col('name', 'Customer'), col('phone', 'Phone'), col('city', 'City'), col('orders', 'Orders', 'number'), col('spend', 'Spend', 'money'), col('average', 'Average', 'money'), col('first', 'First order', 'date'), col('last', 'Last order', 'date')],
      rows: out, totals: { name: 'Total', orders: sumOf(out, 'orders'), spend: total } },
  }
}

async function newVsReturning(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`WITH firsts AS (SELECT customer_id, min(order_date) AS first FROM orders WHERE order_type = 'Sale' AND status NOT IN ('Cancelled','Returned') GROUP BY 1)
    SELECT to_char(o.order_date, '${bucketFmt(P)}') AS at, o.customer_id, (f.first >= date_trunc('${bucketOf(P)}', o.order_date)) AS is_new, sum(o.amount_pkr) AS sales
    FROM orders o JOIN customers c ON c.id = o.customer_id JOIN firsts f ON f.customer_id = o.customer_id WHERE ${saleWhere(f, q, P.from, P.to)} GROUP BY 1, 2, 3`, q.params)
  const out = buckets(P).map((at) => {
    const rs = rows.filter((r) => r.at === at)
    const nw = rs.filter((r) => r.is_new), ret = rs.filter((r) => !r.is_new)
    return { at, customers: rs.length, New: nw.length, Returning: ret.length, repeat: pct(ret.length, rs.length), newSales: r2(nw.reduce((s, r) => s + num(r.sales), 0)), returningSales: r2(ret.reduce((s, r) => s + num(r.sales), 0)) }
  })
  const q2 = Q()
  const [t] = await run(`WITH firsts AS (SELECT customer_id, min(order_date) AS first FROM orders WHERE order_type = 'Sale' AND status NOT IN ('Cancelled','Returned') GROUP BY 1)
    SELECT count(DISTINCT o.customer_id)::int AS customers, count(DISTINCT o.customer_id) FILTER (WHERE f.first >= ${q2.p(P.from)}::date)::int AS new_customers
    FROM orders o JOIN customers c ON c.id = o.customer_id JOIN firsts f ON f.customer_id = o.customer_id WHERE ${saleWhere(f, q2, P.from, P.to)}`, q2.params)
  return {
    cards: [card('Customers who bought', t.customers), card('New customers', t.new_customers), card('Returning customers', t.customers - t.new_customers), card('Returning share', pct(t.customers - t.new_customers, t.customers), 'percent')],
    charts: [{ type: 'stacked', title: 'New and returning customers', x: 'at', xFormat: P.byDay ? 'day' : 'month', format: 'number', data: out, series: [{ key: 'New', label: 'New' }, { key: 'Returning', label: 'Returning' }] }],
    table: { columns: [col('at', P.byDay ? 'Day' : 'Month', P.byDay ? 'day' : 'month'), col('customers', 'Customers', 'number'), col('New', 'New', 'number'), col('Returning', 'Returning', 'number'), col('repeat', 'Returning %', 'percent'),
      col('newSales', 'Sales from new', 'money'), col('returningSales', 'Sales from returning', 'money')],
      rows: out.filter((r) => r.customers), totals: { at: 'Total', newSales: sumOf(out, 'newSales'), returningSales: sumOf(out, 'returningSales') } },
    notes: ['New = the customer\'s first order ever falls in that day or month.'],
  }
}

async function customersByCity(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT ${CITY} AS city, count(DISTINCT o.customer_id)::int AS customers, count(*)::int AS orders, sum(o.amount_pkr) AS sales
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE ${saleWhere({ ...f, city: null }, q, P.from, P.to)} GROUP BY 1 ORDER BY customers DESC, sales DESC`, q.params)
  const out = rows.map((r) => ({ city: r.city, customers: r.customers, orders: r.orders, sales: r2(r.sales), perCustomer: r2(num(r.sales) / r.customers) }))
  return {
    cards: [card('Cities', out.length), card('Customers', sumOf(out, 'customers')), card('Biggest city', out[0]?.city || '—', 'text', undefined, out[0] ? `${out[0].customers} customers` : undefined)],
    charts: [{ type: 'hbar', title: 'Customers by city (top 15)', x: 'city', format: 'number', data: out.slice(0, 15), series: [{ key: 'customers', label: 'Customers' }] }],
    table: { columns: [col('city', 'City'), col('customers', 'Customers', 'number'), col('orders', 'Orders', 'number'), col('sales', 'Sales', 'money'), col('perCustomer', 'Per customer', 'money')],
      rows: out, totals: { city: 'Total', customers: sumOf(out, 'customers'), orders: sumOf(out, 'orders'), sales: sumOf(out, 'sales') } },
  }
}

async function goneQuiet(f) {
  const days = [60, 90, 180, 365].includes(Number(f.days)) ? Number(f.days) : 90
  const today = pkToday()
  const q = Q()
  const rows = await run(`SELECT c.name, coalesce(c.phone, '') AS phone, initcap(lower(coalesce(nullif(trim(c.city), ''), 'Not recorded'))) AS city,
      count(*)::int AS orders, sum(o.amount_pkr) AS spend, max(o.order_date)::text AS last, (${q.p(today)}::date - max(o.order_date)) AS since
    FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.order_type = 'Sale' AND o.status NOT IN ('Cancelled','Returned') ${f.channel ? `AND o.channel = ${q.p(f.channel)}` : ''}
    GROUP BY c.id HAVING max(o.order_date) < ${q.p(today)}::date - ${q.p(days)}::int ORDER BY spend DESC`, q.params)
  const out = rows.map((r) => ({ name: r.name, phone: r.phone, city: r.city, orders: r.orders, spend: r2(r.spend), last: r.last, since: Number(r.since) }))
  const bins = [[`${days}–180 days`, days, 180], ['181–365 days', 181, 365], ['Over a year', 366, 1e9]].filter(([, a, b]) => b >= days)
  return {
    cards: [card('Customers gone quiet', out.length), card('What they spent before', sumOf(out, 'spend'), 'money'), card('Bought more than once', out.filter((r) => r.orders > 1).length)],
    charts: [{ type: 'bar', title: 'Time since their last order', x: 'range', format: 'number', data: bins.map(([range, a, b]) => ({ range, customers: out.filter((r) => r.since >= a && r.since <= b).length })), series: [{ key: 'customers', label: 'Customers' }] }],
    table: { columns: [col('name', 'Customer'), col('phone', 'Phone'), col('city', 'City'), col('orders', 'Orders', 'number'), col('spend', 'Spent', 'money'), col('last', 'Last order', 'date'), col('since', 'Days since', 'number')],
      rows: out, totals: { name: 'Total', orders: sumOf(out, 'orders'), spend: sumOf(out, 'spend') } },
    notes: [`Customers whose last order was more than ${days} days ago, best customers first: a list for WhatsApp follow-up.`],
  }
}

async function customerStatement(f) {
  if (!f.customer) return { cards: [], charts: [], table: { columns: [], rows: [] }, notes: ['Choose a customer to see their statement.'], needs: 'customer' }
  const P = period({ ...f, all: f.all || !f.from })
  const q = Q()
  const [cust] = await run(`SELECT name, coalesce(phone, '') AS phone, coalesce(email, '') AS email, coalesce(city, '') AS city FROM customers WHERE id = ${q.p(f.customer)}`, q.params)
  if (!cust) throw new HttpError(404, 'Customer not found')
  const q2 = Q()
  const orders = await run(`SELECT o.order_date::text AS date, o.order_number, o.status, o.amount_pkr AS amount,
      string_agg(coalesce(p.name, i.description), ', ' ORDER BY i.id) AS outfits
    FROM orders o LEFT JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.id = i.product_id
    WHERE o.customer_id = ${q2.p(f.customer)} AND o.order_type = 'Sale' AND o.status NOT IN ('Cancelled') AND o.order_date BETWEEN ${q2.p(P.from)}::date AND ${q2.p(P.to)}::date
    GROUP BY o.id`, q2.params)
  const q3 = Q()
  const pays = await run(`SELECT cp.paid_on::text AS date, o.order_number, cp.method, cp.amount, coalesce(cp.reference, '') AS reference
    FROM customer_payments cp JOIN orders o ON o.id = cp.order_id WHERE o.customer_id = ${q3.p(f.customer)} AND o.status <> 'Cancelled' AND cp.paid_on BETWEEN ${q3.p(P.from)}::date AND ${q3.p(P.to)}::date`, q3.params)
  const lines = [
    ...orders.map((o) => ({ date: o.date, order: o.order_number, detail: `${o.status === 'Returned' ? 'Returned: ' : ''}${o.outfits || 'Order'}`, charge: o.status === 'Returned' ? 0 : r2(o.amount), paid: 0 })),
    ...pays.map((p) => ({ date: p.date, order: p.order_number, detail: `${num(p.amount) < 0 ? 'Refund' : 'Payment'} · ${METHODS[p.method] || p.method}${p.reference ? ` · ${p.reference}` : ''}`, charge: 0, paid: r2(p.amount) })),
  ].sort((a, b) => a.date.localeCompare(b.date) || b.charge - a.charge)
  let bal = 0
  lines.forEach((l) => { bal = r2(bal + l.charge - l.paid); l.balance = bal })
  return {
    title: `Statement: ${cust.name}`,
    subtitle: [cust.phone, cust.email, cust.city].filter(Boolean).join(' · '),
    cards: [card('Orders', orders.filter((o) => o.status !== 'Returned').length), card('Billed', sumOf(lines, 'charge'), 'money'), card('Paid', sumOf(lines, 'paid'), 'money'), card('Balance', bal, 'money')],
    charts: [{ type: 'bar', title: 'Orders by month', x: 'at', xFormat: 'month', format: 'money', data: months(lines[0]?.date || P.from, P.to).map((m) => ({ at: m, amount: sumOf(lines.filter((l) => l.date.startsWith(m)), 'charge') })), series: [{ key: 'amount', label: 'Billed' }] }],
    table: { columns: [col('date', 'Date', 'date'), col('order', 'Order'), col('detail', 'Detail'), col('charge', 'Charge', 'money'), col('paid', 'Paid', 'money'), col('balance', 'Balance', 'money')],
      rows: lines, totals: { date: 'Total', charge: sumOf(lines, 'charge'), paid: sumOf(lines, 'paid'), balance: bal } },
    notes: ['Cancelled orders and their payments are left out.'],
  }
}

// ── 7. Inventory ─────────────────────────────────────────────────────────
async function stockOnHand(f) {
  const q = Q()
  const rows = await run(`SELECT coalesce(p.name, 'Unknown') AS product, coalesce(col.name, 'Separates') AS collection, coalesce(s.size, '') AS size, s.kind, s.status,
      count(*)::int AS pieces, sum(coalesce(s.asking_price_pkr, p.price_pkr, 0)) AS value, count(*) FILTER (WHERE s.damaged)::int AS damaged,
      string_agg(DISTINCT nullif(s.location_note, ''), ', ') AS location
    FROM stock_pieces s LEFT JOIN products p ON p.id = s.product_id LEFT JOIN collections col ON col.id = p.collection_id
    WHERE s.status = ${q.p(f.status || 'At Studio')} GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 3`, q.params)
  const out = rows.map((r) => ({ product: r.product, collection: r.collection, size: r.size, kind: r.kind || '', pieces: r.pieces, damaged: r.damaged, value: r2(r.value), location: r.location || '' }))
  const byDesign = new Map(); out.forEach((r) => byDesign.set(r.product, (byDesign.get(r.product) || 0) + r.pieces))
  return {
    cards: [card('Pieces', sumOf(out, 'pieces')), card('Designs', byDesign.size), card('Value at selling price', sumOf(out, 'value'), 'money'), card('Damaged', sumOf(out, 'damaged'))],
    charts: [{ type: 'hbar', title: 'Pieces by design', x: 'product', format: 'number', data: [...byDesign.entries()].map(([product, pieces]) => ({ product, pieces })).sort((a, b) => b.pieces - a.pieces).slice(0, 15), series: [{ key: 'pieces', label: 'Pieces' }] }],
    table: { columns: [col('product', 'Design'), col('collection', 'Collection'), col('size', 'Size'), col('kind', 'Kind'), col('pieces', 'Pieces', 'number'), col('damaged', 'Damaged', 'number'), col('value', 'Value', 'money'), col('location', 'Where')],
      rows: out, totals: { product: 'Total', pieces: sumOf(out, 'pieces'), damaged: sumOf(out, 'damaged'), value: sumOf(out, 'value') } },
    notes: ['Studio stock today; the date filter does not apply. Value is the asking price, or the design\'s price.'],
  }
}

async function stockMovements(f) {
  const P = period(f)
  const q = Q()
  const rows = await run(`SELECT (m.at AT TIME ZONE 'Asia/Karachi')::date::text AS date, coalesce(p.name, 'Unknown') AS product, coalesce(s.size, '') AS size,
      coalesce(m.from_status, 'New') AS from_status, m.to_status, coalesce(m.note, '') AS note, coalesce(u.name, '') AS by
    FROM stock_movements m JOIN stock_pieces s ON s.id = m.piece_id LEFT JOIN products p ON p.id = s.product_id LEFT JOIN users u ON u.id = m.user_id
    WHERE (m.at AT TIME ZONE 'Asia/Karachi')::date BETWEEN ${q.p(P.from)}::date AND ${q.p(P.to)}::date ORDER BY m.at DESC`, q.params)
  const to = new Map(); rows.forEach((r) => to.set(r.to_status, (to.get(r.to_status) || 0) + 1))
  return {
    cards: [card('Movements', rows.length), card('Pieces moved', new Set(rows.map((r) => `${r.product}|${r.size}|${r.date}`)).size)],
    charts: [{ type: 'pie', title: 'Where pieces went', x: 'status', format: 'number', data: [...to.entries()].map(([status, moves]) => ({ status, moves })), series: [{ key: 'moves', label: 'Moves' }] }],
    table: { columns: [col('date', 'Date', 'date'), col('product', 'Design'), col('size', 'Size'), col('from', 'From', 'status'), col('to', 'To', 'status'), col('note', 'Note'), col('by', 'By')],
      rows: rows.map((r) => ({ date: r.date, product: r.product, size: r.size, from: r.from_status, to: r.to_status, note: r.note, by: r.by })) },
  }
}

async function fabricUsage(f) {
  const P = period(f)
  const { listLots } = await import('./finance/costing.js')
  const lots = await listLots({ asOf: P.to })
  const out = lots.map((l) => {
    const bought = num(l.bought) + num(l.adjusted), used = num(l.usedMade) + num(l.usedOrders)
    return { lot: l.name, collection: l.collection || '', unit: l.unit || 'yard', bought: r2(bought), used: r2(used), usedMade: r2(l.usedMade), usedOrders: r2(l.usedOrders),
      left: r2(l.left), rate: r2(l.averageRate), valueLeft: r2(l.valueLeft) }
  })
  return {
    cards: [card('Fabric lots', out.length), card('Bought', sumOf(out, 'bought')), card('Used', sumOf(out, 'used')), card('Value of fabric left', sumOf(out, 'valueLeft'), 'money')],
    charts: [{ type: 'groupedh', title: 'Bought, used and left by lot', x: 'lot', format: 'number', data: out, series: [{ key: 'bought', label: 'Bought' }, { key: 'used', label: 'Used' }, { key: 'left', label: 'Left' }] }],
    table: { columns: [col('lot', 'Fabric'), col('collection', 'Collection'), col('unit', 'Unit'), col('bought', 'Bought', 'number'), col('usedMade', 'Used: pieces made', 'number'),
      col('usedOrders', 'Used: orders in work', 'number'), col('left', 'Left', 'number'), col('rate', 'Average rate', 'money'), col('valueLeft', 'Value left', 'money')],
      rows: out, totals: { lot: 'Total', bought: sumOf(out, 'bought'), usedMade: sumOf(out, 'usedMade'), usedOrders: sumOf(out, 'usedOrders'), left: sumOf(out, 'left'), valueLeft: sumOf(out, 'valueLeft') } },
    notes: [`As of ${P.to}. Used = pieces made × the yards on each design's cost card, as in Finance › Costing.`],
  }
}

// ── Catalogue ────────────────────────────────────────────────────────────
// perm: who may run it. money: needs 'dashboard:money' too (sales money); notReseller: never for reseller logins
export const REPORTS = [
  { id: 'sales-summary', group: 'Sales', title: 'Sales summary', blurb: 'Sales, orders and average order over time, against the period before', perm: 'dashboard:money', filters: salesFilters, run: salesSummary },
  { id: 'sales-detail', group: 'Sales', title: 'Sales detail', blurb: 'Every outfit sold: customer, size, actual price, discount and what it sold for', perm: 'dashboard:money', filters: [...salesFilters, 'collection', 'size'], run: salesDetail },
  { id: 'discounts', group: 'Sales', title: 'Discounts', blurb: 'Friends & family, website sales and other discounts, and what they cost', perm: 'dashboard:money', filters: ['dates', 'channel', 'discount'], run: discounts },
  { id: 'daily-sales', group: 'Sales', title: 'Daily sales sheet', blurb: 'A day\'s orders taken, money received by how it was paid, and discounts', perm: 'dashboard:money', filters: ['dates', 'channel'], run: dailySales, defaultRange: 'today' },
  { id: 'order-register', group: 'Sales', title: 'Order register', blurb: 'Every order with customer, outfits, total, paid, owed and status', perm: 'dashboard:money', filters: ['dates', 'channel', 'orderStatus'], run: orderRegister },
  { id: 'size-design', group: 'Sales', title: 'Sizes by design', blurb: 'Each design against its sizes, for stitching and stock', perm: 'dashboard:money', filters: [...salesFilters, 'collection'], run: sizeByDesign, defaultRange: '90' },
  { id: 'discounts-staff', group: 'Sales', title: 'Discounts by person', blurb: 'Who gave which discounts', perm: 'dashboard:money', filters: ['dates', 'channel'], run: discountsByStaff },
  { id: 'sales-design', group: 'Sales', title: 'Sales by design', blurb: 'Which designs sell, pieces and sales', perm: 'dashboard:money', filters: [...salesFilters, 'collection', 'size'], run: salesByDesign },
  { id: 'sales-collection', group: 'Sales', title: 'Sales by collection', blurb: 'Each collection\'s share of sales', perm: 'dashboard:money', filters: salesFilters, run: salesByCollection },
  { id: 'sales-size', group: 'Sales', title: 'Sales by size', blurb: 'Sizes ordered, for production planning', perm: 'dashboard:money', filters: [...salesFilters, 'collection'], run: salesBySize },
  { id: 'sales-channel', group: 'Sales', title: 'Sales by channel', blurb: 'Studio, WhatsApp, Instagram, Shopify', perm: 'dashboard:money', filters: ['dates', 'city'], run: salesByChannel },
  { id: 'sales-city', group: 'Sales', title: 'Sales by city', blurb: 'Where customers are', perm: 'dashboard:money', filters: ['dates', 'channel'], run: salesByCity },
  { id: 'pr-gifts', group: 'Sales', title: 'PR and gifts', blurb: 'Outfits gifted to influencers, at selling price', perm: 'dashboard:money', filters: ['dates'], run: prGifts },
  { id: 'cancellations', group: 'Sales', title: 'Cancellations and returns', blurb: 'What was cancelled or returned, and money still held', perm: 'dashboard:money', filters: ['dates', 'channel'], run: cancellations },
  { id: 'turnaround', group: 'Orders and production', title: 'Turnaround time', blurb: 'Days from order to dispatch', perm: 'orders:read', filters: ['dates', 'channel'], run: turnaround },
  { id: 'on-time', group: 'Orders and production', title: 'On-time delivery', blurb: 'Dispatched by the due date, and the late ones', perm: 'orders:read', filters: ['dates', 'channel'], run: onTime },
  { id: 'overdue', group: 'Orders and production', title: 'Overdue orders', blurb: 'Past their delivery date and not yet sent', perm: 'orders:read', filters: ['channel'], run: overdue },
  { id: 'production-sheet', group: 'Orders and production', title: 'Production sheet', blurb: 'What to stitch next: outfits, sizes and notes, by due date', perm: 'orders:read', filters: ['within', 'channel'], run: productionSheet },
  { id: 'courier-performance', group: 'Orders and production', title: 'Courier performance', blurb: 'Days to deliver and returns, by city', perm: 'orders:read', filters: ['dates'], run: courierPerformance, defaultRange: '90' },
  { id: 'workload', group: 'Orders and production', title: 'Workload ahead', blurb: 'Open orders by when they are due', perm: 'orders:read', filters: ['status'], run: workload },
  { id: 'money-received', group: 'Payments', title: 'Money received', blurb: 'Every payment, by how it was paid', perm: 'dashboard:money', filters: ['dates', 'method'], run: moneyReceived },
  { id: 'outstanding', group: 'Payments', title: 'Outstanding balances', blurb: 'Who still owes, and for how long', perm: 'dashboard:money', filters: ['channel'], run: outstanding },
  { id: 'cod-tracker', group: 'Payments', title: 'COD payout tracker', blurb: 'Delivered cash-on-delivery parcels and whether the money has reached the bank', perm: 'dashboard:money', filters: ['dates'], run: codTracker, defaultRange: '90' },
  { id: 'courier', group: 'Payments', title: 'Courier and COD', blurb: 'Courier parcels, charges, weights and payouts', perm: 'dashboard:money', filters: ['dates'], run: courier },
  { id: 'profit-monthly', group: 'Finance', title: 'Profit and loss by month', blurb: 'Revenue, costs and profit from the books', perm: 'finance:read', filters: ['dates'], run: profitByMonth, defaultRange: 'fy' },
  { id: 'margins', group: 'Finance', title: 'Margin by design', blurb: 'Revenue, making cost and margin per design', perm: 'finance:read', filters: ['dates'], run: margins, defaultRange: 'fy' },
  { id: 'expenses-category', group: 'Finance', title: 'Expenses by category', blurb: 'Where the money went, month by month', perm: 'finance:read', filters: ['dates'], run: expensesByCategory },
  { id: 'expense-detail', group: 'Finance', title: 'Expense detail', blurb: 'Every expense with its supplier', perm: 'finance:read', filters: ['dates', 'supplier'], run: expenseDetail },
  { id: 'payroll', group: 'Finance', title: 'Salaries and payroll', blurb: 'Wages per person and month', perm: 'finance:read', filters: ['dates'], run: payroll },
  { id: 'staff-advances', group: 'Finance', title: 'Staff advances and dues', blurb: 'Advances to recover, wages and claims owed', perm: 'finance:read', filters: [], run: staffAdvances },
  { id: 'cash-flow', group: 'Finance', title: 'Cash flow by month', blurb: 'Bank and cash in, out and at month end', perm: 'finance:read', filters: ['dates'], run: cashFlowMonthly, defaultRange: 'fy' },
  { id: 'reseller-sales', group: 'Resellers', title: 'Reseller sales by month', blurb: 'Pieces sold, payable and received', perm: 'fc:money', notReseller: true, filters: ['dates', 'reseller'], run: resellerSales, defaultRange: 'fy' },
  { id: 'reseller-stock-age', group: 'Resellers', title: 'Stock at reseller and age', blurb: 'Pieces at the store and how long they have been there', perm: 'fc:money', notReseller: true, filters: ['reseller'], run: resellerStockAge },
  { id: 'sell-through', group: 'Resellers', title: 'Sell-through by design', blurb: 'Sent vs sold per design', perm: 'fc:money', notReseller: true, filters: ['dates', 'reseller'], run: sellThrough, defaultRange: 'all' },
  { id: 'reseller-payments', group: 'Resellers', title: 'Reseller payments', blurb: 'Payments with PKR and exchange rate', perm: 'fc:money', notReseller: true, filters: ['dates', 'reseller'], run: resellerPayments, defaultRange: 'fy' },
  { id: 'top-customers', group: 'Customers', title: 'Top customers', blurb: 'Best customers by spend', perm: 'dashboard:money', filters: salesFilters, run: topCustomers },
  { id: 'new-returning', group: 'Customers', title: 'New vs returning', blurb: 'First-time and repeat customers', perm: 'dashboard:money', filters: ['dates', 'channel'], run: newVsReturning },
  { id: 'customers-city', group: 'Customers', title: 'Customers by city', blurb: 'Where customers are', perm: 'dashboard:money', filters: ['dates', 'channel'], run: customersByCity },
  { id: 'customer-history', group: 'Customers', title: 'Customer history', blurb: 'Each customer: orders, outfits, usual size, spend, discounts', perm: 'dashboard:money', filters: ['dates', 'channel'], run: customerHistory, defaultRange: 'all' },
  { id: 'repeat-rate', group: 'Customers', title: 'Repeat rate', blurb: 'Of each month\'s new customers, how many came back', perm: 'dashboard:money', filters: ['dates'], run: repeatRate, defaultRange: 'fy' },
  { id: 'gone-quiet', group: 'Customers', title: 'Gone quiet', blurb: 'Customers who have not ordered in a while', perm: 'dashboard:money', filters: ['days', 'channel'], run: goneQuiet },
  { id: 'customer-statement', group: 'Customers', title: 'Customer statement', blurb: 'One customer\'s orders, payments and balance', perm: 'dashboard:money', filters: ['customer', 'dates'], run: customerStatement, defaultRange: 'all' },
  { id: 'stock-on-hand', group: 'Inventory', title: 'Studio stock on hand', blurb: 'Pieces at the studio by design and size', perm: 'inventory:read', filters: ['stockStatus'], run: stockOnHand },
  { id: 'slow-moving', group: 'Inventory', title: 'Slow-moving designs', blurb: 'No sale in a while, and the stock sitting on them', perm: 'inventory:read', filters: ['days'], run: slowMoving },
  { id: 'shoot-samples', group: 'Inventory', title: 'Shoot samples', blurb: 'Every sample, its size, where it is and whether it sold', perm: 'inventory:read', filters: ['stockStatus'], run: shootSamples },
  { id: 'stock-movements', group: 'Inventory', title: 'Stock movements', blurb: 'Every piece moved, and by whom', perm: 'inventory:read', filters: ['dates'], run: stockMovements },
  { id: 'fabric-usage', group: 'Inventory', title: 'Fabric usage', blurb: 'Fabric bought, used and left', perm: 'finance:read', filters: ['dates'], run: fabricUsage },
]

const allowed = (user, r) => can(user, r.perm) && !(r.notReseller && user?.role === 'reseller')
export function catalogue(user) {
  return REPORTS.filter((r) => allowed(user, r)).map(({ id, group, title, blurb, filters, defaultRange }) => ({ id, group, title, blurb, filters, defaultRange: defaultRange || '30' }))
}

// Choices for the filters (channels, cities, collections…)
export async function options(user) {
  const [channels, cities, collections, resellers, suppliers, customers] = await Promise.all([
    run(`SELECT DISTINCT channel FROM orders WHERE coalesce(channel, '') <> '' ORDER BY 1`),
    run(`SELECT initcap(lower(trim(coalesce(nullif(trim(o.delivery_city), ''), c.city)))) AS city, count(*) AS n FROM orders o JOIN customers c ON c.id = o.customer_id
         WHERE coalesce(nullif(trim(o.delivery_city), ''), c.city) IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 60`),
    run(`SELECT id, name FROM collections ORDER BY name`),
    can(user, 'fc:read') && user?.role !== 'reseller' ? run(`SELECT id, name FROM resellers ORDER BY name`) : [],
    can(user, 'finance:read') ? run(`SELECT id, name FROM fin_suppliers ORDER BY name`) : [],
    can(user, 'dashboard:money') ? run(`SELECT id, name, coalesce(phone, '') AS phone FROM customers ORDER BY name LIMIT 5000`) : [],
  ])
  return {
    channels: channels.map((r) => r.channel), cities: cities.map((r) => r.city).filter(Boolean),
    collections: collections.map((r) => ({ id: r.id, name: r.name })), sizes: SIZE_ORDER.concat(['Not set']),
    resellers: resellers.map((r) => ({ id: r.id, name: r.name })), suppliers: suppliers.map((r) => ({ id: r.id, name: r.name })),
    customers: customers.map((r) => ({ id: r.id, name: r.name, phone: r.phone })),
    methods: [...Object.entries(METHODS).map(([id, name]) => ({ id, name })), RESELLER_METHOD],
    statuses: ['New', 'In Tailoring', 'Ready'], stockStatuses: ['At Studio', 'At Shoot', 'Sold', 'Gifted'],
    discounts: Object.entries(DISCOUNT_KINDS).map(([id, name]) => ({ id, name })),
    orderStatuses: ALL_STATUSES,
  }
}

export async function runReport(id, f = {}, user) {
  const r = REPORTS.find((x) => x.id === id)
  if (!r) throw new HttpError(404, 'Report not found')
  if (!allowed(user, r)) throw new HttpError(403, "You don't have access to this report")
  // All time starts at the business's first recorded activity, not at an arbitrary year
  if (f.all) {
    const [x] = await run(`SELECT least((SELECT min(order_date) FROM orders), (SELECT min(entry_date) FROM fin_entries WHERE status <> 'Draft'),
      (SELECT min(handover_date) FROM consignments), (SELECT min(paid_on) FROM customer_payments), (SELECT min(paid_on) FROM reseller_payments))::text AS first`)
    f = { ...f, first: x?.first || null }
  }
  const P = period(f)
  const out = await r.run(f, user)
  // All time has no period before it: no comparisons on cards, charts or tables
  if (f.all) {
    out.cards = (out.cards || []).map(({ prev, ...c }) => c)
    out.charts = (out.charts || []).map((c) => ({ ...c, series: c.series.filter((s) => !/^prev/.test(s.key)) }))
    if (out.table?.columns) out.table.columns = out.table.columns.filter((c) => !['prev', 'change'].includes(c.key))
  }
  return { id, group: r.group, title: out.title || r.title, subtitle: out.subtitle || r.blurb, filters: r.filters,
    range: r.filters.includes('dates') ? { from: f.all ? null : P.from, to: P.to, prevFrom: P.prevFrom, prevTo: P.prevTo, all: !!f.all } : null,
    generatedAt: new Date().toISOString(), currency: out.currency || null,
    cards: out.cards || [], charts: out.charts || [], table: out.table || { columns: [], rows: [] }, notes: out.notes || [], needs: out.needs || null }
}
