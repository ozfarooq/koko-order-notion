// The customer's order page (/t/:token), shared on WhatsApp once the parcel is booked with Trax. Public:
// the API sends only what the customer should see (lib/orderShare.js).
import { useState, useEffect, useCallback } from 'react'
import { useParams } from 'react-router-dom'
import { Truck, Shirt, Ruler, Wallet, MapPin, RefreshCw, CheckCircle2, Package } from 'lucide-react'
import { publicTracking } from '../data/storage'
import { MEASUREMENT_FIELDS } from '../data/measurements'

const LABELS = Object.fromEntries(MEASUREMENT_FIELDS.map((f) => [f.key, f.label]))
const pkr = (n) => `PKR ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`
const longDate = (d) => (d ? new Date(d).toLocaleDateString('en-PK', { day: 'numeric', month: 'long', year: 'numeric' }) : '—')
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')
const plain = (s) => String(s || '').replace(/^Shipment - /, '')

// Where the parcel is, in four steps the customer recognises
const STEPS = ['Booked', 'Picked up', 'On the way', 'Delivered']
function stepOf(status) {
  const s = String(status || '').toLowerCase()
  if (/delivered/.test(s) && !/return|unsuccessful/.test(s)) return 3
  if (/transit|arrived at destination|out for delivery|delivery unsuccessful/.test(s)) return 2
  if (/picked|arrived at origin|arrival service/.test(s)) return 1
  return 0
}

function Section({ icon: Icon, title, children }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-sm">
      <h2 className="mb-3 flex items-center gap-2 font-label text-[11px] font-semibold uppercase tracking-[0.18em] text-muted"><Icon size={14} className="text-gold-500" />{title}</h2>
      {children}
    </section>
  )
}

function Photo({ src, alt }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) return <div className="flex h-24 w-20 flex-shrink-0 items-center justify-center rounded-xl bg-subtle2 text-faint"><Shirt size={22} /></div>
  return <img src={src} alt={alt} onError={() => setFailed(true)} className="h-24 w-20 flex-shrink-0 rounded-xl object-cover object-top" />
}

export default function TrackOrder() {
  const { token } = useParams()
  const [o, setO] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [all, setAll] = useState(false)
  const load = useCallback(async () => {
    setLoading(true)
    try { setO(await publicTracking(token)); setError(null) } catch (err) { setError(err.message) } finally { setLoading(false) }
  }, [token])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (o) document.title = `${o.orderNumber} · Koko Atelier` }, [o])

  const step = stepOf(o?.trax?.status)
  const history = o?.trax?.history || []
  const shown = all ? history : history.slice(0, 4)

  return (
    <div className="min-h-[100dvh] bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-4">
          <img src="/brand/emblem.png" alt="" className="h-10 w-auto dark:hidden" />
          <img src="/brand/emblem-white.png" alt="" className="hidden h-10 w-auto dark:block" />
          <img src="/brand/wordmark.png" alt="Koko Atelier" className="h-6 w-auto dark:invert" />
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        {loading && !o && <div className="flex justify-center py-20"><div className="h-8 w-8 animate-spin rounded-full border-4 border-plum-200 border-t-plum-600" /></div>}
        {error && !o && (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center">
            <Package size={28} className="mx-auto mb-3 text-faint" />
            <p className="font-semibold text-ink">{error}</p>
          </div>
        )}

        {o && (<>
          <div>
            <p className="font-label text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">Your order</p>
            <h1 className="text-2xl font-bold text-ink">{o.orderNumber}{o.shopifyOrderNumber && <span className="ml-2 text-base font-medium text-muted">Website {o.shopifyOrderNumber}</span>}</h1>
            <p className="text-sm text-muted">Thank you, {o.customer.name}. Ordered {longDate(o.orderDate)}{o.deliveryDate ? ` · due ${longDate(o.deliveryDate)}` : ''}</p>
          </div>

          <Section icon={Truck} title="Delivery">
            {o.trax ? (<>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold text-ink">{plain(o.trax.status)}</p>
                  <p className="text-xs text-muted">Trax tracking number <span className="font-mono text-ink-soft">{o.trax.trackingNumber}</span></p>
                </div>
                <button onClick={load} disabled={loading} className="btn-secondary px-2.5 py-1.5 text-xs" aria-label="Refresh"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /></button>
              </div>
              <ol className="mt-4 grid grid-cols-4 gap-1">
                {STEPS.map((s, i) => (
                  <li key={s} className="text-center">
                    <div className={`mx-auto h-1.5 rounded-full ${i <= step ? 'bg-accent' : 'bg-subtle2'}`} />
                    <p className={`mt-1.5 text-[11px] ${i <= step ? 'font-semibold text-ink' : 'text-faint'}`}>{s}</p>
                  </li>
                ))}
              </ol>
              {history.length > 0 && (
                <ol className="relative ml-1 mt-5 space-y-3 border-l border-line pl-4 text-sm">
                  {shown.map((h, i) => (
                    <li key={i} className="relative">
                      <span className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${i === 0 ? 'bg-accent' : 'bg-line-strong'}`} />
                      <p className={i === 0 ? 'font-semibold text-ink' : 'text-ink-soft'}>{plain(h.status)}{h.reason && <span className="font-normal text-amber-700 dark:text-amber-300"> · {h.reason}</span>}</p>
                      <p className="text-[11px] text-faint">{when(h.at)}</p>
                    </li>
                  ))}
                  {history.length > 4 && <li><button className="text-xs font-semibold text-accent" onClick={() => setAll((x) => !x)}>{all ? 'Show less' : `Show all ${history.length} updates`}</button></li>}
                </ol>
              )}
            </>) : <p className="text-sm text-muted">Your order is being prepared. Tracking appears here once it is handed to the courier.</p>}
            {(o.customer.address || o.customer.city) && (
              <div className="mt-4 flex gap-2 border-t border-line pt-3 text-sm text-ink-soft">
                <MapPin size={15} className="mt-0.5 flex-shrink-0 text-faint" />
                <div><p className="font-semibold text-ink">{o.customer.name}{o.customer.phone && <span className="font-normal text-muted"> · {o.customer.phone}</span>}</p>
                  <p className="whitespace-pre-line">{[o.customer.address, o.customer.city].filter(Boolean).join(', ')}</p></div>
              </div>
            )}
          </Section>

          <Section icon={Shirt} title={`Your outfit${o.items.length === 1 ? '' : 's'}`}>
            <ul className="space-y-3">
              {o.items.map((it, i) => (
                <li key={i} className="flex gap-3">
                  <Photo src={it.image} alt={it.product} />
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold text-ink">{it.product}{it.quantity > 1 ? ` × ${it.quantity}` : ''}</p>
                    {it.collection && <p className="text-xs text-muted">{it.collection}</p>}
                    {it.size && <span className="mt-1.5 inline-block rounded-md bg-subtle2 px-2 py-0.5 text-xs font-semibold text-ink-soft">Size {it.size}</span>}
                    {it.note && <p className="mt-1.5 whitespace-pre-line text-xs text-ink-soft">{it.note}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </Section>

          {o.customSize && (
            <Section icon={Ruler} title="Your measurements (inches)">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-3">
                {Object.entries(o.customSize).filter(([k]) => k !== 'notes').map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2"><dt className="text-muted">{LABELS[k] || k[0].toUpperCase() + k.slice(1).replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd className="font-semibold tabular-nums text-ink">{v}</dd></div>
                ))}
              </dl>
              {o.customSize.notes && <p className="mt-3 whitespace-pre-line rounded-xl bg-subtle px-3 py-2 text-sm text-ink-soft">{o.customSize.notes}</p>}
            </Section>
          )}

          <Section icon={Wallet} title="Payment">
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Order total</dt><dd className="font-semibold tabular-nums text-ink">{pkr(o.money.total)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">Paid upfront</dt><dd className="tabular-nums text-ink">{pkr(o.money.paidUpfront)}</dd></div>
              {o.money.upfront.length > 0 && (
                <ul className="space-y-1 rounded-xl bg-subtle px-3 py-2 text-xs">
                  {o.money.upfront.map((p, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-x-3">
                      <span className="text-ink-soft">{longDate(p.date)} · {p.amount < 0 ? 'Refund' : p.method}{p.reference && <span className="text-muted"> · Ref {p.reference}</span>}</span>
                      <span className="font-semibold tabular-nums text-ink">{pkr(p.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex items-center justify-between border-t border-line pt-2">
                <dt className="font-semibold text-ink">{step === 3 && o.money.onDelivery > 0 ? 'Paid on delivery' : 'To pay on delivery'}</dt>
                <dd className="text-lg font-bold tabular-nums text-accent">{o.money.onDelivery > 0 ? pkr(o.money.onDelivery) : <span className="flex items-center gap-1 text-base text-teal-700 dark:text-teal-300"><CheckCircle2 size={16} />Nothing, fully paid</span>}</dd>
              </div>
            </dl>
            {o.money.onDelivery > 0 && step < 3 && <p className="mt-2 text-xs text-muted">Please pay the courier exactly this amount in cash when your parcel arrives.</p>}
          </Section>

          <p className="pb-6 text-center text-xs text-faint">Questions about your order? Message Koko Atelier on WhatsApp.</p>
        </>)}
      </main>
    </div>
  )
}
