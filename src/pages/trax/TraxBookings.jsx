// Trax › Bookings: every parcel, organised by where it is and whether Trax has paid for it
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Truck, Search, Printer, FileSpreadsheet, Check } from 'lucide-react'
import { getTraxBookings } from '../../data/storage'
import { useAuth } from '../../auth/AuthContext'
import { PageHeader, Segmented, SkeletonRows, EmptyState } from '../../ui/kit'
import { printAirwayBills } from '../orders/TraxBooking'
import { STAGES, StageBadge, statusShort, pkr, day, SyncButton, toExcel } from './shared'

export default function TraxBookings() {
  const { can } = useAuth()
  const money = can('dashboard:money')
  const [rows, setRows] = useState(null)
  const [params, setParams] = useSearchParams()
  const stage = params.get('stage') || 'all'
  const pay = params.get('pay') || 'all'
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(new Set())
  const set = (k, v) => { const n = new URLSearchParams(params); if (v === 'all') n.delete(k); else n.set(k, v); setParams(n, { replace: true }) }
  const load = () => getTraxBookings().then(setRows).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [])

  const counts = useMemo(() => Object.fromEntries(STAGES.map((s) => [s, (rows || []).filter((r) => r.stage === s).length])), [rows])
  const shown = (rows || []).filter((r) => (stage === 'all' || r.stage === stage)
    && (pay === 'all' || (pay === 'paid' ? r.paidIn && !r.prepaid : !r.paidIn && !r.prepaid && r.stage === 'Delivered'))
    && (!q || `${r.orderNumber} ${r.customer} ${r.trackingNumber} ${r.city}`.toLowerCase().includes(q.toLowerCase())))
  const total = (k) => shown.reduce((t, r) => t + (Number(r[k]) || 0), 0)
  const toggle = (id) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })

  const excel = () => toExcel('Trax bookings',
    ['Booked', 'Order', 'Customer', 'City', 'Tracking', 'Trax status', 'Status date', 'Booked kg', 'Trax kg', ...(money ? ['COD', 'Charges', 'Expected payout', 'Paid in payout', 'Paid on'] : [])],
    shown.map((r) => [day(r.bookedAt || r.orderDate), r.orderNumber, r.customer, r.city, r.trackingNumber, statusShort(r.traxStatus), day(r.traxStatusAt), r.bookedWeight, r.traxWeight,
      ...(money ? [r.collect, r.charges, r.expected, r.paidIn?.paymentId || '', r.paidIn ? day(r.paidIn.paidAt) : ''] : [])]))

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Courier · Trax" title="Bookings" icon={Truck} subtitle={rows ? `${rows.length} parcel${rows.length === 1 ? '' : 's'} with a Trax tracking number` : ''}
        actions={<>
          {picked.size > 0 && <button className="btn-secondary" onClick={() => printAirwayBills([...picked])}><Printer size={15} />Print {picked.size} airway bill{picked.size === 1 ? '' : 's'}</button>}
          <button className="btn-secondary" onClick={excel} disabled={!shown.length}><FileSpreadsheet size={15} />Excel</button>
          <SyncButton onDone={load} />
        </>} />

      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={stage} onChange={(v) => set('stage', v)} options={[{ value: 'all', label: `All ${rows?.length ?? ''}` }, ...STAGES.filter((s) => counts[s] || s === stage).map((s) => ({ value: s, label: `${s} ${counts[s] ?? ''}` }))]} />
        {money && <Segmented value={pay} onChange={(v) => set('pay', v)} options={[{ value: 'all', label: 'Any payout' }, { value: 'awaiting', label: 'Awaiting payout' }, { value: 'paid', label: 'Paid out' }]} />}
        <label className="relative ml-auto w-full sm:w-64">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input pl-8" placeholder="Order, customer, tracking, city" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      {!rows ? <SkeletonRows rows={6} /> : !shown.length ? <EmptyState icon={Truck} title="No parcels here" hint={rows.length ? 'Try another filter' : 'Parcels appear here once an order is booked with Trax or has a tracking number'} /> : <>
        {/* Phone: cards */}
        <div className="space-y-2 md:hidden">
          {shown.map((r) => (
            <div key={r.id} className="card p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Link to={`/orders/${r.id}`} className="font-semibold text-accent">{r.orderNumber}</Link>
                  <p className="truncate text-sm text-ink">{r.customer}{r.city ? ` · ${r.city}` : ''}</p>
                  <p className="text-xs tabular-nums text-muted">{r.trackingNumber}</p>
                </div>
                <StageBadge stage={r.stage} />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span>{statusShort(r.traxStatus)} · {day(r.traxStatusAt)}</span>
                {money && <span>COD {pkr(r.collect)}</span>}
                {money && r.paidIn && <span className="font-semibold text-emerald-700 dark:text-emerald-300">Paid · #{r.paidIn.paymentId}</span>}
              </div>
            </div>
          ))}
        </div>
        {/* Desktop: table */}
        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead><tr>
              <th className="th w-8" />
              <th className="th">Booked</th><th className="th">Order</th><th className="th">Tracking</th><th className="th">Trax status</th>
              <th className="th text-right">Weight</th>
              {money && <><th className="th text-right">COD</th><th className="th text-right">Charges</th><th className="th text-right">Expected payout</th><th className="th">Payout</th></>}
            </tr></thead>
            <tbody className="divide-y divide-line">
              {shown.map((r) => (
                <tr key={r.id} className="hover:bg-subtle/60">
                  <td className="td">
                    <button onClick={() => toggle(r.id)} aria-label="Select" className={`flex h-4 w-4 items-center justify-center rounded border ${picked.has(r.id) ? 'border-accent bg-accent text-white' : 'border-line'}`}>{picked.has(r.id) && <Check size={11} />}</button>
                  </td>
                  <td className="td whitespace-nowrap text-muted">{day(r.bookedAt || r.orderDate)}</td>
                  <td className="td"><Link to={`/orders/${r.id}`} className="font-semibold text-accent hover:underline">{r.orderNumber}</Link><p className="text-xs text-muted">{r.customer}{r.city ? ` · ${r.city}` : ''}</p></td>
                  <td className="td whitespace-nowrap tabular-nums text-ink-soft">{r.trackingNumber}{r.bookedOnSonic && <p className="text-[10px] text-faint">booked on Sonic</p>}</td>
                  <td className="td"><StageBadge stage={r.stage} /><p className="mt-0.5 text-xs text-muted">{statusShort(r.traxStatus)} · {day(r.traxStatusAt)}</p></td>
                  <td className="td whitespace-nowrap text-right tabular-nums">
                    {r.bookedWeight ?? '—'}{r.traxWeight != null && r.traxWeight !== r.bookedWeight && <span className={r.traxWeight > r.bookedWeight ? ' font-semibold text-rose-600' : ''}> → {r.traxWeight}</span>} kg
                  </td>
                  {money && <>
                    <td className="td whitespace-nowrap text-right tabular-nums">{r.collect ? pkr(r.collect) : <span className="text-faint">{r.stage === 'Returned' ? 'Returned' : 'Prepaid'}</span>}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{pkr(r.charges)}{r.charges != null && !r.chargesFinal && <p className="text-[10px] text-faint">estimate</p>}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{r.prepaid
                      ? (r.charges != null ? <span className="text-muted">−{pkr(r.charges)}<span className="block text-[10px] text-faint">charges</span></span> : '—')
                      : pkr(r.expected)}</td>
                    <td className="td whitespace-nowrap">{r.prepaid && r.stage !== 'Cancelled'
                      ? (r.chargedIn
                        ? <Link to={`/trax/payments?payout=${r.chargedIn.paymentId}`} className="text-xs font-semibold text-muted hover:underline">Charges taken #{r.chargedIn.paymentId}<span className="block font-normal text-faint">{day(r.chargedIn.paidAt)}</span></Link>
                        : <span className="text-xs text-muted" title="Prepaid: Trax collects nothing, and takes its charges from a later COD payout">Charges to be taken</span>)
                      : r.paidIn
                      ? <Link to={`/trax/payments?payout=${r.paidIn.paymentId}`} className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300">Paid #{r.paidIn.paymentId}<span className="block font-normal text-muted">{day(r.paidIn.paidAt)}</span></Link>
                      : r.stage === 'Delivered' ? <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">Awaiting payout</span> : <span className="text-xs text-faint">—</span>}</td>
                  </>}
                </tr>
              ))}
            </tbody>
            {money && <tfoot><tr className="border-t-2 border-line font-semibold">
              <td className="td" colSpan={6}>{shown.length} parcel{shown.length === 1 ? '' : 's'}</td>
              <td className="td text-right tabular-nums">{pkr(total('collect'))}</td><td className="td text-right tabular-nums">{pkr(total('charges'))}</td>
              <td className="td text-right tabular-nums">{pkr(total('expected'))}</td><td className="td" />
            </tr></tfoot>}
          </table>
        </div>
      </>}
    </div>
  )
}
