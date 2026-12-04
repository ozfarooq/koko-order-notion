// Reports: every report this login may open, grouped like the business (sales, orders, payments, finance,
// resellers, customers, inventory), with a search.
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { BarChart3, ShoppingBag, Scissors, Wallet, Landmark, Store, Users, Boxes, Search, ArrowRight } from 'lucide-react'
import { getReports } from '../../data/storage'
import { ErrorBanner, Skeleton } from '../../ui/kit'
import { listParent, listItem } from '../../ui/motion'
import { REPORT_GROUPS } from '../../app/nav'
import { titleCase } from '../../ui/text'

const GROUPS = [
  { name: 'Sales', icon: ShoppingBag, tone: 'from-plum-500 to-plum-400' },
  { name: 'Orders and production', icon: Scissors, tone: 'from-gold-500 to-gold-400' },
  { name: 'Payments', icon: Wallet, tone: 'from-emerald-600 to-emerald-400' },
  { name: 'Finance', icon: Landmark, tone: 'from-plum-700 to-plum-500' },
  { name: 'Resellers', icon: Store, tone: 'from-gold-600 to-gold-400' },
  { name: 'Customers', icon: Users, tone: 'from-plum-400 to-plum-300' },
  { name: 'Inventory', icon: Boxes, tone: 'from-stone-500 to-stone-400' },
]

export default function ReportsHome() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [q, setQ] = useState('')
  // /reports/g/sales shows one group (from the menu); /reports shows them all
  const { group: slug } = useParams()
  const only = REPORT_GROUPS.find((g) => g.slug === slug)?.name
  useEffect(() => { getReports().then(setData).catch((e) => setError(e.message)) }, [])
  const list = (data?.reports || []).filter((r) => !q || `${r.title} ${r.blurb} ${r.group}`.toLowerCase().includes(q.toLowerCase()))

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-soft">
        <div className="h-1.5 bg-gradient-to-r from-plum-500 via-plum-400 to-gold-400" />
        <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
          <div className="flex items-center gap-4">
            <img src="/brand/emblem.png" alt="" className="h-14 w-auto dark:hidden" />
            <img src="/brand/emblem-white.png" alt="" className="hidden h-14 w-auto dark:block" />
            <div>
              <p className="font-label text-[10px] font-semibold uppercase tracking-[0.22em] text-muted">Koko Atelier</p>
              <h1 className="flex items-center gap-2 font-display text-2xl font-semibold text-ink sm:text-[1.9rem]"><BarChart3 size={22} className="text-accent" />{only ? titleCase(`${only} reports`) : 'Reports'}</h1>
              <p className="text-sm text-muted">Charts and tables for any dates, ready to download as Excel or print as PDF</p>
            </div>
          </div>
          <label className="relative w-full sm:w-72">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
            <input className="input pl-8" placeholder="Find a report" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        </div>
      </div>
      <ErrorBanner>{error}</ErrorBanner>

      {!data ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div> : (
        <motion.div variants={listParent} initial="hidden" animate="show" className="space-y-7">
          {GROUPS.filter((g) => !only || g.name === only).map((g) => {
            const items = list.filter((r) => r.group === g.name)
            if (!items.length) return null
            return (
              <motion.section key={g.name} variants={listItem}>
                <h2 className="mb-3 flex items-center gap-2.5">
                  <span className={`flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br ${g.tone} text-white shadow-sm`}><g.icon size={16} /></span>
                  <span className="font-display text-lg font-semibold text-ink">{titleCase(g.name)}</span>
                  <span className="text-xs text-faint">{items.length}</span>
                </h2>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {items.map((r) => (
                    <Link key={r.id} to={`/reports/${r.id}`} className="group card flex items-start gap-3 p-4 transition hover:-translate-y-0.5 hover:border-plum-200 hover:shadow-lift">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-ink">{titleCase(r.title)}</p>
                        <p className="mt-0.5 text-xs text-muted">{r.blurb}</p>
                      </div>
                      <ArrowRight size={16} className="mt-1 flex-shrink-0 text-faint transition group-hover:translate-x-0.5 group-hover:text-accent" />
                    </Link>
                  ))}
                </div>
              </motion.section>
            )
          })}
          {only && <Link to="/reports" className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline">See all reports<ArrowRight size={14} /></Link>}
          {list.length === 0 && <p className="py-10 text-center text-sm text-muted">No report matches "{q}".</p>}
        </motion.div>
      )}
    </div>
  )
}
