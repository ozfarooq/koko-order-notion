import { useCallback, useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import { TrendingUp, TrendingDown, Wallet, Scissors, CalendarClock, AlertTriangle, Store, RefreshCw, Shirt, ShoppingBag, Receipt, Banknote, Gift, Sparkles, ArrowUpRight, Sun, Moon, Sunrise } from 'lucide-react'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell, ReferenceDot } from 'recharts'
import { getDashboard, getNotifications } from '../data/storage'
import { useAuth } from '../auth/AuthContext'
import { StatCard, SkeletonCards, Skeleton, ErrorBanner, AnimatedNumber, money, fmtDate } from '../ui/kit'
import { listParent, listItem } from '../ui/motion'
import StatusBadge from '../components/StatusBadge'
import { monthShort as monthYear, monthLabel, PayBadge } from './resellers/months'
import { titleCase } from '../ui/text'

const STATUS_HEX = {
  New: '#C9A96E', 'In Tailoring': '#E39B2B', Ready: '#7B2D45', 'Payment Pending': '#B45309',
  Paid: '#15803D', 'Out for Delivery': '#7A7480', Returned: '#A8A29E', Cancelled: '#D9473A',
}
const compact = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const monthShort = (k) => new Date(`${k}-01`).toLocaleDateString('en-PK', { month: 'short' })

function Panel({ title, sub, children, className = '', action }) {
  return (
    <motion.section variants={listItem} className={`panel p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div><h2 className="font-display text-[17px] font-semibold text-ink">{titleCase(title)}</h2>{sub && <p className="text-xs text-muted">{sub}</p>}</div>
        {action}
      </div>
      {children}
    </motion.section>
  )
}

// Horizontal bar list (collections, references, products) — no chart library needed
function Bars({ rows, value, label, right, tone = 'bg-gradient-to-r from-plum-500 to-plum-300' }) {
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
      <div className="no-scrollbar flex min-w-0 max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
        {PRESETS.map((p) => (
          <button key={p.key} onClick={() => onPreset(p.key)}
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

// A small trend line for a figure (no axes, just the shape)
function Spark({ data, color }) {
  const id = `sp${useId().replace(/:/g, '')}`
  if (!data || data.length < 2) return null
  return (
    <div className="h-10 w-24 flex-shrink-0 sm:w-28">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity={0.35} /><stop offset="100%" stopColor={color} stopOpacity={0} /></linearGradient></defs>
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={1.75} fill={`url(#${id})`} animationDuration={900} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

function Change({ c }) {
  if (c == null || c === 0) return null
  return <span className={c > 0 ? 'chip-up' : 'chip-down'}>{c > 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}{Math.abs(c)}%</span>
}

// A figure for the chosen dates, with the change against the period before (Shopify style) and its trend
function Metric({ label, icon: Icon, value, before, isMoney, note, spark, dark }) {
  const c = before === undefined ? null : change(value || 0, before || 0)
  return (
    <motion.div variants={listItem} whileHover={{ y: -3 }} transition={{ duration: 0.2 }} className={`${dark ? 'tile-ink' : 'panel'} p-4 sm:p-5`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`flex min-w-0 items-center gap-2 text-xs font-medium ${dark ? 'muted-ink' : 'text-muted'}`}>
          {Icon && <span className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg ${dark ? 'bg-white/10 text-gold-300' : 'bg-plum-50 text-plum-600 dark:bg-plum-900/40 dark:text-plum-300'}`}><Icon size={14} /></span>}
          <span className="truncate">{label}</span>
        </span>
        <Change c={c} />
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <p className={`font-display text-xl font-semibold leading-none tabular-nums sm:text-[1.65rem] ${dark ? '' : 'text-ink'}`}>
            {isMoney && <span className={`mr-1 text-xs font-medium ${dark ? 'muted-ink' : 'text-muted'}`}>PKR</span>}<AnimatedNumber value={value || 0} />
          </p>
          <p className={`mt-1.5 truncate text-[11px] ${dark ? 'muted-ink' : 'text-faint'}`}>{note ?? `${isMoney ? money(before) : (before || 0).toLocaleString()} the period before`}</p>
        </div>
        <div className="hidden sm:block"><Spark data={spark} color={dark ? '#DDC79C' : '#7B2D45'} /></div>
      </div>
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

const greeting = () => {
  const h = Number(new Date().toLocaleString('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Karachi' }))
  return h < 12 ? ['Good morning', Sunrise] : h < 17 ? ['Good afternoon', Sun] : ['Good evening', Moon]
}

// What the bell says needs doing, shown under the greeting
function useTodos() {
  const [todos, setTodos] = useState([])
  useEffect(() => { getNotifications().then((r) => setTodos(r?.todos || [])).catch(() => {}) }, [])
  return todos
}

export default function Dashboard() {
  const { user } = useAuth()
  const todos = useTodos()
  const [hello, HelloIcon] = greeting()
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
  const spark = (fn) => d?.series.map((p) => ({ v: fn(p) || 0 }))
  const metric = d?.showMoney ? 'sales' : 'orders'
  const peak = d?.series.reduce((best, p) => (p[metric] > (best?.[metric] || 0) ? p : best), null)
  const statusTotal = statusRows.reduce((t, r) => t + r.n, 0)
  const periodTotal = d ? (d.showMoney ? now.sales : now.orders) : 0
  const span = d ? rangeLabel(d.range) : ''
  const all = !!d?.range.all
  const prevSpan = d && !all ? rangeLabel({ from: d.range.prevFrom, to: d.range.prevTo }) : ''
  const cmp = (v) => (all ? undefined : v)
  const since = all ? `Since the first order, ${dayLabel(d.range.from, { day: 'numeric', month: 'short', year: 'numeric' })}` : undefined

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-2xl leading-tight text-ink sm:text-[1.9rem]">
            <HelloIcon size={22} className="text-gold-500" />{hello}{user?.name ? `, ${user.name.split(' ')[0]}` : ''}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {fmtDate(d?.today || new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}
            {todos.length > 0 && <> · <span className="font-medium text-accent">{todos.length} thing{todos.length === 1 ? '' : 's'} need{todos.length === 1 ? 's' : ''} you today</span></>}
          </p>
          {todos.length > 0 && (
            <div className="no-scrollbar mt-2.5 flex gap-2 overflow-x-auto">
              {todos.slice(0, 4).map((t, i) => (
                <Link key={i} to={t.link || '/'} className="group inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-plum-100 bg-plum-50/70 px-3 py-1 text-xs font-medium text-plum-700 transition hover:border-plum-300 hover:bg-plum-50 dark:border-plum-800 dark:bg-plum-900/30 dark:text-plum-200">
                  <Sparkles size={12} className="text-gold-500" />{t.title}<ArrowUpRight size={12} className="opacity-50 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:opacity-100" />
                </Link>
              ))}
            </div>
          )}
        </div>
        <button className="btn-secondary self-start sm:self-auto" onClick={load} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />Refresh</button>
      </motion.div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <RangePicker preset={preset} custom={custom} onPreset={setPreset} onCustom={setCustom} />
        {d && <p className="text-xs text-muted">{all ? `All time: ${span}` : span}{!all && <span className="text-faint"> · compared with {prevSpan}</span>}</p>}
      </div>
      <ErrorBanner onRetry={load}>{error}</ErrorBanner>

      {!d ? <><SkeletonCards /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-80 lg:col-span-2" /><Skeleton className="h-80" /></div></> : (
        <motion.div variants={listParent} initial="hidden" animate="show" className={`space-y-6 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {d.showMoney && <Metric dark icon={Banknote} label="Sales" value={now.sales} before={cmp(before.sales)} isMoney note={since} spark={spark((p) => p.sales)} />}
            <Metric dark={!d.showMoney} icon={ShoppingBag} label="Orders" value={now.orders} before={cmp(before.orders)} note={since} spark={spark((p) => p.orders)} />
            {d.showMoney && <Metric icon={Receipt} label="Average order value" value={now.averageOrder} before={cmp(before.averageOrder)} isMoney note={since} spark={spark((p) => (p.orders ? p.sales / p.orders : 0))} />}
            {d.showMoney && <Metric icon={Wallet} label="Money received" value={now.collected} before={cmp(before.collected)} isMoney note={since} spark={spark((p) => p.collected)} />}
            {!d.showMoney && <Metric icon={Gift} label="PR gifts sent" value={now.pr} before={cmp(before.pr)} note={since} />}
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
            <motion.section variants={listItem} className="tile-ink p-4 sm:p-5 lg:col-span-2">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[17px] font-semibold">{d.showMoney ? 'Sales Over Time' : 'Orders Over Time'}</h2>
                  <p className="muted-ink text-xs">{all ? `${span}, by month of order date` : `${span}, by order date`}</p>
                </div>
                <div className="text-right">
                  <p className="font-display text-xl font-semibold tabular-nums">{d.showMoney ? money(periodTotal) : `${periodTotal} orders`}</p>
                  {!all && <p className="muted-ink flex items-center justify-end gap-3 text-[11px]"><span className="flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-gold-300" />This period</span><span className="flex items-center gap-1"><span className="w-3 border-t border-dashed border-white/40" />{prevSpan}</span></p>}
                </div>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={d.series} margin={{ top: 22, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#C9A96E" stopOpacity={0.38} /><stop offset="60%" stopColor="#7B2D45" stopOpacity={0.18} /><stop offset="100%" stopColor="#7B2D45" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="at" tickFormatter={tick} minTickGap={24} tick={{ fontSize: 11, fill: 'rgba(244,239,242,0.45)' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: 'rgba(244,239,242,0.45)' }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip content={<ChartTip showMoney={d.showMoney} byDay={byDay} />} cursor={{ stroke: 'rgba(221,199,156,0.4)', strokeWidth: 1 }} />
                    {!all && <Area type="monotone" dataKey={d.showMoney ? 'prevSales' : 'prevOrders'} stroke="rgba(244,239,242,0.35)" strokeWidth={1.5} strokeDasharray="5 4" fill="none" isAnimationActive={false} />}
                    <Area type="monotone" dataKey={metric} stroke="#DDC79C" strokeWidth={2.5} fill="url(#rev)" animationDuration={1100} style={{ filter: 'drop-shadow(0 0 6px rgba(201,169,110,0.55))' }} />
                    {peak && peak[metric] > 0 && (
                      <ReferenceDot x={peak.at} y={peak[metric]} r={4.5} fill="#DDC79C" stroke="#1C1A1F" strokeWidth={2}
                        label={{ value: byDay ? 'Best day' : 'Best month', position: 'top', offset: 10, fill: '#F4EFF2', fontSize: 11, fontWeight: 600 }} />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </motion.section>

            <Panel title="Orders by status" sub={`Orders placed ${span}`}>
              {statusTotal === 0 ? <p className="py-16 text-center text-sm text-muted">No orders in these dates.</p> : <>
                <div className="relative h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={statusRows} dataKey="n" nameKey="status" innerRadius="70%" outerRadius="94%" paddingAngle={2} cornerRadius={5} stroke="none" startAngle={90} endAngle={-270} animationDuration={900}>
                        {statusRows.map((r) => <Cell key={r.status} fill={STATUS_HEX[r.status]} />)}
                      </Pie>
                      <Tooltip formatter={(v, n) => [`${v} orders`, n]} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <p className="font-display text-3xl font-semibold leading-none text-ink"><AnimatedNumber value={statusTotal} /></p>
                    <p className="mt-1 text-[11px] text-muted">orders</p>
                  </div>
                </div>
                <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                  {statusRows.map((r) => (
                    <li key={r.status} className="flex items-center gap-2">
                      <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: STATUS_HEX[r.status] }} />
                      <span className="flex-1 truncate text-muted">{r.status}</span>
                      <span className="font-semibold tabular-nums text-ink">{r.n}</span>
                    </li>
                  ))}
                </ul>
              </>}
            </Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Upcoming deliveries" sub="Open orders due in the next 2 weeks" className="lg:col-span-2" action={<Link to="/kanban" className="text-xs font-semibold text-accent">Status board →</Link>}>
              {d.upcoming.length === 0 ? <p className="py-6 text-center text-sm text-muted">No deliveries due in the next two weeks.</p> : (
                <ul className="divide-y divide-line">
                  {d.upcoming.map((o) => (
                    <li key={o.id}>
                      <Link to={`/orders/${o.id}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-subtle/70">
                        <div className={`w-14 flex-shrink-0 rounded-lg py-1 text-center ${o.overdue ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' : 'bg-plum-950 text-[#F4EFF2] dark:bg-plum-900'}`}>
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
                  <li className="flex h-2.5 overflow-hidden rounded-full bg-subtle2">
                    {d.aging.map((a, i) => (
                      <motion.span key={a.bucket} className={['bg-amber-400', 'bg-orange-500', 'bg-rose-600'][i]} initial={{ width: 0 }}
                        animate={{ width: `${(d.showMoney ? (agingTotal ? a.amount / agingTotal : 0) : a.orders / Math.max(1, d.aging.reduce((t, x) => t + x.orders, 0))) * 100}%` }}
                        transition={{ duration: 0.8, delay: 0.2 + i * 0.1, ease: [0.22, 1, 0.36, 1] }} />
                    ))}
                  </li>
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
                    right={(r) => `${r.orders} order${r.orders === 1 ? '' : 's'}${d.showMoney ? ` · ${money(r.revenue)}` : ''}`} tone="bg-gradient-to-r from-gold-500 to-gold-300" />}
            </Panel>
          </div>

          {d.resellers.length > 0 && (
            <Panel title="Resellers" sub="Consignment stock and what is owed to Koko">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {d.resellers.map((r) => (
                  <Link key={r.id} to={`/resellers/${r.id}`} className="rounded-xl border border-line bg-canvas/40 p-4 transition hover:-translate-y-0.5 hover:border-plum-300 hover:shadow-soft">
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
  )
}
