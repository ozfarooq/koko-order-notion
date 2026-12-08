// Shared bits for the Courier screens (Overview, Bookings, Payments), any courier
import { useState } from 'react'
import { toast } from 'sonner'
import { RefreshCw } from 'lucide-react'
import { syncCouriers } from '../../data/storage'

export const STAGES = ['Awaiting pickup', 'In transit', 'Delivery problem', 'Delivered', 'Returned', 'Cancelled']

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
export function SyncButton({ onDone }) {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const r = await syncCouriers()
      const added = r.payouts?.added?.length || 0
      toast.success(`Updated ${r.statuses.updated} parcel${r.statuses.updated === 1 ? '' : 's'} from the couriers${added ? ` · ${added} new payout${added === 1 ? '' : 's'}` : ''}`)
      onDone?.()
    } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  return <button className="btn-secondary" onClick={run} disabled={busy}><RefreshCw size={15} className={busy ? 'animate-spin' : ''} />{busy ? 'Checking couriers…' : 'Refresh from couriers'}</button>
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
