// Shared bits for the Courier screens (Overview, Bookings, Payments), any courier
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { RefreshCw } from 'lucide-react'
import { syncCouriers } from '../../data/storage'
import { useCouriers } from '../orders/CourierBooking'

export const STAGES = ['Awaiting pickup', 'In transit', 'Delivery problem', 'Delivered', 'Returned', 'Cancelled', 'Not tracked']

const STAGE_TONE = {
  'Awaiting pickup': 'bg-gold-100 text-gold-700 dark:bg-gold-700/25 dark:text-gold-200',
  'In transit': 'bg-sky-100 text-sky-800 dark:bg-sky-800/40 dark:text-sky-200',
  'Delivery problem': 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  Delivered: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  Returned: 'bg-stone-200 text-stone-700 dark:bg-stone-800/50 dark:text-stone-300',
  Cancelled: 'bg-stone-100 text-stone-500 line-through dark:bg-stone-800/40 dark:text-stone-400',
  'Not tracked': 'bg-subtle2 text-muted',
}
export function StageBadge({ stage }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${STAGE_TONE[stage] || STAGE_TONE['Not tracked']}`}>{stage}</span>
}

// The courier's status text without the "Shipment - " prefix
export const statusShort = (s) => String(s || '').replace(/^Shipment\s*-\s*/i, '') || '—'

export const pkr = (v) => (v == null ? '—' : `PKR ${Math.round(Number(v)).toLocaleString('en-PK')}`)
export const pkr2 = (v) => (v == null ? '—' : `PKR ${Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`)
export const day = (d) => (d ? new Date(d).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : '—')

// Statuses of open parcels from the couriers, and any new payouts
// auto: the page asks the couriers by itself when it opens (at most every 10 minutes in this browser)
const AUTO_EVERY = 10 * 60e3, AUTO_KEY = 'courier-auto-sync'
export function SyncButton({ onDone, auto = false }) {
  const [busy, setBusy] = useState(false)
  const run = async (quiet) => {
    setBusy(true)
    try {
      const r = await syncCouriers()
      try { localStorage.setItem(AUTO_KEY, String(Date.now())) } catch { /* private window */ }
      const added = r.payouts?.added?.length || 0, paidNow = (r.payouts?.updated || []).filter((x) => /^paid$/i.test(x.status)).length
      const settled = r.payouts?.settled || [], ordersPaid = settled.flatMap((x) => x.ordersPaid || [])
      const news = [added && `${added} new payout${added === 1 ? '' : 's'}`, paidNow && `${paidNow} payout${paidNow === 1 ? '' : 's'} now paid`,
        ordersPaid.length && `${ordersPaid.join(', ')} marked Paid`].filter(Boolean).join(' · ')
      for (const x of settled.filter((s) => s.error)) toast.error(x.error, { duration: 12000 })
      if (!quiet) toast.success(`Updated ${r.statuses.updated} parcel${r.statuses.updated === 1 ? '' : 's'} from the couriers${news ? ` · ${news}` : ''}`)
      else if (news) toast.success(`From the couriers: ${news}`)
      onDone?.()
    } catch (e) { if (!quiet) toast.error(e.message) } finally { setBusy(false) }
  }
  useEffect(() => {
    if (!auto) return
    let last = 0
    try { last = Number(localStorage.getItem(AUTO_KEY)) || 0 } catch { /* private window */ }
    if (Date.now() - last > AUTO_EVERY) run(true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <button className="btn-secondary" onClick={() => run(false)} disabled={busy}><RefreshCw size={15} className={busy ? 'animate-spin' : ''} />{busy ? 'Checking couriers…' : 'Refresh from couriers'}</button>
}

// One sheet to Excel
export async function toExcel(name, header, rows) {
  const XLSX = await import('xlsx')
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31))
  XLSX.writeFile(wb, `Koko ${name} ${new Date().toISOString().slice(0, 10)}.xlsx`)
}

// A payout's own page link (payouts are numbered per courier)
export const payoutLink = (courier, id) => `/courier/payments?courier=${encodeURIComponent(courier)}&payout=${id}`

// Which courier the Courier screens show: all, or one (?c=trax in the address, so it carries between pages)
export function useCourierFilter() {
  const [params, setParams] = useSearchParams()
  const code = params.get('c') || ''
  const set = (v) => { const n = new URLSearchParams(params); if (v) n.set('c', v); else n.delete('c'); setParams(n, { replace: true }) }
  return [code, set, code ? `?c=${encodeURIComponent(code)}` : '']
}
export function CourierPicker() {
  const couriers = useCouriers()
  const [code, set] = useCourierFilter()
  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      <span className="hidden sm:inline">Courier</span>
      <select className="input w-auto py-1.5 font-semibold text-ink" value={code} onChange={(e) => set(e.target.value)} aria-label="Courier">
        <option value="">All couriers</option>
        {couriers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
      </select>
    </label>
  )
}
