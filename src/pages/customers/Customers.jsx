import { useEffect, useState, useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Contact, Search, Users, Wallet, Repeat, TrendingUp, MapPin } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, Tooltip } from 'recharts'
import { getCustomers, getCustomerInsights } from '../../data/storage'
import CityMap from './CityMap'
import { PageHeader, StatCard, SkeletonCards, SkeletonRows, EmptyState, ErrorBanner, Segmented, money, fmtDate } from '../../ui/kit'
import { listParent, listItem } from '../../ui/motion'

const SORTS = [
  { value: 'recent', label: 'Recent' }, { value: 'spend', label: 'Top spend' },
  { value: 'balance', label: 'Owes most' }, { value: 'orders', label: 'Most orders' }, { value: 'name', label: 'A–Z' },
]

export function Avatar({ name, size = 'md' }) {
  const s = size === 'lg' ? 'h-16 w-16 text-3xl' : 'h-10 w-10 text-lg'
  return <div className={`flex flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-plum-600 to-plum-800 font-display text-white ${s}`}>{(name || '?').trim()[0]?.toUpperCase()}</div>
}

const monthShort = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })

// Where customers are, and how many are new each month
function Insights({ d }) {
  const known = d.cities.filter((c) => c.city)
  const unknown = d.cities.filter((c) => !c.city).reduce((s, c) => s + c.customers, 0)
  const top = known.slice(0, 7)
  const max = Math.max(1, ...top.map((c) => c.customers))
  const newTotal = d.newByMonth.reduce((s, m) => s + m.customers, 0)
  return (
    <motion.div variants={listParent} initial="hidden" animate="show" className="grid gap-4 lg:grid-cols-3">
      <motion.section variants={listItem} className="tile-ink p-4 sm:p-5 lg:col-span-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="font-display text-[17px] font-semibold">Where Customers Are</h2><p className="muted-ink text-xs">By delivery city · {d.buyers} customers who have ordered</p></div>
          <p className="muted-ink flex items-center gap-1.5 text-[11px]"><span className="h-2 w-2 rounded-full bg-gold-300 shadow-[0_0_8px_#DDC79C]" />More customers, brighter glow</p>
        </div>
        <div className="mt-2 grid gap-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="aspect-[1.1] max-h-80 w-full"><CityMap cities={d.cities} /></div>
          <div className="flex flex-col justify-center">
            <p className="muted-ink mb-2 text-[10.5px] font-semibold uppercase tracking-[0.18em]">Top cities</p>
            <ul className="space-y-2.5">
              {top.map((c, i) => (
                <li key={`${c.city}${c.country}`}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-sm"><span className="flex min-w-0 items-center gap-1.5 truncate"><MapPin size={12} className="flex-shrink-0 text-gold-300" />{c.city}{c.country !== 'Pakistan' ? `, ${c.country}` : ''}</span><span className="muted-ink text-xs tabular-nums">{c.customers}</span></div>
                  <div className="h-1 overflow-hidden rounded-full bg-white/10">
                    <motion.div className="h-full rounded-full bg-gradient-to-r from-plum-400 to-gold-300" initial={{ width: 0 }} animate={{ width: `${(c.customers / max) * 100}%` }} transition={{ duration: 0.8, delay: 0.2 + i * 0.06, ease: [0.22, 1, 0.36, 1] }} />
                  </div>
                </li>
              ))}
            </ul>
            {unknown > 0 && <p className="muted-ink mt-3 text-[11px]">{unknown} customer{unknown === 1 ? ' has' : 's have'} no city on file.</p>}
          </div>
        </div>
      </motion.section>
      <motion.section variants={listItem} className="panel flex flex-col p-4 sm:p-5">
        <div className="flex items-start justify-between gap-2">
          <div><h2 className="font-display text-[17px] font-semibold text-ink">New Customers</h2><p className="text-xs text-muted">By month of their first order · last 12 months</p></div>
          <p className="font-display text-xl font-semibold tabular-nums text-ink">{newTotal}</p>
        </div>
        <div className="mt-3 h-44 flex-1">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.newByMonth} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
              <defs><linearGradient id="newc" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#A9506B" /><stop offset="100%" stopColor="#7B2D45" /></linearGradient></defs>
              <XAxis dataKey="month" tickFormatter={monthShort} interval={1} tick={{ fontSize: 10, fill: 'currentColor' }} className="text-faint" axisLine={false} tickLine={false} />
              <Tooltip cursor={{ fill: 'rgba(123,45,69,0.06)' }} formatter={(v) => [`${v} new`, '']} separator="" labelFormatter={(m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} />
              <Bar dataKey="customers" fill="url(#newc)" radius={[5, 5, 0, 0]} animationDuration={900} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-line pt-3 text-xs">
          <span className="text-muted">Came back for another order</span>
          <span className="font-semibold text-ink">{d.repeat} of {d.buyers} · {d.buyers ? Math.round((d.repeat / d.buyers) * 100) : 0}%</span>
        </div>
      </motion.section>
    </motion.div>
  )
}

export default function Customers() {
  const navigate = useNavigate()
  const [customers, setCustomers] = useState(null)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('recent')
  const [insights, setInsights] = useState(null)
  useEffect(() => { getCustomerInsights().then(setInsights).catch(() => {}) }, [])

  useEffect(() => {
    const t = setTimeout(() => {
      getCustomers({ q: query, sort }).then((c) => { setCustomers(c); setError(null) }).catch((e) => setError(e.message))
    }, query ? 200 : 0)
    return () => clearTimeout(t)
  }, [query, sort])

  const stats = useMemo(() => {
    const list = customers || []
    return {
      total: list.length,
      repeat: list.filter((c) => c.orderCount > 1).length,
      owing: list.filter((c) => c.balance > 0),
      spend: list.reduce((s, c) => s + c.totalSpend, 0),
    }
  }, [customers])

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Retail" title="Customers" icon={Contact} subtitle="Everyone who has ordered from Koko Atelier" />

      {!customers ? <SkeletonCards /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label={query ? 'Matching customers' : 'Customers'} value={stats.total} icon={Users} />
          <StatCard label="Repeat customers" value={stats.repeat} tone="plum" icon={Repeat} sub={stats.total ? `${Math.round((stats.repeat / stats.total) * 100)}% came back` : undefined} />
          <StatCard label="Owe a balance" value={stats.owing.length} tone="red" icon={Wallet} sub={money(stats.owing.reduce((s, c) => s + c.balance, 0))} />
          <StatCard label="Lifetime spend" value={stats.spend} prefix="PKR " tone="gold" icon={TrendingUp} />
        </div>
      )}

      {insights && !query && <Insights d={insights} />}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input pl-9" placeholder="Search by name, phone, city or email" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"><Segmented options={SORTS} value={sort} onChange={setSort} /></div>
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      {!customers ? <SkeletonRows rows={8} /> : customers.length === 0 ? (
        <EmptyState icon={Contact} title="No customers found" hint="Try a different name or phone number." />
      ) : (
        <div className="card overflow-hidden">
          <table className="hidden w-full md:table">
            <thead><tr className="bg-subtle/70">{['Customer', 'Contact', 'Orders', 'Spend', 'Balance', 'Last order'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
            <motion.tbody variants={listParent} initial="hidden" animate="show" className="divide-y divide-line">
              {customers.map((c) => (
                <motion.tr key={c.id} variants={listItem} onClick={() => navigate(`/customers/${c.id}`)} className="cursor-pointer transition hover:bg-plum-50/50 dark:hover:bg-plum-900/20">
                  <td className="td"><div className="flex items-center gap-3"><Avatar name={c.name} /><div className="min-w-0"><p className="truncate font-medium text-ink">{c.name}</p></div></div></td>
                  <td className="td text-xs"><p>{c.phone || '—'}</p><p className="text-faint">{c.city}</p></td>
                  <td className="td font-semibold text-ink">{c.orderCount}</td>
                  <td className="td whitespace-nowrap font-medium text-ink">{money(c.totalSpend)}</td>
                  <td className={`td whitespace-nowrap font-semibold ${c.balance > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-faint'}`}>{c.balance > 0 ? money(c.balance) : '—'}</td>
                  <td className="td whitespace-nowrap">{fmtDate(c.lastOrder)}</td>
                </motion.tr>
              ))}
            </motion.tbody>
          </table>
          <div className="divide-y divide-line md:hidden">
            {customers.map((c) => (
              <button key={c.id} onClick={() => navigate(`/customers/${c.id}`)} className="flex w-full items-center gap-3 p-4 text-left active:bg-subtle">
                <Avatar name={c.name} />
                <div className="min-w-0 flex-1"><p className="truncate font-medium text-ink">{c.name}</p><p className="truncate text-xs text-muted">{[c.phone, c.city].filter(Boolean).join(' · ')}</p></div>
                <div className="text-right text-xs"><p className="font-semibold text-ink">{money(c.totalSpend)}</p><p className={c.balance > 0 ? 'font-semibold text-rose-600' : 'text-faint'}>{c.balance > 0 ? `owes ${money(c.balance)}` : `${c.orderCount} order${c.orderCount === 1 ? '' : 's'}`}</p></div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
