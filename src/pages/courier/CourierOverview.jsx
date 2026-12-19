// Courier › Overview: where the parcels are, what the couriers still owe, what they paid and what needs a look
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Truck, AlertTriangle, ArrowRight } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts'
import { getCourierOverview } from '../../data/storage'
import { PageHeader, StatCard, SkeletonCards } from '../../ui/kit'
import { STAGES, StageBadge, pkr, day, SyncButton, payoutLink, CourierPicker, useCourierFilter } from './shared'

const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' })
const short = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))

export default function CourierOverview() {
  const [d, setD] = useState(null)
  const [courier, , keep] = useCourierFilter()
  const load = () => getCourierOverview(courier).then(setD).catch((e) => toast.error(e.message))
  useEffect(() => { setD(null); load() }, [courier]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Courier" title="Overview" icon={Truck} subtitle={d?.lastSync ? `Statuses last read from the couriers ${new Date(d.lastSync).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Parcels, payouts and what needs a look'}
        actions={<><CourierPicker /><SyncButton onDone={load} auto /></>} />
      {!d ? <SkeletonCards count={4} /> : <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard dark label="On the way" value={d.stages['Awaiting pickup'] + d.stages['In transit']} sub={`${d.stages['Awaiting pickup']} awaiting pickup · ${d.stages['In transit']} in transit`} />
          <StatCard label="Owed to you (delivered, not paid)" value={Math.round(d.awaitingPayout.expected)} prefix="PKR " tone="orange" sub={`${d.awaitingPayout.parcels} parcel${d.awaitingPayout.parcels === 1 ? '' : 's'} · ${pkr(d.awaitingPayout.collect)} collected${d.onTheWay?.payouts ? ` · ${pkr(d.onTheWay.paid)} processed, not in the bank yet` : ''}`} />
          <StatCard label="Paid this month" value={Math.round(d.month.paid)} prefix="PKR " tone="green" sub={`${d.month.payouts} payout${d.month.payouts === 1 ? '' : 's'} · charges ${pkr(d.month.charges)}`} />
          <StatCard label="Paid all time" value={Math.round(d.allTime.paid)} prefix="PKR " sub={`${d.allTime.payouts} payouts · ${pkr(d.allTime.collection)} collected`} />
        </div>

        <div className="flex flex-wrap gap-2">
          {STAGES.filter((s) => d.stages[s]).map((s) => (
            <Link key={s} to={`/courier/bookings?stage=${encodeURIComponent(s)}${keep ? `&${keep.slice(1)}` : ''}`} className="card flex items-center gap-2 px-3 py-2 text-sm transition hover:-translate-y-0.5 hover:shadow-lift">
              <StageBadge stage={s} /><span className="font-semibold tabular-nums text-ink">{d.stages[s]}</span>
            </Link>
          ))}
        </div>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <section className="card p-4 sm:p-5">
            <h2 className="mb-3 font-display text-[17px] font-semibold text-ink">Payouts by Month</h2>
            {d.byMonth.length ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={d.byMonth.slice(-12)} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-line" />
                    <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fontSize: 11 }} />
                    <YAxis tickFormatter={short} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v) => pkr(v)} labelFormatter={monthLabel} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="paid" name="Paid to bank" stackId="a" fill="#7B2D45" isAnimationActive={false} />
                    <Bar dataKey="charges" name="Charges + GST" stackId="a" fill="#C9A96E" isAnimationActive={false} />
                    <Bar dataKey="taxes" name="Taxes withheld" stackId="a" fill="#A9A3AE" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="py-10 text-center text-sm text-muted">No payouts yet. <Link to={`/courier/payments${keep}`} className="font-semibold text-accent">Add past payouts</Link></p>}
            {d.allTime.collection > 0 && (
              <p className="mt-3 text-xs text-muted">Of every PKR 100 collected, the courier keeps about PKR {((d.allTime.charges / d.allTime.collection) * 100).toFixed(1)} in charges and PKR {((d.allTime.taxes / d.allTime.collection) * 100).toFixed(1)} in withheld taxes (claimable as tax credit).</p>
            )}
          </section>

          <section className="card p-4 sm:p-5">
            <h2 className="mb-3 flex items-center gap-2 font-display text-[17px] font-semibold text-ink"><AlertTriangle size={16} className="text-amber-600" />Needs a Look</h2>
            {d.attention.length ? (
              <ul className="divide-y divide-line">
                {d.attention.slice(0, 12).map((a, i) => (
                  <li key={i} className="py-2">
                    <Link to={`/orders/${a.id}`} className="text-sm font-semibold text-accent hover:underline">{a.orderNumber}</Link>
                    <span className="text-sm text-muted"> · {a.customer}</span>
                    <p className="text-xs text-ink-soft">{a.why}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="py-6 text-center text-sm text-muted">Nothing needs a look. Every parcel is moving and paid on time.</p>}
          </section>
        </div>

        {d.recentPayouts.length > 0 && (
          <section className="card p-4 sm:p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-display text-[17px] font-semibold text-ink">Latest Payouts</h2>
              <Link to={`/courier/payments${keep}`} className="flex items-center gap-1 text-sm font-semibold text-accent">All payments<ArrowRight size={14} /></Link>
            </div>
            <ul className="divide-y divide-line">
              {d.recentPayouts.map((p) => (
                <li key={p.paymentId}>
                  <Link to={payoutLink(p.courier, p.paymentId)} className="flex items-center gap-3 py-2 text-sm hover:bg-subtle/60">
                    <span className="w-28 text-muted">{day(p.paidAt)}</span>
                    <span className="flex-1 font-semibold tabular-nums text-ink">{p.courierName} #{p.paymentId}<span className="ml-2 font-normal text-muted">{p.delivered} delivered{p.returned ? ` · ${p.returned} returned` : ''}</span></span>
                    {!p.received && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">{p.status || 'Not paid'} · not in the bank yet</span>}
                    <span className={`font-semibold tabular-nums ${p.received ? 'text-ink' : 'text-muted'}`}>{pkr(p.payable)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </>}
    </div>
  )
}
