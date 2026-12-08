// Retail › Messages: every customer WhatsApp message waiting to go, oldest first. New orders to confirm,
// parcels to send tracking for, deliveries to thank. One click opens WhatsApp with the message typed in.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { MessageCircle, PartyPopper, Landmark } from 'lucide-react'
import { getPendingMessages, getOrderMessages, markMessageSent } from '../../data/storage'
import { PageHeader, Segmented, SkeletonRows, EmptyState } from '../../ui/kit'

const STEP = { confirm: 'Order confirmation', tracking: 'Tracking link', retry: 'Failed delivery', thanks: 'Thank you' }

// For chats before the order is in the CRM: the advance goes to this account
export const BANK_DETAILS = `*Payment details*
Bank: BANK ALFALAH
Account Title: KOKO ATELIER
IBAN: PK83ALFH0093001010592846
Account #: 00931010592846

Please share the payment screenshot once done. Thank you!`
const TONE = {
  confirm: 'bg-gold-100 text-gold-700 dark:bg-gold-700/25 dark:text-gold-200',
  tracking: 'bg-sky-100 text-sky-800 dark:bg-sky-800/40 dark:text-sky-200',
  retry: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  thanks: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
}
const ago = (iso) => {
  if (!iso) return ''
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 864e5)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

export default function MessagesQueue() {
  const [rows, setRows] = useState(null)
  const [step, setStep] = useState('all')
  const [busy, setBusy] = useState(null)
  const load = () => getPendingMessages().then(setRows).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [])
  // The menu count follows what's left here
  useEffect(() => { if (rows) window.dispatchEvent(new Event('koko:messages')) }, [rows])

  const send = async (r) => {
    // Opened straight away (browsers block windows opened after waiting), then pointed at the chat
    const w = window.open('', '_blank')
    setBusy(`${r.id}${r.step}`)
    try {
      const d = await getOrderMessages(r.id)
      const s = d.steps.find((x) => x.key === r.step)
      if (!d.wa) throw new Error('No WhatsApp number on this order')
      if (w) w.location.href = `https://wa.me/${d.wa}?text=${encodeURIComponent(s.text)}`
      await markMessageSent(r.id, r.step)
      setRows((list) => list.filter((x) => !(x.id === r.id && x.step === r.step)))
    } catch (e) { w?.close(); toast.error(e.message) } finally { setBusy(null) }
  }
  const skip = async (r) => {
    try { await markMessageSent(r.id, r.step); setRows((list) => list.filter((x) => !(x.id === r.id && x.step === r.step))); toast.success('Marked as sent') } catch (e) { toast.error(e.message) }
  }

  const count = (k) => (rows || []).filter((r) => r.step === k).length
  const shown = (rows || []).filter((r) => step === 'all' || r.step === step)
  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Retail" title="Customer Messages" icon={MessageCircle} subtitle="WhatsApp messages waiting to go. Click Send, then press Send in WhatsApp."
        actions={<button className="btn-secondary" title="For a customer paying the advance, before the order is in the CRM"
          onClick={() => navigator.clipboard.writeText(BANK_DETAILS).then(() => toast.success('Bank details copied: paste them in the chat'), () => toast.error("Couldn't copy"))}><Landmark size={15} />Copy bank details</button>} />
      <Segmented value={step} onChange={setStep} options={[{ value: 'all', label: `All ${rows?.length ?? ''}` }, ...Object.entries(STEP).map(([k, l]) => ({ value: k, label: `${l} ${count(k)}` }))]} />
      {!rows ? <SkeletonRows rows={5} /> : !shown.length ? <EmptyState icon={PartyPopper} title="All caught up" hint="No customer messages waiting." /> : (
        <div className="card divide-y divide-line">
          {shown.map((r) => (
            <div key={`${r.id}${r.step}`} className="flex flex-wrap items-center gap-3 p-3 sm:p-4">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[r.step]}`}>{STEP[r.step]}</span>
              <div className="min-w-0 flex-1">
                <Link to={`/orders/${r.id}`} className="font-semibold text-accent hover:underline">{r.orderNumber}</Link>
                <span className="text-sm text-ink"> · {r.customer}</span>
                <p className="text-xs text-muted">{r.step === 'confirm' ? 'Order placed' : r.step === 'tracking' ? 'Booked with the courier' : r.step === 'retry' ? `${String(r.reason || 'Delivery attempt failed').replace(/^Shipment\s*-\s*/i, '')}:` : 'Delivered'} {ago(r.since)}{!r.hasWhatsApp && <span className="text-rose-600"> · no WhatsApp number</span>}</p>
              </div>
              <button type="button" onClick={() => skip(r)} className="px-2 py-1.5 text-xs text-muted hover:text-ink" title="Already sent some other way">Mark sent</button>
              <button type="button" onClick={() => send(r)} disabled={!r.hasWhatsApp || busy === `${r.id}${r.step}`} className="btn-primary px-3 py-1.5 text-xs"><MessageCircle size={13} />Send</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
