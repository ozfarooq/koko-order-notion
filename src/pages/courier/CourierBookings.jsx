// Courier › Bookings: every parcel, any courier, organised by where it is and whether the courier has paid for it
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Truck, Search, Printer, FileSpreadsheet, Check } from 'lucide-react'
import { getCourierBookings } from '../../data/storage'
import { useAuth } from '../../auth/AuthContext'
import { PageHeader, Segmented, SkeletonRows, EmptyState } from '../../ui/kit'
import { printAirwayBills } from '../orders/CourierBooking'
import { STAGES, StageBadge, statusShort, pkr, day, SyncButton, toExcel, payoutLink, CourierPicker, useCourierFilter } from './shared'

// One row per parcel: an order can have more than one (sent again after a return), so the order id isn't unique
const rowKey = (r) => `${r.courier}|${r.trackingNumber}`

export default function CourierBookings() {
  const { can } = useAuth()
  const money = can('dashboard:money')
  const [all, setRows] = useState(null)
  const [courier] = useCourierFilter()
  const rows = all && (courier ? all.filter((r) => r.courier === courier) : all)
  const [params, setParams] = useSearchParams()
  const stage = params.get('stage') || 'all'
  const pay = params.get('pay') || 'all'
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(new Set())
  const set = (k, v) => { const n = new URLSearchParams(params); if (v === 'all') n.delete(k); else n.set(k, v); setParams(n, { replace: true }) }
  const load = () => getCourierBookings().then(setRows).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [])

  const counts = useMemo(() => Object.fromEntries(STAGES.map((s) => [s, (rows || []).filter((r) => r.stage === s).length])), [rows])
  const shown = (rows || []).filter((r) => (stage === 'all' || r.stage === stage)
    && (pay === 'all' || (pay === 'paid' ? r.paidIn && !r.prepaid : !r.paidIn && !r.prepaid && r.stage === 'Delivered'))
    && (!q || `${r.orderNumber} ${r.customer} ${r.trackingNumber} ${r.city}`.toLowerCase().includes(q.toLowerCase())))
  // The list is drawn afresh for each filter, so no row of an earlier view can linger (seen in one browser)
  const view = `${courier}|${stage}|${pay}|${q}`
  const total = (k) => shown.reduce((t, r) => t + (Number(r[k]) || 0), 0)
  const toggle = (id) => setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })

  const excel = () => toExcel('Courier bookings',
    ['Booked', 'Order', 'Customer', 'City', 'Courier', 'Tracking', 'Status', 'Status date', 'Booked kg', 'Courier kg', ...(money ? ['COD', 'Charges', 'Expected payout', 'Paid in payout', 'Paid on'] : [])],
    shown.map((r) => [day(r.bookedAt || r.orderDate), r.orderNumber, r.customer, r.city, r.courierName, r.trackingNumber, statusShort(r.status), day(r.statusAt), r.bookedWeight, r.courierWeight,
      ...(money ? [r.collect, r.charges, r.expected, r.paidIn?.paymentId || '', r.paidIn ? day(r.paidIn.paidAt) : ''] : [])]))

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Courier" title="Bookings" icon={Truck} subtitle={rows ? `${rows.length} parcel${rows.length === 1 ? '' : 's'} with a courier tracking number` : ''}
        actions={<>
          {picked.size > 0 && <button className="btn-secondary" onClick={() => printAirwayBills([...new Set((rows || []).filter((r) => picked.has(rowKey(r))).map((r) => r.id))])}><Printer size={15} />Print {picked.size} airway bill{picked.size === 1 ? '' : 's'}</button>}
          <button className="btn-secondary" onClick={excel} disabled={!shown.length}><FileSpreadsheet size={15} />Excel</button>
          <CourierPicker />
          <SyncButton onDone={load} auto />
        </>} />

      <div className="flex flex-wrap items-center gap-2">
        <Segmented value={stage} onChange={(v) => set('stage', v)} options={[{ value: 'all', label: `All ${rows?.length ?? ''}` }, ...STAGES.filter((s) => counts[s] || s === stage).map((s) => ({ value: s, label: `${s} ${counts[s] ?? ''}` }))]} />
        {money && <Segmented value={pay} onChange={(v) => set('pay', v)} options={[{ value: 'all', label: 'Any payout' }, { value: 'awaiting', label: 'Awaiting payout' }, { value: 'paid', label: 'Paid out' }]} />}
        <label className="relative ml-auto w-full sm:w-64">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input pl-8" placeholder="Order, customer, tracking, city" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>

      {!rows ? <SkeletonRows rows={6} /> : !shown.length ? <EmptyState icon={Truck} title="No parcels here" hint={rows.length ? 'Try another filter' : 'Parcels appear here once an order is booked with a courier or has a tracking number'} /> : <>
        {/* Phone: cards */}
        <div key={view} className="space-y-2 md:hidden">
          {shown.map((r) => (
            <div key={rowKey(r)} className="card p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Link to={`/orders/${r.id}`} className="font-semibold text-accent">{r.orderNumber}</Link>
                  <p className="truncate text-sm text-ink">{r.customer}{r.city ? ` · ${r.city}` : ''}</p>
                  <p className="text-xs tabular-nums text-muted">{r.courierName} · {r.trackingNumber}</p>
                </div>
                <StageBadge stage={r.stage} />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span>{statusShort(r.status)} · {day(r.statusAt)}</span>
                {money && <span>COD {pkr(r.collect)}</span>}
                {money && r.paidIn && <span className="font-semibold text-emerald-700 dark:text-emerald-300">Paid · #{r.paidIn.paymentId}</span>}
                {money && r.payoutComing && <span className="font-semibold text-amber-700 dark:text-amber-300">{r.payoutComing.status || 'Processed'} · #{r.payoutComing.paymentId}, not in the bank yet</span>}
              </div>
            </div>
          ))}
        </div>
        {/* Desktop: table */}
        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead><tr>
              <th className="th w-8" />
              <th className="th">Booked</th><th className="th">Order</th><th className="th">Courier · tracking</th><th className="th">Status</th>
              <th className="th text-right">Weight</th>
              {money && <><th className="th text-right">COD</th><th className="th text-right">Charges</th><th className="th text-right">Expected payout</th><th className="th">Payout</th></>}
            </tr></thead>
            <tbody key={view} className="divide-y divide-line">
              {shown.map((r) => (
                <tr key={rowKey(r)} className="hover:bg-subtle/60">
                  <td className="td">
                    <button onClick={() => toggle(rowKey(r))} aria-label="Select" className={`flex h-4 w-4 items-center justify-center rounded border ${picked.has(rowKey(r)) ? 'border-accent bg-accent text-white' : 'border-line'}`}>{picked.has(rowKey(r)) && <Check size={11} />}</button>
                  </td>
                  <td className="td whitespace-nowrap text-muted">{day(r.bookedAt || r.orderDate)}</td>
                  <td className="td"><Link to={`/orders/${r.id}`} className="font-semibold text-accent hover:underline">{r.orderNumber}</Link><p className="text-xs text-muted">{r.customer}{r.city ? ` · ${r.city}` : ''}</p></td>
                  <td className="td whitespace-nowrap tabular-nums text-ink-soft"><span className="block font-sans text-xs font-semibold text-ink">{r.courierName}</span>{r.trackingNumber}{r.bookedOutside && <p className="text-[10px] text-faint">booked on {r.courierName}'s site</p>}</td>
                  <td className="td"><StageBadge stage={r.stage} /><p className="mt-0.5 text-xs text-muted">{statusShort(r.status)} · {day(r.statusAt)}</p></td>
                  <td className="td whitespace-nowrap text-right tabular-nums">
                    {r.bookedWeight ?? '—'}{r.courierWeight != null && r.courierWeight !== r.bookedWeight && <span className={r.courierWeight > r.bookedWeight ? ' font-semibold text-rose-600' : ''}> → {r.courierWeight}</span>} kg
                  </td>
                  {money && <>
                    <td className="td whitespace-nowrap text-right tabular-nums">{r.collect ? pkr(r.collect) : <span className="text-faint">{r.stage === 'Returned' ? 'Returned' : 'Prepaid'}</span>}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{pkr(r.charges)}{r.charges != null && !r.chargesFinal && <p className="text-[10px] text-faint">estimate</p>}</td>
                    <td className="td whitespace-nowrap text-right tabular-nums">{r.prepaid
                      ? (r.charges != null ? <span className="text-muted">−{pkr(r.charges)}<span className="block text-[10px] text-faint">charges</span></span> : '—')
                      : pkr(r.expected)}</td>
                    <td className="td whitespace-nowrap">{r.prepaid && r.stage !== 'Cancelled'
                      ? (r.chargedIn
                        ? <Link to={payoutLink(r.chargedIn.courier, r.chargedIn.paymentId)} className="text-xs font-semibold text-muted hover:underline">Charges taken #{r.chargedIn.paymentId}<span className="block font-normal text-faint">{day(r.chargedIn.paidAt)}</span></Link>
                        : <span className="text-xs text-muted" title="Prepaid: the courier collects nothing, and takes its charges from a later COD payout">Charges to be taken</span>)
                      : r.paidIn
                      ? <Link to={payoutLink(r.paidIn.courier, r.paidIn.paymentId)} className="text-xs font-semibold text-emerald-700 hover:underline dark:text-emerald-300">Paid #{r.paidIn.paymentId}<span className="block font-normal text-muted">{day(r.paidIn.paidAt)}</span></Link>
                      : r.payoutComing
                      ? <Link to={payoutLink(r.payoutComing.courier, r.payoutComing.paymentId)} className="text-xs font-semibold text-amber-700 hover:underline dark:text-amber-300" title="The courier has worked this payout out but not sent the money yet">{r.payoutComing.status || 'Processed'} #{r.payoutComing.paymentId}<span className="block font-normal text-muted">not in the bank yet</span></Link>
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
