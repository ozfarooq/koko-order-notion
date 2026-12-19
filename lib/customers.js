// Customer list, profile, edit and merge.
import { neon } from '@neondatabase/serverless'
import { HttpError, assertId, num, blank, listOrders } from './db.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)

const SORTS = {
  recent: 'max(o.order_date) DESC NULLS LAST, c.name',
  spend: 'total_spend DESC, c.name',
  balance: 'balance DESC, c.name',
  orders: 'order_count DESC, c.name',
  name: 'lower(c.name)',
}

const toCustomer = (r) => ({
  id: r.id, name: r.name, phone: r.phone || '', email: r.email || '', address: r.address || '', city: r.city || '', country: r.country || '',
  orderCount: r.order_count, totalSpend: num(r.total_spend), balance: num(r.balance),
  firstOrder: r.first_order, lastOrder: r.last_order, references: r.refs || [], createdAt: r.created_at,
})

const CUSTOMER_SELECT = `
  SELECT c.id, c.name, c.phone, c.email, c.address, c.city, c.country, c.created_at,
         count(o.id)::int AS order_count,
         min(o.order_date)::text AS first_order, max(o.order_date)::text AS last_order,
         COALESCE(sum(o.amount_pkr) FILTER (WHERE o.status NOT IN ('Cancelled', 'Returned')), 0) AS total_spend,
         COALESCE(sum(o.balance_due_pkr) FILTER (WHERE o.status <> 'Cancelled' AND o.balance_due_pkr > 0), 0) AS balance,
         array_remove(array_agg(DISTINCT o.reference), NULL) AS refs
  FROM customers c LEFT JOIN orders o ON o.customer_id = c.id`

export async function customerList({ q = '', sort = 'recent' } = {}) {
  const term = q.trim()
  const like = `%${term}%`
  const db = (_sql ??= neon(process.env.DATABASE_URL))
  const rows = await db.query(
    `${CUSTOMER_SELECT}
     WHERE $1 = '' OR c.name ILIKE $2 OR c.phone ILIKE $2 OR c.city ILIKE $2 OR c.country ILIKE $2 OR c.email ILIKE $2
     GROUP BY c.id ORDER BY ${SORTS[sort] || SORTS.recent} LIMIT 1000`,
    [term, like])
  return rows.map(toCustomer)
}

export async function customerProfile(id) {
  assertId(id, 'Customer')
  const db = (_sql ??= neon(process.env.DATABASE_URL))
  const [row] = await db.query(`${CUSTOMER_SELECT} WHERE c.id = $1 GROUP BY c.id`, [id])
  if (!row) throw new HttpError(404, 'Customer not found')
  const orders = await listOrders({ customerId: id })
  // Latest order that has measurements filled in
  const withMeasurements = orders.find((o) => Object.values(o.measurements || {}).some((v) => String(v || '').trim()))
  // Products this customer buys most
  const counts = {}
  orders.filter((o) => o.status !== 'Cancelled').forEach((o) => o.items.forEach((i) => {
    counts[i.product] ??= { product: i.product, imageUrl: i.imageUrl, quantity: 0, sizes: new Set() }
    counts[i.product].quantity += i.quantity
    if (i.size) counts[i.product].sizes.add(i.size)
  }))
  return {
    ...toCustomer(row),
    orders,
    latestMeasurements: withMeasurements ? { orderNumber: withMeasurements.orderNumber, orderId: withMeasurements.id, ...withMeasurements.measurements } : null,
    favourites: Object.values(counts).sort((a, b) => b.quantity - a.quantity).slice(0, 5).map((f) => ({ ...f, sizes: [...f.sizes] })),
  }
}

export async function updateCustomer(id, body) {
  assertId(id, 'Customer')
  if (body.name !== undefined && !blank(body.name)) throw new HttpError(400, 'Name is required')
  const rows = await sql`
    UPDATE customers SET
      name    = COALESCE(${blank(body.name)}, name),
      phone   = CASE WHEN ${body.phone !== undefined} THEN ${blank(body.phone)} ELSE phone END,
      email   = CASE WHEN ${body.email !== undefined} THEN ${blank(body.email)} ELSE email END,
      address = CASE WHEN ${body.address !== undefined} THEN ${blank(body.address)} ELSE address END,
      city    = CASE WHEN ${body.city !== undefined} THEN ${blank(body.city)} ELSE city END,
      country = CASE WHEN ${body.country !== undefined} THEN ${blank(body.country)} ELSE country END
    WHERE id = ${id} RETURNING id`
  if (!rows.length) throw new HttpError(404, 'Customer not found')
  return customerProfile(id)
}

// Move every order from `sourceId` to `targetId`, keep the target's details (filling any blanks
// from the source), then delete the source record.
export async function mergeCustomers(sourceId, targetId) {
  assertId(sourceId, 'Customer')
  assertId(targetId, 'Customer')
  if (sourceId === targetId) throw new HttpError(400, 'Choose a different customer to merge into')
  const [source] = await sql`SELECT * FROM customers WHERE id = ${sourceId}`
  const [target] = await sql`SELECT * FROM customers WHERE id = ${targetId}`
  if (!source || !target) throw new HttpError(404, 'Customer not found')
  const db = (_sql ??= neon(process.env.DATABASE_URL))
  const [moved] = await db.transaction([
    db`UPDATE orders SET customer_id = ${targetId} WHERE customer_id = ${sourceId} RETURNING id`,
    db`UPDATE customers SET
         phone = COALESCE(phone, ${source.phone}), email = COALESCE(email, ${source.email}),
         address = COALESCE(address, ${source.address}), city = COALESCE(city, ${source.city}), country = COALESCE(country, ${source.country})
       WHERE id = ${targetId}`,
    db`DELETE FROM customers WHERE id = ${sourceId}`,
  ])
  return { merged: source.name, into: target.name, ordersMoved: moved.length, customer: await customerProfile(targetId) }
}

// Cities picked out of an address when the city field is empty (longest names first, so "Rahim Yar Khan" beats "Khan")
const KNOWN_CITIES = ['Rahim Yar Khan', 'Dera Ghazi Khan', 'Dera Ismail Khan', 'Mandi Bahauddin', 'Toba Tek Singh', 'Karachi', 'Lahore', 'Islamabad', 'Rawalpindi',
  'Faisalabad', 'Multan', 'Peshawar', 'Quetta', 'Sialkot', 'Gujranwala', 'Hyderabad', 'Sargodha', 'Bahawalpur', 'Sukkur', 'Abbottabad', 'Gujrat', 'Jhelum',
  'Sahiwal', 'Mardan', 'Larkana', 'Sheikhupura', 'Okara', 'Mirpur', 'Muzaffarabad', 'Gilgit', 'Kasur', 'Chakwal', 'Wah Cantt', 'Daska', 'Gwadar', 'Nawabshah',
  'Mingora', 'Murree', 'Attock', 'Khanewal', 'Vehari', 'Jhang', 'Chiniot', 'Hafizabad', 'Narowal', 'Mianwali', 'Kohat', 'Dubai', 'Abu Dhabi', 'Sharjah', 'London', 'Toronto']
  .sort((x, y) => y.length - x.length)
const cityIn = (text) => {
  const t = ` ${String(text || '').toLowerCase().replace(/[^a-z]+/g, ' ')} `
  return KNOWN_CITIES.find((c) => t.includes(` ${c.toLowerCase()} `)) || null
}
const titled = (c) => String(c).trim().toLowerCase().replace(/\b\w/g, (x) => x.toUpperCase())

// The Customers page's picture: customers by city (the latest order's delivery city, else the customer's own, else one
// named in the address), new customers by the month of their first order (last 12 months), and how many came back
export async function customerInsights() {
  const rows = await sql`
    SELECT c.id, nullif(trim(lo.delivery_city), '') AS order_city, nullif(trim(c.city), '') AS own_city,
           coalesce(nullif(trim(lo.delivery_country), ''), nullif(trim(c.country), ''), 'Pakistan') AS country,
           concat_ws(' ', lo.delivery_address, c.address) AS address,
           count(o.id) FILTER (WHERE o.status NOT IN ('Cancelled', 'Returned'))::int AS orders,
           coalesce(sum(o.amount_pkr) FILTER (WHERE o.status NOT IN ('Cancelled', 'Returned')), 0) AS spend,
           to_char(min(o.order_date), 'YYYY-MM') AS first
    FROM customers c LEFT JOIN orders o ON o.customer_id = c.id
    LEFT JOIN LATERAL (SELECT delivery_city, delivery_country, delivery_address FROM orders WHERE customer_id = c.id ORDER BY order_date DESC, created_at DESC LIMIT 1) lo ON true
    GROUP BY c.id, lo.delivery_city, lo.delivery_country, lo.delivery_address`
  const buyers = rows.filter((r) => r.orders > 0)
  const byCity = new Map()
  for (const r of buyers) {
    const raw = r.order_city || r.own_city
    const city = raw ? titled(raw) : cityIn(r.address)
    const key = `${city || ''}|${r.country}`
    const g = byCity.get(key) || { city, country: r.country, customers: 0, orders: 0, spend: 0 }
    g.customers += 1; g.orders += r.orders; g.spend += num(r.spend) || 0
    byCity.set(key, g)
  }
  const [t] = await sql`SELECT to_char((now() AT TIME ZONE 'Asia/Karachi')::date, 'YYYY-MM') AS m`
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(`${t.m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 11 + i); return d.toISOString().slice(0, 7) })
  return {
    buyers: buyers.length,
    repeat: buyers.filter((r) => r.orders > 1).length,
    cities: [...byCity.values()].sort((x, y) => y.customers - x.customers || y.spend - x.spend),
    newByMonth: months.map((m) => ({ month: m, customers: buyers.filter((r) => r.first === m).length })),
  }
}
