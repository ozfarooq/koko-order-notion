import { useState, useEffect } from 'react'
import { X, Save } from 'lucide-react'
import { motion } from 'framer-motion'
import { ease } from '../../ui/motion'
import { Portal } from '../../ui/kit'
import { pieceMoney, FC_STATUS_OPTIONS } from '../../data/storage'

const fmt = (n) => (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const toInput = (v) => (v == null || v === 0 ? '' : String(v))

function Field({ label, hint, children, wide }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label className="label">{label}</label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-faint">{hint}</p>}
    </div>
  )
}

function Line({ label, value, sign = '', strong, color = 'text-ink-soft' }) {
  return (
    <div className={`flex justify-between py-1 text-sm ${strong ? 'border-t border-line pt-2 font-bold' : ''}`}>
      <span className={strong ? 'text-ink' : 'text-muted'}>{label}</span>
      <span className={color}>{sign}AED {fmt(value)}</span>
    </div>
  )
}

// Edit one consignment piece the way it appears on the reseller's sales statement.
export default function SaleDetailsModal({ piece, onClose, onSave }) {
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    setForm({
      status: piece.status,
      aedPrice: toInput(piece.aedPrice),
      designerDiscount: toInput(piece.designerDiscount),
      resellerDiscount: toInput(piece.resellerDiscount),
      alterationCharge: toInput(piece.alterationCharge),
      resellerInvoiceNo: piece.resellerInvoiceNo || '',
      resellerCode: piece.resellerCode || '',
      soldOn: piece.soldOn || '',
      paidOn: piece.paidOn || '',
      notes: piece.notes || '',
    })
    setError(null)
  }, [piece])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!form) return null
  // Paid pieces only change through Payments; sold pieces keep their price; studio returns are view-only
  const locked = piece.status === 'FC - Paid' || (piece.status === 'FC - Returned' && piece.studioStatus)
  const allowed = {
    'FC - At Store': ['FC - At Store', 'FC - Sold', 'FC - Returned'],
    'FC - Sold': ['FC - Sold', 'FC - At Store'],
    'FC - Paid': ['FC - Paid'],
    'FC - Returned': piece.studioStatus ? ['FC - Returned'] : ['FC - Returned', 'FC - At Store'],
  }[piece.status] || [piece.status]
  const priceLocked = locked || piece.status === 'FC - Sold'

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const preview = { ...piece, ...form }
  const money = pieceMoney(preview, form.aedPrice)
  const gross = Number(form.aedPrice) || 0
  const discounts = (Number(form.designerDiscount) || 0) + (Number(form.resellerDiscount) || 0)
  const isSale = ['FC - Sold', 'FC - Paid'].includes(form.status)
  const invalid = discounts > gross ? 'Discounts cannot be more than the gross price' : null

  const applyPercent = (pct) =>
    setForm((f) => ({ ...f, designerDiscount: String(Math.round((Number(f.aedPrice) || 0) * pct) / 100) }))

  const handleSave = async () => {
    if (invalid) return
    setSaving(true)
    setError(null)
    try {
      await onSave({
        status: form.status,
        aedPrice: form.aedPrice === '' ? null : Number(form.aedPrice),
        designerDiscount: Number(form.designerDiscount) || 0,
        resellerDiscount: Number(form.resellerDiscount) || 0,
        alterationCharge: Number(form.alterationCharge) || 0,
        resellerInvoiceNo: form.resellerInvoiceNo,
        resellerCode: form.resellerCode,
        notes: form.notes,
        ...(isSale && form.soldOn ? { soldOn: form.soldOn } : {}),
        ...(form.status === 'FC - Paid' && form.paidOn ? { paidOn: form.paidOn } : {}),
      })
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Portal>
    <motion.div className="fixed inset-0 z-50 flex items-end justify-center bg-plum-950/40 backdrop-blur-[2px] sm:items-center sm:p-4"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} onMouseDown={onClose}>
      <motion.div className="flex max-h-[92vh] max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-lift sm:rounded-2xl"
        initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.28, ease }} onMouseDown={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex shrink-0 items-center gap-4 border-b border-line p-5">
          {piece.imageUrl && <img src={piece.imageUrl} alt="" className="h-14 w-14 rounded-lg object-cover bg-subtle2" />}
          <div className="flex-1">
            <h2 className="font-display text-2xl font-semibold text-ink">{piece.product} <span className="font-normal text-faint">· {piece.size || '—'}</span></h2>
            <p className="text-xs text-muted">Sale details as on the {piece.reseller || 'reseller'} statement · handed over {piece.handoverDate}</p>
          </div>
          <button className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-subtle2" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
        <div className="grid gap-6 p-5 md:grid-cols-[1fr_260px]">
          {/* Fields */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Status">
              <select className="input" value={form.status} onChange={set('status')} disabled={allowed.length < 2}>
                {FC_STATUS_OPTIONS.filter((s) => allowed.includes(s.value)).map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Field>
            <Field label="Sale date" hint={isSale ? 'Date on the statement' : 'Set when sold'}>
              <input type="date" className="input" value={form.soldOn} onChange={set('soldOn')} disabled={!isSale} />
            </Field>
            <Field label="Invoice no">
              <input className="input" value={form.resellerInvoiceNo} onChange={set('resellerInvoiceNo')} placeholder="Order 00843-003-0002" />
            </Field>
            <Field label="Reseller code" hint={`Applies to every ${piece.product} piece`}>
              <input className="input" value={form.resellerCode} onChange={set('resellerCode')} placeholder="KOATLR-010" />
            </Field>
            <Field label={`Gross price (${piece.currency || 'AED'})`}>
              <input type="number" min="0" className="input" value={form.aedPrice} onChange={set('aedPrice')} disabled={priceLocked} />
            </Field>
            <Field label="Designer discount" hint="Discount Koko offers">
              <div className="flex gap-2">
                <input type="number" min="0" className="input" value={form.designerDiscount} onChange={set('designerDiscount')} placeholder="0" disabled={locked} />
                <button type="button" className="btn-secondary px-2 text-xs" onClick={() => applyPercent(10)} title="10% of gross" disabled={locked}>10%</button>
              </div>
            </Field>
            <Field label="Collage discount" hint="Discount the reseller offers">
              <input type="number" min="0" className="input" value={form.resellerDiscount} onChange={set('resellerDiscount')} placeholder="0" disabled={locked} />
            </Field>
            <Field label="Alt / Laundry" hint="Deducted after commission">
              <input type="number" min="0" className="input" value={form.alterationCharge} onChange={set('alterationCharge')} placeholder="0" disabled={locked} />
            </Field>
            {form.status === 'FC - Paid' && (
              <Field label="Payment date">
                <input type="date" className="input" value={form.paidOn} onChange={set('paidOn')} />
              </Field>
            )}
            <Field label="Notes" wide>
              <textarea className="input" rows={2} value={form.notes} onChange={set('notes')} />
            </Field>
          </div>

          {/* Statement breakdown */}
          <div className="h-fit rounded-xl bg-subtle p-4">
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-faint">Statement</h3>
            <Line label="Gross price" value={gross} />
            <Line label="Designer discount" value={form.designerDiscount} sign="− " color="text-rose-600" />
            <Line label="Collage discount" value={form.resellerDiscount} sign="− " color="text-rose-600" />
            <Line label="Net price" value={money.netPrice} strong />
            <Line label={`Commission (${piece.commissionPct}%)`} value={money.commission} sign="− " color="text-rose-600" />
            <Line label="Alt / Laundry" value={form.alterationCharge} sign="− " color="text-rose-600" />
            <Line label="Net payable" value={money.netPayable} strong color="text-emerald-700" />
          </div>
        </div>

        {(locked || priceLocked) && (
          <p className="mx-5 mb-4 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
            {piece.status === 'FC - Paid' ? 'Paid: price, discounts and status are locked. To undo, remove the payment under Payments.'
              : piece.status === 'FC - Sold' ? 'Sold: the price is locked. It becomes Paid when you record its payment; "At Store" undoes a sale entered by mistake.'
              : 'Back in studio stock: this piece can no longer be changed here.'}
          </p>
        )}
        {(invalid || error) && (
          <div className="mx-5 mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{invalid || error}</div>
        )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-line px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={handleSave} disabled={saving || !!invalid}>
            <Save size={14} />
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </motion.div>
    </motion.div>
    </Portal>
  )
}
