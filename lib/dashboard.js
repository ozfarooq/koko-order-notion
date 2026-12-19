// Business dashboard: retail revenue, balances, workload and reseller summary in one call.
// Dates are Pakistan dates; cancelled and returned orders never count as revenue.
import { neon } from '@neondatabase/serverless'
import { num } from './db.js'
import { can } from './auth.js'

let _sql
const db = () => (_sql ??= neon(process.env.DATABASE_URL))
const q = (text) => db().query(text)

const LIVE = `o.status NOT IN ('Cancelled','Returned')`
// PR / gift orders are still work to stitch, but never sales
const SALE = `o.order_type = 'Sale'`
const OPEN_WORK = `('New','In Tailoring','Ready')`
const TODAY = `(now() AT TIME ZONE 'Asia/Karachi')::date`
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null)

// The chosen dates (from–to, Pakistan days, both included; default the last 30 days) and the period of the
// same length just before, which every figure is compared with, as Shopify does
const ISO = /^\d{4}-\d{2}-\d{2}$/
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5)
export function periods(query = {}, today, firstDay = null) {
  // All time: from the first order to today, with nothing before it to compare with
  if (query.all) {
    const from = firstDay && firstDay < today ? firstDay : today
    const days = daysBetween(from, today) + 1
    return { from, to: today, days, prevFrom: null, prevTo: null, byDay: days <= 62, all: true }
  }
  let to = ISO.test(query.to || '') ? query.to : today
  let from = ISO.test(query.from || '') ? query.from : addDays(to, -29)
  if (from > to) [from, to] = [to, from]
  if (daysBetween(from, to) > 730) from = addDays(to, -730)
  const days = daysBetween(from, to) + 1
  return { from, to, days, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), byDay: days <= 62 }
}

// Sales, orders, average order, gifts and money received for one period
const periodTotals = (from, to) => q(`SELECT
    COALESCE(sum(amount_pkr) FILTER (WHERE ${SALE}), 0) AS sales,
    count(*) FILTER (WHERE ${SALE})::int AS orders,
    count(*) FILTER (WHERE NOT ${SALE})::int AS pr,
    (SELECT COALESCE(sum(i.quantity * i.unit_price_pkr), 0) FROM order_items i JOIN orders o2 ON o2.id = i.order_id
      WHERE o2.status NOT IN ('Cancelled','Returned') AND o2.order_type <> 'Sale' AND o2.order_date BETWEEN '${from}' AND '${to}') AS pr_value,
    (SELECT COALESCE(sum(amount), 0) FROM customer_payments WHERE paid_on BETWEEN '${from}' AND '${to}') AS collected
  FROM orders o WHERE ${LIVE} AND o.order_date BETWEEN '${from}' AND '${to}'`)

export async function dashboard(user, query = {}) {
  const [t] = await q(`SELECT ${TODAY} AS d, (SELECT min(order_date) FROM orders) AS first`)
  const today = iso(t.d)
  const P = periods(query, today, iso(t.first))
  const bucket = P.byDay ? 'day' : 'month'
  const series = (from, to) => q(`SELECT to_char(b, '${P.byDay ? 'YYYY-MM-DD' : 'YYYY-MM'}') AS at,
      COALESCE(sum(o.amount_pkr), 0) AS sales, count(o.id)::int AS orders,
      (SELECT COALESCE(sum(p.amount), 0) FROM customer_payments p WHERE date_trunc('${bucket}', p.paid_on) = b AND p.paid_on BETWEEN '${from}' AND '${to}') AS collected
    FROM generate_series(date_trunc('${bucket}', '${from}'::date), '${to}'::date, interval '1 ${bucket}') b
    LEFT JOIN orders o ON date_trunc('${bucket}', o.order_date) = b AND o.order_date BETWEEN '${from}' AND '${to}' AND ${LIVE} AND ${SALE}
    GROUP BY b ORDER BY b`)
  const [kpi, now, prev, curSeries, prevSeries, statuses, collections, products, channels, aging, upcoming, resellers, saleMonths, payments] = await Promise.all([
    // Right now (not tied to the chosen dates)
    q(`SELECT
        COALESCE(sum(balance_due_pkr) FILTER (WHERE balance_due_pkr > 0), 0) AS outstanding,
        count(*) FILTER (WHERE balance_due_pkr > 0)::int AS owing,
        count(*) FILTER (WHERE status IN ${OPEN_WORK} OR status = 'Out for Delivery')::int AS in_progress,
        count(*) FILTER (WHERE status IN ${OPEN_WORK} AND delivery_date BETWEEN ${TODAY} AND ${TODAY} + 7)::int AS due_week,
        count(*) FILTER (WHERE status IN ${OPEN_WORK} AND delivery_date < ${TODAY})::int AS overdue
      FROM orders o WHERE ${LIVE}`),
    // The chosen dates and the period before
    periodTotals(P.from, P.to),
    P.all ? [{ sales: 0, orders: 0, pr: 0, pr_value: 0, collected: 0 }] : periodTotals(P.prevFrom, P.prevTo),
    series(P.from, P.to),
    P.all ? [] : series(P.prevFrom, P.prevTo),
    q(`SELECT status, count(*)::int AS n FROM orders WHERE status <> 'Cancelled' AND order_date BETWEEN '${P.from}' AND '${P.to}' GROUP BY status`),
    q(`SELECT COALESCE(c.name, 'Separates') AS name, sum(i.quantity)::int AS pieces, COALESCE(sum(i.quantity * i.unit_price_pkr), 0) AS revenue
       FROM order_items i JOIN orders o ON o.id = i.order_id AND ${LIVE} AND ${SALE} AND o.order_date BETWEEN '${P.from}' AND '${P.to}'
       LEFT JOIN products p ON p.id = i.product_id LEFT JOIN collections c ON c.id = p.collection_id
       WHERE i.product_id IS NOT NULL GROUP BY 1 ORDER BY pieces DESC, revenue DESC LIMIT 8`),
    q(`SELECT p.id, p.name, p.image_url, sum(i.quantity)::int AS pieces, COALESCE(sum(i.quantity * i.unit_price_pkr), 0) AS revenue
       FROM order_items i JOIN orders o ON o.id = i.order_id AND ${LIVE} AND ${SALE} AND o.order_date BETWEEN '${P.from}' AND '${P.to}'
       JOIN products p ON p.id = i.product_id
       GROUP BY p.id ORDER BY pieces DESC, revenue DESC LIMIT 6`),
    q(`SELECT COALESCE(NULLIF(trim(channel), ''), 'Other') AS name, count(*)::int AS orders, COALESCE(sum(amount_pkr), 0) AS revenue
       FROM orders o WHERE ${LIVE} AND ${SALE} AND o.order_date BETWEEN '${P.from}' AND '${P.to}' GROUP BY 1 ORDER BY revenue DESC, orders DESC`),
    q(`SELECT CASE WHEN ${TODAY} - COALESCE(order_date, created_at::date) <= 30 THEN '0–30 days'
                   WHEN ${TODAY} - COALESCE(order_date, created_at::date) <= 60 THEN '31–60 days' ELSE '60+ days' END AS bucket,
              count(*)::int AS orders, sum(balance_due_pkr) AS amount
       FROM orders o WHERE ${LIVE} AND balance_due_pkr > 0 GROUP BY 1`),
    q(`SELECT o.id, o.order_number, o.status, o.delivery_date, c.name AS customer, o.delivery_date < ${TODAY} AS overdue
       FROM orders o JOIN customers c ON c.id = o.customer_id
       WHERE o.status IN ${OPEN_WORK} AND o.delivery_date IS NOT NULL AND o.delivery_date <= ${TODAY} + 14
       ORDER BY o.delivery_date LIMIT 10`),
    q(`SELECT r.id, r.name, r.currency,
              count(*) FILTER (WHERE d.status = 'At Store')::int AS at_store,
              COALESCE(sum(d.price) FILTER (WHERE d.status = 'At Store'), 0) AS stock_value,
              count(*) FILTER (WHERE d.status = 'Sold')::int AS unpaid,
              COALESCE(sum(d.net_to_koko) FILTER (WHERE d.status = 'Sold'), 0) AS owed,
              count(*) FILTER (WHERE d.status IN ('Sold','Paid') AND date_trunc('month', d.sold_on) = date_trunc('month', ${TODAY}))::int AS sold_month,
              COALESCE(sum(d.net_to_koko) FILTER (WHERE d.status IN ('Sold','Paid') AND date_trunc('month', d.sold_on) = date_trunc('month', ${TODAY})), 0) AS net_month,
              (SELECT COALESCE(sum(amount), 0) FROM reseller_payments rp WHERE rp.reseller_id = r.id AND date_trunc('month', rp.paid_on) = date_trunc('month', ${TODAY})) AS received_month,
              (SELECT sum(amount_pkr) FROM reseller_payments rp WHERE rp.reseller_id = r.id AND date_trunc('month', rp.paid_on) = date_trunc('month', ${TODAY})) AS received_month_pkr
       FROM resellers r LEFT JOIN consignment_items_detail d ON d.reseller_id = r.id
       GROUP BY r.id ORDER BY r.name`),
    // Reseller sales by the month they sold in, and each payment with the month it settles
    q(`SELECT reseller_id, to_char(sold_on, 'YYYY-MM') AS month, count(*)::int AS pieces,
              sum(net_to_koko) AS payable, COALESCE(sum(net_to_koko) FILTER (WHERE status = 'Paid'), 0) AS paid
       FROM consignment_items_detail WHERE status IN ('Sold','Paid') AND sold_on IS NOT NULL
       GROUP BY 1, 2`),
    q(`SELECT rp.reseller_id, rp.id, rp.paid_on::text AS paid_on, rp.amount, rp.amount_pkr,
              to_char(COALESCE(rp.period,
                (SELECT mode() WITHIN GROUP (ORDER BY date_trunc('month', ci.sold_on)) FROM consignment_items ci WHERE ci.payment_id = rp.id),
                date_trunc('month', rp.paid_on)), 'YYYY-MM') AS month
       FROM reseller_payments rp ORDER BY rp.paid_on DESC, rp.id DESC`),
  ])

  const money = can(user, 'dashboard:money')
  const fcMoney = money && can(user, 'fc:money')
  const m = (v) => (money ? num(v) : null)
  const k = kpi[0]
  const order = ['0–30 days', '31–60 days', '60+ days']

  // Last 3 sale months per reseller: payable, received (AED and PKR) and whether it's settled
  const resellerMonths = (rid) => {
    const rows = new Map()
    saleMonths.filter((r) => r.reseller_id === rid).forEach((r) => rows.set(r.month, { month: r.month, pieces: r.pieces, payable: num(r.payable), due: num(r.payable) - num(r.paid), received: 0, receivedPkr: null }))
    payments.filter((p) => p.reseller_id === rid).forEach((p) => {
      if (!rows.has(p.month)) rows.set(p.month, { month: p.month, pieces: 0, payable: 0, due: 0, received: 0, receivedPkr: null })
      const r = rows.get(p.month)
      r.received += num(p.amount)
      if (p.amount_pkr != null) r.receivedPkr = (r.receivedPkr || 0) + num(p.amount_pkr)
    })
    return [...rows.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 3).map((r) => ({
      month: r.month, pieces: r.pieces, payable: Math.round(r.payable * 100) / 100, received: r.received, receivedPkr: r.receivedPkr,
      status: !r.pieces || r.due < 0.5 ? 'Paid' : r.due < r.payable - 0.5 ? 'Part paid' : 'Due',
    }))
  }
  const lastPayment = (rid) => {
    const p = payments.find((x) => x.reseller_id === rid)
    return p ? { paidOn: p.paid_on, amount: num(p.amount), amountPkr: p.amount_pkr == null ? null : num(p.amount_pkr), month: p.month } : null
  }

  const totals = (t) => ({
    sales: m(t.sales), orders: t.orders, averageOrder: t.orders ? m(Math.round(num(t.sales) / t.orders)) : m(0),
    pr: t.pr, prValue: m(t.pr_value), collected: m(t.collected),
  })
  return {
    today,
    range: { from: P.from, to: P.to, days: P.days, prevFrom: P.prevFrom, prevTo: P.prevTo, bucket, all: !!P.all },
    showMoney: money,
    period: totals(now[0]),
    previous: totals(prev[0]),
    kpis: {
      outstanding: m(k.outstanding), owingOrders: k.owing,
      inProgress: k.in_progress, dueThisWeek: k.due_week, overdue: k.overdue,
    },
    // Sales over the chosen dates, with the period before laid over it point for point
    series: curSeries.map((r, i) => ({ at: r.at, sales: m(r.sales), orders: r.orders, collected: m(r.collected),
      prevAt: prevSeries.at(i)?.at ?? null, prevSales: m(prevSeries.at(i)?.sales ?? 0), prevOrders: prevSeries.at(i)?.orders ?? 0 })),
    statuses: Object.fromEntries(statuses.map((r) => [r.status, r.n])),
    collections: collections.map((r) => ({ name: r.name, pieces: r.pieces, revenue: m(r.revenue) })),
    products: products.map((r) => ({ id: r.id, name: r.name, imageUrl: r.image_url, pieces: r.pieces, revenue: m(r.revenue) })),
    channels: channels.map((r) => ({ name: r.name, orders: r.orders, revenue: m(r.revenue) })),
    aging: order.map((b) => { const r = aging.find((x) => x.bucket === b); return { bucket: b, orders: r?.orders || 0, amount: m(r?.amount || 0) } }),
    upcoming: upcoming.map((r) => ({ id: r.id, orderNumber: r.order_number, status: r.status, deliveryDate: iso(r.delivery_date), customer: r.customer, overdue: r.overdue })),
    resellers: can(user, 'fc:read') ? resellers.map((r) => ({
      id: r.id, name: r.name, currency: r.currency, atStore: r.at_store, unpaid: r.unpaid, soldThisMonth: r.sold_month,
      stockValue: fcMoney ? num(r.stock_value) : null, owed: fcMoney ? num(r.owed) : null, netThisMonth: fcMoney ? num(r.net_month) : null,
      receivedThisMonth: fcMoney ? num(r.received_month) : null, receivedThisMonthPkr: fcMoney ? num(r.received_month_pkr) : null,
      months: fcMoney ? resellerMonths(r.id) : [], lastPayment: fcMoney ? lastPayment(r.id) : null,
    })) : [],
  }
}
