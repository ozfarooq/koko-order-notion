import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { LayoutDashboard, TrendingUp, TrendingDown, Wallet, Scissors, CalendarClock, AlertTriangle, Store, RefreshCw, Shirt } from 'lucide-react'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, Cell } from 'recharts'
import { getDashboard } from '../data/storage'
import { PageHeader, StatCard, SkeletonCards, Skeleton, ErrorBanner, money, fmtDate } from '../ui/kit'
import { listParent, listItem } from '../ui/motion'
import StatusBadge from '../components/StatusBadge'
import { monthShort as monthYear, monthLabel, PayBadge } from './resellers/months'
import { titleCase } from '../ui/text'
import { useNewLook, lookClass } from '../ui/look'

const STATUS_HEX = {
  New: '#C9A96E', 'In Tailoring': '#E39B2B', Ready: '#7B2D45', 'Payment Pending': '#B45309',
  Paid: '#15803D', 'Out for Delivery': '#7A7480', Returned: '#A8A29E', Cancelled: '#D9473A',
}
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const monthShort = (k) => new Date(`${k}-01`).toLocaleDateString('en-PK', { month: 'short' })

function Panel({ title, sub, children, className = '', action }) {
  return (
    <motion.section variants={listItem} className={`card p-4 sm:p-5 ${className}`}>
      <div className="d-panel-head mb-4 flex items-start justify-between gap-3">
        <div><h2 className="font-display text-[17px] font-semibold text-ink">{titleCase(title)}</h2>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
        {action}
      </div>
      {children}
    </motion.section>
  )
}

// Horizontal bar list (collections, references, products) — no chart library needed
function Bars({ rows, value, label, right, tone = 'bg-plum-500' }) {
  const max = Math.max(1, ...rows.map(value))
  return (
    <ul className="space-y-2.5">
      {rows.map((r, i) => (
        <li key={i}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><span className="truncate text-ink">{label(r)}</span><span className="whitespace-nowrap text-xs text-muted">{right(r)}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-subtle2">
            <motion.div className={`h-full rounded-full ${tone}`} initial={{ width: 0 }} animate={{ width: `${(value(r) / max) * 100}%` }} transition={{ duration: 0.8, delay: i * 0.05, ease: [0.22, 1, 0.36, 1] }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

// ── Date range, as on Shopify ────────────────────────────────────────────
const pkToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const PRESETS = [
  { key: 'today', label: 'Today', range: (t) => ({ from: t, to: t }) },
  { key: 'yesterday', label: 'Yesterday', range: (t) => ({ from: shift(t, -1), to: shift(t, -1) }) },
  { key: '7', label: 'Last 7 days', range: (t) => ({ from: shift(t, -6), to: t }) },
  { key: '15', label: 'Last 15 days', range: (t) => ({ from: shift(t, -14), to: t }) },
  { key: '30', label: 'Last 30 days', range: (t) => ({ from: shift(t, -29), to: t }) },
  { key: 'all', label: 'All time', range: () => ({ all: '1' }) },
  { key: 'custom', label: 'Custom' },
]
const PREF = 'koko-dashboard-range'
const readPref = () => { try { return JSON.parse(localStorage.getItem(PREF)) || null } catch { return null } }
const savePref = (v) => { try { localStorage.setItem(PREF, JSON.stringify(v)) } catch { /* private mode */ } }
const dayLabel = (d, opts = { day: 'numeric', month: 'short' }) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-PK', { ...opts, timeZone: 'UTC' })
const rangeLabel = (r) => (r.from === r.to ? dayLabel(r.from, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : `${dayLabel(r.from, r.from.slice(0, 4) === r.to.slice(0, 4) ? undefined : { day: 'numeric', month: 'short', year: 'numeric' })} – ${dayLabel(r.to, { day: 'numeric', month: 'short', year: 'numeric' })}`)
const change = (now, before) => (before ? Math.round(((now - before) / before) * 100) : now ? null : 0)

function RangePicker({ preset, custom, onPreset, onCustom }) {
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <div className="d-tabs no-scrollbar flex min-w-0 max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
        {PRESETS.map((p) => (
          <button key={p.key} onClick={() => onPreset(p.key)} aria-pressed={preset === p.key}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${preset === p.key ? 'bg-plum-700 text-white shadow-sm' : 'text-muted hover:bg-subtle hover:text-ink'}`}>
            {p.label}
          </button>
        ))}
      </div>
      {preset === 'custom' && (
        <div className="flex items-center gap-2 text-xs">
          <input type="date" className="input w-auto py-1.5" value={custom.from} max={custom.to || undefined} onChange={(e) => onCustom({ ...custom, from: e.target.value })} />
          <span className="text-muted">to</span>
          <input type="date" className="input w-auto py-1.5" value={custom.to} min={custom.from || undefined} max={pkToday()} onChange={(e) => onCustom({ ...custom, to: e.target.value })} />
        </div>
      )}
    </div>
  )
}

// A figure for the chosen dates, with the change against the period before (Shopify style)
function Metric({ label, value, before, isMoney, note }) {
  const c = before === undefined ? null : change(value || 0, before || 0)
  const up = c != null && c > 0, down = c != null && c < 0
  return (
    <motion.div variants={listItem} className="card p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <p className="font-display text-lg font-semibold tabular-nums text-ink sm:text-2xl">{isMoney ? money(value) : (value || 0).toLocaleString()}</p>
        {c != null && c !== 0 && (
          <span className={`flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-emerald-600' : down ? 'text-rose-600' : 'text-muted'}`}>
            {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{Math.abs(c)}%
          </span>
        )}
      </div>
      <p className="mt-0.5 text-[11px] text-faint">{note ?? `${isMoney ? money(before) : (before || 0).toLocaleString()} the period before`}</p>
    </motion.div>
  )
}

function ChartTip({ active, payload, showMoney, byDay }) {
  if (!active || !payload?.length) return null
  const p = payload[0].payload
  const when = (d) => (d ? (byDay ? dayLabel(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : new Date(`${d}-01T00:00:00Z`).toLocaleDateString('en-PK', { month: 'long', year: 'numeric', timeZone: 'UTC' })) : '')
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="font-semibold text-ink">{when(p.at)}</p>
      <p className="text-plum-700 dark:text-plum-300">{showMoney ? `${money(p.sales)} · ` : ''}{p.orders} order{p.orders === 1 ? '' : 's'}</p>
      {p.prevAt && <p className="mt-1 text-muted">{when(p.prevAt)}: {showMoney ? `${money(p.prevSales)} · ` : ''}{p.prevOrders} order{p.prevOrders === 1 ? '' : 's'}</p>}
    </div>
  )
}

export default function Dashboard() {
  const [newLook, toggleLook] = useNewLook()
  const lineColour = newLook ? '#D98AA2' : '#7B2D45'   // Koko wine, as it reads on Dusk's slate
  const saved = readPref()
  const [preset, setPreset] = useState(saved?.preset || '30')
  const [custom, setCustom] = useState(saved?.custom || { from: shift(pkToday(), -29), to: pkToday() })
  const [d, setD] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const range = preset === 'custom' ? custom : PRESETS.find((p) => p.key === preset).range(pkToday())
  const key = range.all ? 'all' : `${range.from}|${range.to}`
  const load = useCallback(() => {
    if (!range.all && (!range.from || !range.to)) return
    setLoading(true)
    getDashboard(range).then((x) => { setD(x); setError(null) }).catch((e) => setError(e.message)).finally(() => setLoading(false))
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [load])
  useEffect(() => { savePref({ preset, custom }) }, [preset, custom])

  const k = d?.kpis
  const now = d?.period, before = d?.previous
  const byDay = d?.range.bucket === 'day'
  const statusRows = d ? Object.keys(STATUS_HEX).map((s) => ({ status: s, n: d.statuses[s] || 0 })).filter((r) => r.n > 0) : []
  const agingTotal = d ? d.aging.reduce((s, a) => s + (a.amount || 0), 0) : 0
  const tick = (v) => (byDay ? dayLabel(v) : monthShort(v))
  const span = d ? rangeLabel(d.range) : ''
  const all = !!d?.range.all
  const prevSpan = d && !all ? rangeLabel({ from: d.range.prevFrom, to: d.range.prevTo }) : ''
  const cmp = (v) => (all ? undefined : v)
  const since = all ? `Since the first order, ${dayLabel(d.range.from, { day: 'numeric', month: 'short', year: 'numeric' })}` : undefined

  return (
    <div className={newLook ? `${lookClass(newLook)} min-h-full` : ''}>
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      {/* The new look: the date joins the subtitle (no eyebrow, no icon tile) */}
      <PageHeader eyebrow={newLook ? undefined : d ? fmtDate(d.today, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Overview'} title="Dashboard" icon={newLook ? undefined : LayoutDashboard}
        subtitle={newLook && d ? `${fmtDate(d.today, { weekday: 'long', day: 'numeric', month: 'long' })}. How Koko Atelier is doing at a glance.` : 'How Koko Atelier is doing at a glance'}
        actions={<>
          <button type="button" onClick={toggleLook} aria-pressed={newLook} className="d-look-switch">{newLook ? 'Back to the current look' : 'Try the new look'}</button>
          <button className="btn-secondary" onClick={load} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />Refresh</button>
        </>} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
        {d && <p className="text-xs text-muted">{all ? `All time: ${span}` : span}{!all && <span className="text-faint"> · compared with {prevSpan}</span>}</p>}
      </div>
      <ErrorBanner onRetry={load}>{error}</ErrorBanner>

      {!d ? <><SkeletonCards /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-80 lg:col-span-2" /><Skeleton className="h-80" /></div></> : (
        <motion.div variants={listParent} initial="hidden" animate="show" className={`space-y-6 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {d.showMoney && <Metric label="Sales" value={now.sales} before={cmp(before.sales)} isMoney note={since} />}
            <Metric label="Orders" value={now.orders} before={cmp(before.orders)} note={since} />
            {d.showMoney && <Metric label="Average order value" value={now.averageOrder} before={cmp(before.averageOrder)} isMoney note={since} />}
            {d.showMoney && <Metric label="Money received" value={now.collected} before={cmp(before.collected)} isMoney note={since} />}
            {!d.showMoney && <Metric label="PR gifts sent" value={now.pr} before={cmp(before.pr)} note={since} />}
          </div>
          {d.showMoney && now.pr > 0 && <p className="-mt-3 text-xs text-muted">{now.pr} PR gift{now.pr === 1 ? '' : 's'} ({money(now.prValue)}) sent in these dates, not counted as sales.</p>}

          <div>
            <p className="mb-2 font-label text-[11px] font-semibold uppercase tracking-[0.18em] text-muted">Right now</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
              {d.showMoney
                ? <StatCard label="Balance outstanding" value={k.outstanding} prefix="PKR " tone={k.outstanding ? 'red' : 'green'} icon={Wallet} sub={k.owingOrders ? `${k.owingOrders} order${k.owingOrders === 1 ? '' : 's'} owe` : 'Everyone has paid'} />
                : <StatCard label="Orders with balance" value={k.owingOrders} tone="red" icon={Wallet} />}
              <StatCard label="In progress" value={k.inProgress} icon={Scissors} sub="New, tailoring, ready, out for delivery" />
              <StatCard label="Due this week" value={k.dueThisWeek} tone={k.overdue ? 'orange' : 'gold'} icon={k.overdue ? AlertTriangle : CalendarClock} sub={k.overdue ? `${k.overdue} overdue` : 'Nothing overdue'} />
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title={d.showMoney ? 'Sales over time' : 'Orders over time'} sub={all ? `${span}, by month of order date` : `${span}, by order date · dashed line = ${prevSpan}`} className="lg:col-span-2">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.series} margin={{ top: 4, right: 4, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={lineColour} stopOpacity={0.35} /><stop offset="100%" stopColor={lineColour} stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-line" vertical={false} />
                    <XAxis dataKey="at" tickFormatter={tick} minTickGap={24} tick={{ fontSize: 11, fill: 'currentColor' }} className="text-faint" axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: 'currentColor' }} className="text-faint" axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip content={<ChartTip showMoney={d.showMoney} byDay={byDay} />} />
                    {!all && <Area type="monotone" dataKey={d.showMoney ? 'prevSales' : 'prevOrders'} stroke="#B8A487" strokeWidth={1.75} strokeDasharray="5 4" fill="none" isAnimationActive={false} />}
                    <Area type="monotone" dataKey={d.showMoney ? 'sales' : 'orders'} stroke={lineColour} strokeWidth={2.5} fill="url(#rev)" isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Orders by status" sub={`Orders placed ${span}`}>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusRows} layout="vertical" margin={{ top: 0, right: 36, left: 0, bottom: 0 }}>
                    <XAxis type="number" hide allowDecimals={false} />
                    <YAxis type="category" dataKey="status" width={110} tick={{ fontSize: 11, fill: 'currentColor' }} className="text-muted" axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: 'rgba(216,195,165,0.25)' }} formatter={(v) => [`${v} orders`, '']} separator="" />
                    <Bar dataKey="n" radius={[0, 6, 6, 0]} barSize={16} label={{ position: 'right', fontSize: 11, fill: 'currentColor' }}>
                      {statusRows.map((r) => <Cell key={r.status} fill={STATUS_HEX[r.status]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Upcoming deliveries" sub="Open orders due in the next 2 weeks" className="lg:col-span-2" action={<Link to="/kanban" className="text-xs font-semibold text-accent">Status board →</Link>}>
              {d.upcoming.length === 0 ? <p className="py-6 text-center text-sm text-muted">No deliveries due in the next two weeks.</p> : (
                <ul className="divide-y divide-line">
                  {d.upcoming.map((o) => (
                    <li key={o.id}>
                      <Link to={`/orders/${o.id}`} className="flex items-center gap-3 py-2.5 transition hover:bg-subtle/50">
                        <div className={`w-14 flex-shrink-0 rounded-lg py-1 text-center ${o.overdue ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' : 'bg-subtle text-ink'}`}>
                          <p className="text-[10px] font-semibold uppercase">{fmtDate(o.deliveryDate, { month: 'short' })}</p>
                          <p className="font-display text-lg font-semibold leading-none">{fmtDate(o.deliveryDate, { day: 'numeric' })}</p>
                        </div>
                        <div className="min-w-0 flex-1"><p className="truncate font-medium text-ink">{o.customer}</p><p className="text-xs text-muted">{o.orderNumber}{o.overdue ? ' · overdue' : ''}</p></div>
                        <StatusBadge status={o.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="Unpaid balances by age" sub="Since the order date">
              {d.aging.every((a) => !a.orders) ? (
                <div className="flex flex-col items-center py-8 text-center"><Wallet className="mb-2 text-emerald-600" /><p className="text-sm font-medium text-ink">All balances are cleared</p><p className="text-xs text-muted">Nothing is owed right now.</p></div>
              ) : (
                <ul className="space-y-3">
                  {d.aging.map((a, i) => (
                    <li key={a.bucket} className="flex items-center gap-3">
                      <span className={`h-9 w-1.5 rounded-full ${['bg-amber-400', 'bg-orange-500', 'bg-rose-600'][i]}`} />
                      <div className="flex-1"><p className="text-sm font-medium text-ink">{a.bucket}</p><p className="text-xs text-muted">{a.orders} order{a.orders === 1 ? '' : 's'}</p></div>
                      {d.showMoney && <p className="font-display text-lg font-semibold text-ink">{money(a.amount)}</p>}
                    </li>
                  ))}
                  {d.showMoney && <li className="border-t border-line pt-2 text-right text-xs text-muted">Total {money(agingTotal)}</li>}
                </ul>
              )}
            </Panel>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <Panel title="Best collections" sub={`Pieces sold, ${span}`}>
              <Bars rows={d.collections} value={(r) => r.pieces} label={(r) => r.name} right={(r) => `${r.pieces} pcs${d.showMoney ? ` · ${money(r.revenue)}` : ''}`} />
            </Panel>
            <Panel title="Best sellers" sub={`Top products by pieces sold, ${span}`}>
              <ul className="space-y-2.5">
                {d.products.map((p, i) => (
                  <li key={p.id}>
                    <Link to={`/catalogue/products/${p.id}`} className="flex items-center gap-3 rounded-lg transition hover:bg-subtle/50">
                      <span className="w-4 text-center font-display text-lg text-faint">{i + 1}</span>
                      <div className="h-11 w-9 flex-shrink-0 overflow-hidden rounded bg-subtle2">{p.imageUrl ? <img src={p.imageUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Shirt size={14} className="m-auto mt-3 text-faint" />}</div>
                      <p className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{p.name}</p>
                      <p className="text-right text-xs text-muted">{p.pieces} pcs{d.showMoney && <><br />{money(p.revenue)}</>}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Sales by channel" sub={`Where orders were placed, ${span}`}>
              {d.channels.length === 0 ? <p className="py-6 text-center text-sm text-muted">No sales in these dates.</p>
                : <Bars rows={d.channels} value={(r) => (d.showMoney ? r.revenue : r.orders)} label={(r) => r.name}
                    right={(r) => `${r.orders} order${r.orders === 1 ? '' : 's'}${d.showMoney ? ` · ${money(r.revenue)}` : ''}`} tone="bg-gold-400" />}
            </Panel>
          </div>

          {d.resellers.length > 0 && (
            <Panel title="Resellers" sub="Consignment stock and what is owed to Koko">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {d.resellers.map((r) => (
                  <Link key={r.id} to={`/resellers/${r.id}`} className="rounded-xl border border-line p-4 transition hover:border-plum-300 hover:shadow-sm">
                    <div className="mb-3 flex items-center gap-2"><Store size={16} className="text-gold-600" /><p className="font-display text-lg font-semibold text-ink">{r.name}</p></div>
                    <dl className="grid grid-cols-3 gap-2 text-xs">
                      <div><dt className="text-muted">At store</dt><dd className="font-display text-[17px] font-semibold text-ink">{r.atStore}</dd>{r.stockValue != null && <dd className="text-faint">{r.currency} {r.stockValue.toLocaleString()}</dd>}</div>
                      <div><dt className="text-muted">Sold, unpaid</dt><dd className="font-display text-[17px] font-semibold text-orange-600">{r.unpaid}</dd>{r.owed != null && <dd className="text-faint">{r.currency} {Math.round(r.owed).toLocaleString()}</dd>}</div>
                      <div><dt className="text-muted">Sold this month</dt><dd className="font-display text-[17px] font-semibold text-emerald-700 dark:text-emerald-400">{r.soldThisMonth}</dd>{r.netThisMonth != null && <dd className="text-faint">{r.currency} {Math.round(r.netThisMonth).toLocaleString()}</dd>}</div>
                    </dl>
                    {r.months?.length > 0 && (
                      <div className="mt-3 space-y-1.5 border-t border-line pt-2.5">
                        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Sales by month</p>
                        {r.months.map((m) => (
                          <div key={m.month} className="text-xs tabular-nums">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-ink">{monthYear(m.month)}</span>
                              <PayBadge status={m.status} />
                            </div>
                            <p className="text-muted">
                              {m.pieces ? `${m.pieces} sold · ${r.currency} ${Math.round(m.payable).toLocaleString()} payable` : 'Payment only'}
                              {m.received > 0 && <> · <span className="text-emerald-700 dark:text-emerald-400">received {Math.round(m.received).toLocaleString()}</span>{m.receivedPkr != null && ` · PKR ${Math.round(m.receivedPkr).toLocaleString()}`}</>}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    {r.lastPayment && (
                      <p className="mt-2 text-xs text-muted">Last payment <span className="font-semibold text-ink">{fmtDate(r.lastPayment.paidOn)}</span> · {r.currency} {Math.round(r.lastPayment.amount).toLocaleString()}{r.lastPayment.amountPkr != null && ` · PKR ${Math.round(r.lastPayment.amountPkr).toLocaleString()}`} · for {monthLabel(r.lastPayment.month)}</p>
                    )}
                    {r.receivedThisMonth > 0 && (
                      <p className="mt-3 border-t border-line pt-2 text-xs text-muted">Received this month <span className="font-semibold text-emerald-700 dark:text-emerald-400">{r.currency} {Math.round(r.receivedThisMonth).toLocaleString()}</span>{r.receivedThisMonthPkr != null && <> · <span className="font-semibold text-ink">PKR {Math.round(r.receivedThisMonthPkr).toLocaleString()}</span> in the bank</>}</p>
                    )}
                  </Link>
                ))}
              </div>
            </Panel>
          )}
        </motion.div>
      )}
    </div>
    </div>
  )
}
