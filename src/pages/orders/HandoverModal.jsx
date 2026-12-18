import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Store, Bike } from 'lucide-react'
import { handOverOrder } from '../../data/storage'
import { Modal, Field, money } from '../../ui/kit'

// Money that comes to the studio directly (not cash on delivery through a courier)
const METHODS = [['bank', 'Bank transfer (Bank Alfalah)'], ['cash', 'Cash at the studio'], ['director_omer', 'Paid to Omer'], ['director_usman', 'Paid to Usman']]
const pkToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })

// Collected from the studio, or delivered by the studio's own team: the day, who, and any money received then.
// Paid in full → the order is Paid; anything still owed → Payment Pending until it comes in.
export default function HandoverModal({ open, order, onClose, onDone }) {
  const pickup = (order?.fulfilment || 'pickup') !== 'hand_delivery'
  const owed = order && order.orderType !== 'PR' ? Number(order.balanceDue) || 0 : 0
  const [f, setF] = useState({})
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (open) setF({ on: pkToday(), by: '', paid: owed > 0, amount: owed ? String(owed) : '', method: 'bank', reference: '', paidOn: pkToday() })
  }, [open, owed])
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const save = async () => {
    if (f.paid && !(Number(f.amount) > 0)) return toast.error('Enter the amount received, or untick it if nothing has been paid yet')
    if (f.paid && Number(f.amount) > owed + 0.5) return toast.error(`That is more than the ${money(owed)} still owed`)
    setSaving(true)
    try {
      const o = await handOverOrder(order.id, {
        fulfilment: order.fulfilment === 'courier' ? 'pickup' : order.fulfilment, on: f.on, by: f.by,
        ...(f.paid ? { payment: { amount: Number(f.amount), method: f.method, reference: f.reference, paidOn: f.paidOn } } : {}),
      })
      toast.success(o.status === 'Paid' ? `${o.orderNumber} ${pickup ? 'collected' : 'delivered'} and paid` : `${o.orderNumber} ${pickup ? 'collected' : 'delivered'}: ${money(o.balanceDue)} still to come`)
      onDone?.(o)
      onClose()
    } catch (err) { toast.error(err.message) } finally { setSaving(false) }
  }

  if (!order) return null
  const Icon = pickup ? Store : Bike
  const remaining = owed - (f.paid ? Number(f.amount) || 0 : 0)
  return (
    <Modal open={open} onClose={onClose} title={pickup ? 'Collected from the studio' : 'Delivered by our team'} subtitle={`${order.orderNumber} · ${order.customer}`}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={saving}><Icon size={15} />{saving ? 'Saving…' : pickup ? 'Mark collected' : 'Mark delivered'}</button></>}>
      <div className="space-y-4 p-5 text-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={pickup ? 'Collected on' : 'Delivered on'}><input type="date" className="input" value={f.on || ''} max={pkToday()} onChange={set('on')} /></Field>
          <Field label={pickup ? 'Collected by' : 'Delivered by'} hint={pickup ? 'The customer, or who came for it' : 'Who took it'}>
            <input className="input" value={f.by || ''} onChange={set('by')} placeholder={pickup ? order.customer : 'e.g. Ali (rider)'} />
          </Field>
        </div>

        {owed > 0 ? (
          <div className="space-y-3 rounded-xl border border-line p-4">
            <div className="flex items-center justify-between"><span className="text-muted">Still owed</span><span className="font-semibold text-ink">{money(owed)}</span></div>
            <label className="flex cursor-pointer items-center gap-2 text-ink">
              <input type="checkbox" className="h-4 w-4 accent-[#7B2D45]" checked={!!f.paid} onChange={set('paid')} />Payment received now
            </label>
            {f.paid ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Amount (PKR)"><input type="number" min="0" className="input" value={f.amount} onChange={set('amount')} /></Field>
                <Field label="How it was paid">
                  <select className="input" value={f.method} onChange={set('method')}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                </Field>
                <Field label="Received on"><input type="date" className="input" value={f.paidOn} max={pkToday()} onChange={set('paidOn')} /></Field>
                <Field label="Reference" hint="Bank transfer reference, to match the statement"><input className="input" value={f.reference} onChange={set('reference')} placeholder="e.g. FT6327088Y7T" /></Field>
              </div>
            ) : (
              <p className="text-xs text-muted">The order becomes <b>Payment Pending</b>. Record the money on the order's Payments when it comes in; the order turns Paid by itself on that day.</p>
            )}
            {f.paid && remaining > 0.5 && <p className="text-xs text-muted">{money(remaining)} will still be owed: the order stays <b>Payment Pending</b> until it comes in.</p>}
          </div>
        ) : order.orderType !== 'PR' && <p className="rounded-xl bg-subtle p-3 text-muted">Fully paid already: the order becomes <b>Paid</b>.</p>}
      </div>
    </Modal>
  )
}
