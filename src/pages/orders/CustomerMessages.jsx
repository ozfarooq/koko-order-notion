// Customer WhatsApp messages on the order: confirmation, tracking link, thank you. The CRM writes each one;
// the studio sends it from WhatsApp in one click, and the CRM notes it as sent.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { MessageCircle, Copy, Check, ChevronDown, CircleDashed } from 'lucide-react'
import { getOrderMessages, markMessageSent } from '../../data/storage'

const when = (iso) => new Date(iso).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

// Opens WhatsApp on the customer's chat with the message typed in, then notes it as sent
export async function sendOnWhatsApp(orderId, step, wa, text) {
  window.open(`https://wa.me/${wa}?text=${encodeURIComponent(text)}`, '_blank', 'noopener')
  await markMessageSent(orderId, step)
}

export default function CustomerMessages({ orderId, refreshKey }) {
  const [d, setD] = useState(null)
  const [open, setOpen] = useState(null)
  const load = () => getOrderMessages(orderId).then(setD).catch(() => setD(null))
  useEffect(() => { load() }, [orderId, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null

  const send = async (s) => {
    try { await sendOnWhatsApp(orderId, s.key, d.wa, s.text); load(); window.dispatchEvent(new Event('koko:messages')) } catch (e) { toast.error(e.message) }
  }
  const copy = (s) => navigator.clipboard.writeText(s.text).then(() => toast.success('Message copied'), () => toast.error("Couldn't copy"))
  const mark = async (s) => { try { await markMessageSent(orderId, s.key); toast.success('Marked as sent'); load(); window.dispatchEvent(new Event('koko:messages')) } catch (e) { toast.error(e.message) } }

  return (
    <div className="space-y-2">
      {d.steps.filter((s) => !(s.optional && s.blocked && !s.sentAt)).map((s, i, list) => {
        const next = !s.sentAt && !s.blocked && list.slice(0, i).every((x) => x.sentAt || x.blocked)
        return (
          <div key={s.key} className={`rounded-xl border p-3 ${next ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-800 dark:bg-emerald-900/10' : 'border-line'}`}>
            <div className="flex items-center gap-2">
              {s.sentAt ? <Check size={15} className="text-emerald-600" /> : <CircleDashed size={15} className={s.blocked ? 'text-faint' : 'text-amber-500'} />}
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-semibold ${s.blocked && !s.sentAt ? 'text-muted' : 'text-ink'}`}>{i + 1}. {s.label}</p>
                <p className="text-[11px] text-muted">{s.sentAt ? `Sent ${when(s.sentAt)}${s.sentBy ? ` by ${s.sentBy}` : ''}` : s.blocked || 'Ready to send'}</p>
              </div>
              <button type="button" onClick={() => setOpen(open === s.key ? null : s.key)} className="rounded p-1 text-faint hover:text-ink" aria-label="Show the message">
                <ChevronDown size={15} className={`transition-transform ${open === s.key ? 'rotate-180' : ''}`} />
              </button>
            </div>
            {open === s.key && <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-subtle p-2.5 font-sans text-xs leading-relaxed text-ink-soft">{s.text}</pre>}
            {(!s.blocked || s.sentAt) && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {d.wa && <button type="button" onClick={() => send(s)} className={`${s.sentAt ? 'btn-secondary' : 'btn-primary'} px-2.5 py-1.5 text-xs`}><MessageCircle size={13} />{s.sentAt ? 'Send again' : 'Send on WhatsApp'}</button>}
                <button type="button" onClick={() => copy(s)} className="btn-secondary px-2.5 py-1.5 text-xs"><Copy size={13} />Copy</button>
                {!s.sentAt && <button type="button" onClick={() => mark(s)} className="px-2 py-1.5 text-xs text-muted hover:text-ink" title="Sent some other way">Mark sent</button>}
              </div>
            )}
          </div>
        )
      })}
      <p className="text-[11px] text-faint">{d.steps.some((s) => s.key === 'retry' && !s.hidden) ? 'A failed-delivery message appears here if the courier reports a missed attempt. ' : ''}WhatsApp opens with the message typed in; press Send there. The CRM notes it as sent when you click.</p>
    </div>
  )
}
