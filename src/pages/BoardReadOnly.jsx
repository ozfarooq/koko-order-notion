import { useState, useEffect, useCallback } from 'react'
import { RefreshCw, Lock, Calendar, Shirt, StickyNote } from 'lucide-react'
import { getBoard } from '../data/storage'
import { Modal } from '../ui/kit'
import { MEASUREMENT_FIELDS } from '../data/measurements'

const KANBAN_COLUMNS = [
  { value: 'New',             label: 'New',             color: 'bg-gold-500',   light: 'bg-gold-100',  border: 'border-gold-300',   text: 'text-gold-700'   },
  { value: 'In Tailoring',   label: 'In Tailoring',    color: 'bg-amber-500',  light: 'bg-amber-50',  border: 'border-amber-200',  text: 'text-amber-700'  },
  { value: 'Ready',           label: 'Ready',           color: 'bg-plum-500',   light: 'bg-plum-50',   border: 'border-plum-200',   text: 'text-plum-700'   },
  { value: 'Out for Delivery',label: 'Out for Delivery',color: 'bg-sky-500',    light: 'bg-sky-50',    border: 'border-sky-200',    text: 'text-sky-700'    },
  { value: 'Payment Pending', label: 'Payment Pending', color: 'bg-orange-500', light: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-700' },
  { value: 'Paid',            label: 'Paid',            color: 'bg-teal-500',   light: 'bg-teal-50',   border: 'border-teal-200',   text: 'text-teal-700'   },
  { value: 'Cancelled',       label: 'Cancelled',       color: 'bg-rose-500',   light: 'bg-rose-50',   border: 'border-rose-200',   text: 'text-rose-700'   },
  { value: 'Returned',        label: 'Returned',        color: 'bg-stone-400',  light: 'bg-subtle',    border: 'border-line',       text: 'text-muted'      },
]

const fmt = (date) =>
  date ? new Date(date).toLocaleDateString('en-PK', { day: 'numeric', month: 'short' }) : null

function groupByStatus(orders) {
  const grouped = {}
  KANBAN_COLUMNS.forEach((c) => { grouped[c.value] = [] })
  orders.forEach((o) => { if (grouped[o.status] !== undefined) grouped[o.status].push(o) })
  return grouped
}

const MEASURE_LABELS = Object.fromEntries(MEASUREMENT_FIELDS.map((f) => [f.key, f.label]))
const longDate = (date) => (date ? new Date(date).toLocaleDateString('en-PK', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')

function OutfitImage({ src, alt, className = '' }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) return <div className={`flex items-center justify-center bg-subtle2 text-faint ${className}`}><Shirt size={20} /></div>
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} className={`object-cover object-top ${className}`} />
}

// The card on the wall: the outfit, its size and when it is due
function OrderCard({ order, onOpen }) {
  const col = KANBAN_COLUMNS.find((c) => c.value === order.status)
  const first = order.items[0]
  const more = order.items.length - 1
  return (
    <button type="button" onClick={() => onOpen(order)}
      className={`group flex w-full gap-3 overflow-hidden rounded-xl border ${col?.border || 'border-line'} bg-surface p-2 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-accent`}>
      <div className="relative h-24 w-[4.5rem] flex-shrink-0 overflow-hidden rounded-lg">
        <OutfitImage src={first?.thumb} alt={first?.product || 'Outfit'} className="h-full w-full transition duration-500 group-hover:scale-105" />
        {more > 0 && <span className="absolute inset-x-0 bottom-0 bg-black/60 py-0.5 text-center text-[9px] font-semibold text-white">+{more} more</span>}
      </div>
      <div className="min-w-0 flex-1 py-0.5 pr-1">
        <div className="mb-1 flex items-center gap-2">
          <div className={`h-2 w-2 flex-shrink-0 rounded-full ${col?.color || 'bg-gray-400'}`} />
          <span className="text-xs font-bold tabular-nums text-accent">{order.orderNumber}</span>
        </div>
        {first && <p className="line-clamp-2 text-sm font-semibold leading-tight text-ink">{first.product}</p>}
        {order.customer && <p className="mt-0.5 truncate text-xs text-muted">{order.customer}</p>}
        <div className="mt-2 flex items-center justify-between gap-2">
          {first?.size ? <span className="rounded-md bg-subtle2 px-2 py-0.5 text-[11px] font-semibold text-ink-soft">{first.size}</span> : <span />}
          {order.deliveryDate && <span className="flex items-center gap-1 text-[11px] text-faint"><Calendar size={11} />{fmt(order.deliveryDate)}</span>}
        </div>
        {order.orderNotes && <p className="mt-1.5 flex items-start gap-1 rounded-md bg-gold-50 px-1.5 py-1 text-[11px] font-medium leading-snug text-gold-700 dark:bg-gold-700/15 dark:text-gold-200"><StickyNote size={11} className="mt-px flex-shrink-0" /><span className="line-clamp-2">{order.orderNotes}</span></p>}
      </div>
    </button>
  )
}

// Clicked: the outfit large, size and custom measurements, the customer's name and the dates
function OrderPopup({ order, onClose }) {
  const [pick, setPick] = useState(0)
  useEffect(() => { setPick(0) }, [order])
  if (!order) return null
  const item = order.items[pick] || order.items[0]
  const col = KANBAN_COLUMNS.find((c) => c.value === order.status)
  const custom = order.customSize
  const measures = custom ? Object.entries(custom).filter(([k]) => k !== 'notes') : []
  return (
    <Modal open onClose={onClose} size="lg" title={order.orderNumber} subtitle={order.customer}>
      <div className="grid gap-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="bg-subtle/50 p-4">
          <OutfitImage src={item?.image} alt={item?.product || 'Outfit'} className="aspect-[4/5] max-h-[42dvh] w-full rounded-xl sm:max-h-none" />
          {order.items.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {order.items.map((it, i) => (
                <button key={i} type="button" onClick={() => setPick(i)} aria-label={it.product}
                  className={`h-16 w-12 flex-shrink-0 overflow-hidden rounded-lg ring-2 transition ${i === pick ? 'ring-accent' : 'ring-transparent opacity-70 hover:opacity-100'}`}>
                  <OutfitImage src={it.thumb} alt="" className="h-full w-full" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="space-y-4 p-5 text-sm">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${col?.light || 'bg-subtle'} ${col?.text || 'text-muted'}`}>
            <span className={`h-2 w-2 rounded-full ${col?.color || 'bg-gray-400'}`} />{order.status}</span>
          <div className="space-y-3">
            {order.items.map((it, i) => (
              <div key={i} className={`rounded-xl border p-3 ${i === pick ? 'border-accent/40 bg-accent/5' : 'border-line'}`}>
                <p className="font-semibold text-ink">{it.product}{it.quantity > 1 ? ` × ${it.quantity}` : ''}</p>
                {it.collection && <p className="text-xs text-muted">{it.collection}</p>}
                {it.size && <span className="mt-1.5 inline-block rounded-md bg-subtle2 px-2 py-0.5 text-xs font-semibold text-ink-soft">Size: {it.size}</span>}
              </div>
            ))}
          </div>
          {custom && (
            <div>
              <p className="mb-1.5 font-label text-[11px] font-semibold uppercase tracking-wider text-muted">Custom size (inches)</p>
              {measures.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-xl bg-subtle px-3 py-2 text-xs">
                  {measures.map(([k, v]) => [<dt key={k} className="text-muted">{MEASURE_LABELS[k] || k}</dt>, <dd key={`${k}v`} className="text-right font-semibold tabular-nums text-ink">{v}</dd>])}
                </dl>
              )}
              {custom.notes && <p className="mt-2 whitespace-pre-line rounded-xl bg-subtle px-3 py-2 text-xs text-ink-soft">{custom.notes}</p>}
            </div>
          )}
          {order.orderNotes && (
            <div>
              <p className="mb-1.5 font-label text-[11px] font-semibold uppercase tracking-wider text-muted">Notes</p>
              <p className="whitespace-pre-line rounded-xl bg-gold-50 px-3 py-2 text-sm font-medium text-gold-700 dark:bg-gold-700/15 dark:text-gold-200">{order.orderNotes}</p>
            </div>
          )}
          <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3">
            <div><dt className="text-xs text-muted">Order date</dt><dd className="font-semibold text-ink">{longDate(order.orderDate)}</dd></div>
            <div><dt className="text-xs text-muted">Delivery date</dt><dd className="font-semibold text-ink">{longDate(order.deliveryDate)}</dd></div>
          </dl>
        </div>
      </div>
    </Modal>
  )
}

function KanbanColumn({ col, orders, onOpen }) {
  return (
    <div className="flex w-[82vw] max-w-[300px] flex-shrink-0 snap-start flex-col overflow-hidden rounded-2xl bg-subtle2/80 sm:w-72">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <div className={`h-3 w-3 rounded-full flex-shrink-0 ${col.color}`} />
        <span className="text-sm font-bold text-ink flex-1">{col.label}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${col.light} ${col.text}`}>
          {orders.length}
        </span>
      </div>

      <div className="space-y-2.5 px-3 pb-3 md:min-h-0 md:flex-1 md:overflow-y-auto">
        {orders.length === 0 ? (
          <div className="rounded-xl border-2 border-dashed border-line py-8 text-center">
            <p className="text-xs text-faint">No orders</p>
          </div>
        ) : (
          orders.map((order) => <OrderCard key={order.orderNumber} order={order} onOpen={onOpen} />)
        )}
      </div>
    </div>
  )
}

export default function BoardReadOnly() {
  const [orders,  setOrders]  = useState([])
  const [loading, setLoading] = useState(true)
  const [error,   setError]   = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try { setOrders(await getBoard()) }
    catch (err) { setError(err.message) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const grouped = groupByStatus(orders)
  const [open, setOpen] = useState(null)

  return (
    <div className="flex min-h-[100dvh] flex-col bg-canvas md:h-[100dvh] md:overflow-hidden">
      {/* Header */}
      <div className="sticky top-0 z-10 flex flex-shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3 sm:px-6 sm:py-4">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <img
            src="/brand/emblem.png"
            alt="Koko Atelier"
            className="h-9 w-auto flex-shrink-0 sm:h-11"
            onError={(e) => { e.target.style.display = 'none' }}
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-bold text-ink sm:text-xl">Order Status Board</h1>
              <span className="hidden items-center gap-1 rounded-full border border-line bg-subtle2 px-2 py-0.5 text-[11px] font-semibold text-muted sm:flex">
                <Lock size={10} /> Read Only
              </span>
            </div>
            <p className="text-sm text-muted">Koko Atelier — {orders.length} orders</p>
          </div>
        </div>
        <button className="btn-secondary" onClick={load} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mx-6 mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <strong>Error:</strong> {error}
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-brand-200 border-t-brand-600" />
        </div>
      ) : (
        <div className="flex snap-x scroll-px-4 items-start gap-3 overflow-x-auto overscroll-x-contain p-4 sm:gap-4 sm:p-6 md:min-h-0 md:flex-1 md:items-stretch">
          {KANBAN_COLUMNS.map((col) => (
            <KanbanColumn key={col.value} col={col} orders={grouped[col.value] || []} onOpen={setOpen} />
          ))}
        </div>
      )}
      {open && <OrderPopup order={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
