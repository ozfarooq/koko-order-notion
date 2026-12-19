import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { motion } from 'framer-motion'
import { LayoutDashboard, AlertTriangle, CalendarCheck, ArrowRight, CheckCircle2 } from 'lucide-react'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, PieChart, Pie, Cell } from 'recharts'
import { getFinanceOverview } from '../../data/finance'
import { PageHeader, SkeletonCards, StatCard, AnimatedNumber, fmtDate } from '../../ui/kit'
import { listParent, listItem } from '../../ui/motion'
import { fmtRs, safePaisa } from './shared'

const rs = (v) => safePaisa(v) / 100
const compact = (n) => (Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)))
const SPEND = ['#7B2D45', '#C9A96E', '#A9506B', '#DDC79C', '#5B2034', '#A39BA8']

// Sales and profit over six months, on the dark tile
function Trend({ d }) {
  const data = d.trend.map((m) => ({ month: m.month, revenue: rs(m.revenue), profit: rs(m.profit) }))
  const label = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })
  const profitable = [...data].reverse().findIndex((m) => m.profit <= 0)
  const run = profitable === -1 ? data.filter((m) => m.revenue || m.profit).length : profitable
  return (
    <motion.section variants={listItem} className="tile-ink p-4 sm:p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-display text-[17px] font-semibold">Sales and Profit</h2>
          <p className="muted-ink text-xs">Last 6 months, from the books</p>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          {run > 1 && <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 font-semibold text-emerald-300">Profitable {run} months running</span>}
          <span className="muted-ink flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-gold-300" />Sales</span>
          <span className="muted-ink flex items-center gap-1"><span className="h-0.5 w-3 rounded bg-plum-300" />Profit</span>
        </div>
      </div>
      <div className="mt-3 h-60">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
            <defs>
              <linearGradient id="fin-rev" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#C9A96E" stopOpacity={0.35} /><stop offset="100%" stopColor="#C9A96E" stopOpacity={0} /></linearGradient>
              <linearGradient id="fin-pro" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#D99DB0" stopOpacity={0.3} /><stop offset="100%" stopColor="#D99DB0" stopOpacity={0} /></linearGradient>
            </defs>
            <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
            <XAxis dataKey="month" tickFormatter={label} tick={{ fontSize: 11, fill: 'rgba(244,239,242,0.5)' }} axisLine={false} tickLine={false} />
            <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: 'rgba(244,239,242,0.5)' }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(v, n) => [`Rs ${Math.round(v).toLocaleString('en-PK')}`, n === 'revenue' ? 'Sales' : 'Profit']} labelFormatter={(m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} />
            <Area type="monotone" dataKey="revenue" stroke="#DDC79C" strokeWidth={2.5} fill="url(#fin-rev)" animationDuration={1000} style={{ filter: 'drop-shadow(0 0 6px rgba(201,169,110,0.5))' }} />
            <Area type="monotone" dataKey="profit" stroke="#D99DB0" strokeWidth={2} fill="url(#fin-pro)" animationDuration={1000} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </motion.section>
  )
}

// Where this year's money went: the biggest costs, the rest together
function Spend({ d }) {
  const all = d.spend.map((a) => ({ name: a.name, v: rs(a.amount) })).filter((a) => a.v > 0).sort((a, b) => b.v - a.v)
  const rows = all.length > 6 ? [...all.slice(0, 5), { name: 'Everything else', v: all.slice(5).reduce((t, a) => t + a.v, 0) }] : all
  const total = rows.reduce((t, a) => t + a.v, 0)
  return (
    <motion.section variants={listItem} className="panel p-4 sm:p-5">
      <h2 className="font-display text-[17px] font-semibold text-ink">Where the Money Goes</h2>
      <p className="text-xs text-muted">Costs this fiscal year, from {fmtDate(d.yearToDate.from)}</p>
      {!total ? <p className="py-12 text-center text-sm text-muted">No costs posted yet.</p> : <>
        <div className="relative mx-auto mt-3 h-40 max-w-[12rem]">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={rows} dataKey="v" nameKey="name" innerRadius="68%" outerRadius="96%" paddingAngle={2} cornerRadius={4} stroke="none" startAngle={90} endAngle={-270} animationDuration={900}>
                {rows.map((r, i) => <Cell key={r.name} fill={SPEND[i]} />)}
              </Pie>
              <Tooltip formatter={(v, n) => [`Rs ${Math.round(v).toLocaleString('en-PK')}`, n]} />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <p className="text-[10px] text-muted">Total</p>
            <p className="font-display text-base font-semibold tabular-nums text-ink">Rs <AnimatedNumber value={total} format={compact} /></p>
          </div>
        </div>
        <ul className="mt-3 space-y-1.5 text-xs">
          {rows.map((r, i) => (
            <li key={r.name} className="flex items-center gap-2">
              <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ background: SPEND[i] }} />
              <span className="min-w-0 flex-1 truncate text-muted">{r.name}</span>
              <span className="font-semibold tabular-nums text-ink">Rs {Math.round(r.v).toLocaleString('en-PK')}</span>
              <span className="w-8 text-right tabular-nums text-faint">{Math.round((r.v / total) * 100)}%</span>
            </li>
          ))}
        </ul>
      </>}
    </motion.section>
  )
}

const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

// One screen for the owner: money, what is owed either way, profit, and what needs doing
export default function Overview() {
  const [d, setD] = useState(null)
  useEffect(() => { getFinanceOverview().then(setD).catch((e) => toast.error(e.message)) }, [])
  const todo = d ? [
    d.attention.postingProblems && { to: '/finance/sales', text: `${d.attention.postingProblems} order or reseller posting${d.attention.postingProblems === 1 ? '' : 's'} failed` },
    d.attention.inbox && { to: '/finance/inbox', text: `${d.attention.inbox} receipt${d.attention.inbox === 1 ? '' : 's'} waiting in the inbox` },
    d.attention.claimsWaiting && { to: '/finance/claims', text: `${d.attention.claimsWaiting} studio claim${d.attention.claimsWaiting === 1 ? '' : 's'} to approve` },
    d.attention.bankUnmatched && { to: '/finance/bank', text: `${d.attention.bankUnmatched} bank line${d.attention.bankUnmatched === 1 ? '' : 's'} not matched` },
    ...(d.attention.taxDue || []).map((t) => ({ to: '/finance/tax?tab=calendar', text: `${t.title}: ${t.overdue ? 'overdue since' : 'due'} ${fmtDate(t.dueOn)}` })),
    ...d.attention.monthsToClose.map((m) => ({ to: '/finance/close', text: `${m.name} has ended and is not closed yet` })),
  ].filter(Boolean) : []
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Finance" title="Overview" icon={LayoutDashboard} subtitle={d ? `As at ${fmtDate(d.asOf)}` : ''} />
      {!d ? <SkeletonCards count={8} /> : <>
        <section className="space-y-2">
          <h2 className="section-title">Money</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard dark label="Bank and cash" value={rs(d.cashTotal)} prefix="Rs " sub={d.cash.filter((c) => c.code !== '1150').map((c) => `${c.code} ${fmtRs(c.balance, { decimals: false })}`).join(' · ')} />
            <StatCard label="Owed to Koko" value={rs(d.receivables.net)} prefix="Rs " sub={`resellers ${fmtRs(d.receivables.resellers, { decimals: false })} · less allowance ${fmtRs(d.receivables.allowance, { decimals: false })}`} />
            <StatCard label="Koko owes" value={rs(d.payables.total)} prefix="Rs " sub={`suppliers ${fmtRs(d.payables.suppliers, { decimals: false })} · claims ${fmtRs(d.payables.claims, { decimals: false })} · wages ${fmtRs(d.payables.wages, { decimals: false })}`} />
            <StatCard label="Customer advances held" value={rs(d.advances)} prefix="Rs " sub={safePaisa(d.refunds) ? `refunds due ${fmtRs(d.refunds, { decimals: false })}` : 'paid before the order is ready'} />
          </div>
        </section>
        {d.trend && (
          <motion.div variants={listParent} initial="hidden" animate="show" className="grid gap-4 lg:grid-cols-3">
            <Trend d={d} />
            <Spend d={d} />
          </motion.div>
        )}
        <section className="space-y-2">
          <h2 className="section-title">Profit</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[['This month', d.thisMonth, monthLabel(d.thisMonth.month)], ['Last month', d.lastMonth, monthLabel(d.lastMonth.month)], ['Fiscal year to date', d.yearToDate, `from ${fmtDate(d.yearToDate.from)}`]].map(([label, p, sub]) => (
              <StatCard key={label} label={`${label}: profit`} value={rs(p.profit)} prefix="Rs " tone={safePaisa(p.profit) < 0 ? 'red' : 'default'}
                sub={`${sub} · sales ${fmtRs(p.revenue, { decimals: false })}${p.grossMargin != null ? ` · gross margin ${p.grossMargin}%` : ''}`} />
            ))}
            <StatCard label="Stock (last valuation)" value={rs(d.stock)} prefix="Rs " sub={`directors: Omer ${fmtRs(d.directors.omer, { decimals: false })} · Usman ${fmtRs(d.directors.usman, { decimals: false })}`} />
          </div>
          <p className="text-[11px] text-muted">Profit for a month is complete once that month's entries are run (stock value, depreciation, allowance). Director balances: positive = Koko owes the director.</p>
        </section>
        <section className="space-y-2">
          <h2 className="section-title">Needs attention</h2>
          {todo.length === 0 ? <p className="card flex items-center gap-2 px-4 py-3 text-sm text-muted"><CheckCircle2 size={15} className="text-emerald-600" />Nothing waiting.</p> : (
            <div className="card divide-y divide-line">
              {todo.map((t) => (
                <Link key={t.text} to={t.to} className="group flex items-center gap-3 px-4 py-2.5 text-sm text-ink transition hover:bg-subtle">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/30"><AlertTriangle size={14} /></span><span className="flex-1">{t.text}</span><ArrowRight size={14} className="text-faint transition group-hover:translate-x-0.5 group-hover:text-accent" />
                </Link>
              ))}
            </div>
          )}
        </section>
        {d.months.length > 0 && (
          <section className="space-y-2">
            <h2 className="section-title">Months</h2>
            <div className="flex flex-wrap gap-1.5">
              {d.months.map((m) => (
                <Link key={m.month} to="/finance/close" title={m.closedWithOpenItems ? 'Closed with items open' : m.status}
                  className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${m.status === 'Open' ? 'text-ink-soft ring-line' : 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950/40 dark:text-emerald-300'}`}>
                  {m.name}{m.status !== 'Open' && ` · ${m.status.toLowerCase()}`}
                </Link>
              ))}
              <Link to="/finance/close" className="inline-flex items-center gap-1 px-2 text-xs text-accent"><CalendarCheck size={13} />Month-end close</Link>
            </div>
          </section>
        )}
      </>}
    </div>
  )
}
