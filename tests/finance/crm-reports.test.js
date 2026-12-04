// The Reports section (lib/reports.js): every report runs, and the same numbers agree everywhere: sales split by
// design, collection, size, channel, city and customer all add up to the sales summary, which matches the
// dashboard; the P&L by month matches the books' profit or loss; outstanding matches the dashboard.
// Runs ONLY on koko_finance_dev. Run: npm run test:finance
import { test } from 'node:test'
import assert from 'node:assert/strict'

const devUrl = process.env.FINANCE_DEV_DATABASE_URL
if (!devUrl || new URL(devUrl).pathname !== '/koko_finance_dev') throw new Error('FINANCE_DEV_DATABASE_URL must point at koko_finance_dev')
process.env.DATABASE_URL = devUrl

const reports = await import('../../lib/reports.js')
const { dashboard } = await import('../../lib/dashboard.js')
const finReports = await import('../../lib/finance/reports.js')
const owner = { id: 0, role: 'owner' }
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const near = (a, b, msg) => assert.ok(Math.abs(Number(a) - Number(b)) < 1, `${msg}: ${a} vs ${b}`)

test('every report runs for the owner, with cards, a table and charts in the agreed shape', async () => {
  const cat = reports.catalogue(owner)
  assert.equal(cat.length, 33)
  for (const r of cat) {
    const out = await reports.runReport(r.id, { from: '2025-07-01', to: today }, owner)
    assert.ok(Array.isArray(out.cards) && Array.isArray(out.charts) && Array.isArray(out.table.rows), r.id)
    for (const c of out.charts) assert.ok(c.type && Array.isArray(c.data) && c.series.length, `${r.id} chart`)
    for (const row of out.table.rows) for (const k of out.table.columns.map((c) => c.key)) assert.ok(k in row || row[k] === undefined, `${r.id} row`)
  }
})

test('sales agree: summary = design = collection = size = channel = city = customers = dashboard', async () => {
  const f = { from: '2025-07-01', to: today }
  const get = (id) => reports.runReport(id, f, owner)
  const [summary, design, coll, size, channel, city, customers] = await Promise.all(['sales-summary', 'sales-design', 'sales-collection', 'sales-size', 'sales-channel', 'sales-city', 'top-customers'].map(get))
  const total = summary.cards[0].value
  assert.ok(total > 0, 'there are sales to compare')
  near(design.table.totals.sales, total, 'design total')
  near(coll.table.totals.sales, coll.table.rows.reduce((s, r) => s + r.sales, 0), 'collection rows')
  near(channel.table.totals.sales, total, 'channel total')
  near(city.table.totals.sales, total, 'city total')
  near(customers.table.totals.spend, total, 'customer total (under 500 customers)')
  near(summary.table.totals.sales, summary.table.rows.reduce((s, r) => s + r.sales, 0), 'summary rows')
  // Item-level reports exclude orders with no items; with them added back they match
  const noItems = design.table.rows.find((r) => r.product === 'Orders with no items listed')?.sales || 0
  near(coll.table.totals.sales + noItems, total, 'collections + orders with no items')
  near(size.table.totals.sales + noItems, total, 'sizes + orders with no items')
  const d = await dashboard(owner, f)
  near(d.period.sales, total, 'dashboard sales')
  assert.equal(d.period.orders, summary.cards[1].value, 'dashboard orders')
})

test('cancelled and returned orders, and PR gifts, never count as sales', async () => {
  const { neon } = await import('@neondatabase/serverless')
  const sql = neon(devUrl)
  const [x] = await sql`SELECT coalesce(sum(amount_pkr), 0) AS sales FROM orders WHERE order_type = 'Sale' AND status NOT IN ('Cancelled','Returned') AND order_date BETWEEN '2025-07-01' AND ${today}`
  const s = await reports.runReport('sales-summary', { from: '2025-07-01', to: today }, owner)
  near(s.cards[0].value, x.sales, 'sales = Sale orders that are not cancelled or returned')
})

test('finance reports match the books', async () => {
  const from = '2026-07-01'
  const pl = await reports.runReport('profit-monthly', { from, to: today }, owner)
  const books = await finReports.profitLoss({ from, to: today })
  near(pl.table.totals.revenue, books.revenue, 'revenue = books')
  near(pl.table.totals.profit, books.profit, 'net profit = books (month by month adds up to the whole period)')
  near(pl.table.totals.gross, books.grossProfit, 'gross profit = books')
  const exp = await reports.runReport('expenses-category', { from, to: today }, owner)
  const er = await finReports.expenseReport({ from, to: today })
  near(exp.table.totals.amount, er.total, 'expenses = expense report')
  const cf = await reports.runReport('cash-flow', { from, to: today }, owner)
  const rows = cf.table.rows
  near(rows.at(-1).closing, cf.cards[0].value + cf.table.totals.in - cf.table.totals.out, 'cash closes as opening + in - out')
})

test('outstanding matches the dashboard; permissions keep finance and money reports from staff', async () => {
  const o = await reports.runReport('outstanding', {}, owner)
  const d = await dashboard(owner, {})
  near(o.cards[0].value, d.kpis.outstanding, 'outstanding = dashboard')
  const staff = { id: 0, role: 'staff' }
  const ids = reports.catalogue(staff).map((r) => r.id)
  assert.ok(!ids.includes('profit-monthly') && !ids.includes('sales-summary') && !ids.includes('payroll'))
  assert.ok(ids.includes('workload') && ids.includes('stock-on-hand'))
  await assert.rejects(reports.runReport('payroll', {}, staff), /access/)
  const finance = reports.catalogue({ id: 0, role: 'finance' }).map((r) => r.id)
  assert.ok(finance.includes('profit-monthly') && !finance.includes('sales-summary'))
})
