// Booking parcels with a courier from the CRM (lib/shipments.js, each courier's connector in lib/couriers):
// one order from its page, or the orders ticked on the Orders list. The couriers and their names come from
// Settings › Courier accounts. The airway bill is saved at booking and printed from here.
import { useState, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { Truck, Printer, CheckCircle2, AlertTriangle, Loader2, RefreshCw, Copy, MessageCircle, ExternalLink } from 'lucide-react'
import { Modal, Field, money } from '../../ui/kit'
import { getCouriers, shipmentPreview, courierCities, courierQuote, shipmentBook, shipmentLabel, shipmentLabels, shipmentDetails, orderShareLink, markMessageSent } from '../../data/storage'
import { openFileData } from '../../utils/fileUpload'

// The couriers set up in Settings › Courier accounts (switched on), the default first
let couriersCache = null
export const loadCouriers = async () => (couriersCache ??= await getCouriers().then((l) => l.filter((c) => c.enabled).sort((a, b) => b.isDefault - a.isDefault)).catch((err) => { couriersCache = null; throw err }))
export const forgetCouriers = () => { couriersCache = null }
export function useCouriers() {
  const [list, setList] = useState(couriersCache || [])
  useEffect(() => { loadCouriers().then(setList, () => {}) }, [])
  return list
}
const citiesCache = new Map()
const loadCities = async (code) => {
  if (!citiesCache.has(code)) citiesCache.set(code, courierCities(code).catch((err) => { citiesCache.delete(code); throw err }))
  return citiesCache.get(code)
}

export async function printAirwayBills(ids) {
  const tab = window.open('', '_blank')
  try {
    const f = ids.length === 1 ? await shipmentLabel(ids[0]) : await shipmentLabels(ids)
    openFileData(f, tab)
    if (f.missing?.length) toast.warning(`Not included: ${f.missing.map((m) => `${m.orderNumber} (${m.reason})`).join('; ')}`, { duration: 12000 })
  } catch (err) { tab?.close(); toast.error(err.message, { duration: 10000 }) }
}

// The customer's tracking page link (/t/:token): copy it, or send it on WhatsApp with a short message
const waNumber = (phone) => { let d = String(phone || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '92' + d.slice(1); return d.length >= 11 ? d : '' }
export function ShareTrackingLink({ orderId, orderNumber, customer, phone, trackingNumber, compact }) {
  const [url, setUrl] = useState('')
  useEffect(() => { orderShareLink(orderId).then((r) => setUrl(r.url), () => setUrl('')) }, [orderId])
  if (!url) return null
  // The message the studio sends with the link (owner's wording)
  const text = `Great news! Your order is on its way. You can track your shipment here:\n${url}`
  const copy = () => navigator.clipboard.writeText(text).then(() => toast.success('Message with the tracking link copied'), () => toast.error("Couldn't copy the message"))
  const wa = waNumber(phone)
  return (
    <div className={compact ? '' : 'rounded-xl border border-line p-3'}>
      <p className="mb-1.5 text-xs font-semibold text-ink">Customer tracking link</p>
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly value={url} onFocus={(e) => e.target.select()} className="input min-w-0 flex-1 py-1.5 font-mono text-[11px]" />
        <button type="button" className="btn-secondary px-2.5 py-1.5 text-xs" onClick={copy} title="Copies the message with the link"><Copy size={13} />Copy message</button>
        <a className="btn-secondary px-2.5 py-1.5 text-xs" target="_blank" rel="noreferrer" href={`https://wa.me/${wa}?text=${encodeURIComponent(text)}`} onClick={() => markMessageSent(orderId, 'tracking').catch(() => {})}><MessageCircle size={13} />WhatsApp</a>
        <a className="btn-secondary px-2.5 py-1.5 text-xs" target="_blank" rel="noreferrer" href={url}><ExternalLink size={13} />Open</a>
      </div>
      <p className="mt-1 text-[11px] text-faint">For this customer only: it opens their order tracking on track.kokoatelier.com, never the CRM. Email, phone and house address stay hidden, and the link stops working 30 days after delivery.</p>
    </div>
  )
}

function Quote({ q, loading, name }) {
  if (loading) return <span className="flex items-center gap-1.5 text-faint"><Loader2 size={13} className="animate-spin" />Getting {name}'s charge…</span>
  if (!q) return <span className="text-faint">Choose the city to see {name}'s charge</span>
  return <span>{name} charge <b className="text-ink">{money(q.total)}</b> <span className="text-faint">({money(q.charges)} + GST {money(q.gst)}{q.chargeableWeight ? `, ${q.chargeableWeight} kg` : ''})</span></span>
}

// ── One order ────────────────────────────────────────────────────────────
export function CourierBookModal({ orderId, open, onClose, onBooked }) {
  const couriers = useCouriers()
  const [code, setCode] = useState(null)
  const [p, setP] = useState(null)
  const [cities, setCities] = useState([])
  const [d, setD] = useState(null)
  const [cityText, setCityText] = useState('')
  const [moveStatus, setMoveStatus] = useState(true)
  const [q, setQ] = useState(null)
  const [quoting, setQuoting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!open) return
    setP(null); setD(null); setDone(null); setError(null); setQ(null)
    shipmentPreview(orderId, code || undefined)
      .then(async (pv) => {
        const cs = await loadCities(pv.courier.code).catch(() => [])
        setP(pv); setCities(cs || [])
        setD(pv.draft); setCityText(pv.draft.cityName || ''); setQ(pv.quote); setMoveStatus(pv.order.status === 'Ready')
      })
      .catch((err) => setError(err.message))
  }, [open, orderId, code])
  useEffect(() => { if (!open) setCode(null) }, [open])
  const name = p?.courier.name || 'the courier'
  const current = couriers.find((c) => c.code === (code || p?.courier.code))

  const city = useMemo(() => cities.find((c) => c.id === d?.cityId), [cities, d?.cityId])
  // The service the account books (Settings › Courier accounts), e.g. Rush for Trax
  const service = current?.settings?.service
  const noRush = !!(service && city && city.modes?.length && !city.modes.includes(service))
  const set = (k, v) => setD((x) => ({ ...x, [k]: v }))
  const pickCity = (text) => {
    setCityText(text)
    const c = cities.find((x) => x.name.toLowerCase() === text.trim().toLowerCase())
    setD((x) => ({ ...x, cityId: c?.id || null }))
  }

  // The courier's charge follows the city, weight, service and amount
  const first = useRef(true)
  useEffect(() => {
    if (!d) return
    if (first.current) { first.current = false; return }
    if (!d.cityId) { setQ(null); return }
    setQuoting(true)
    const t = setTimeout(() => courierQuote(p.courier.code, d).then(setQ, () => setQ(null)).finally(() => setQuoting(false)), 450)
    return () => clearTimeout(t)
  }, [d?.cityId, d?.weight, d?.amount, d?.pickupAddressId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) first.current = true }, [open])

  const blockers = (p?.problems || []).filter((x) => !(d?.cityId && /city/i.test(x)) && !/doesn't deliver/.test(x))
  if (noRush) blockers.push(`${name} doesn't deliver ${service} to ${city.name}: book this one on ${name}'s own site`)
  if (p && current?.connector && !d?.cityId && !blockers.some((x) => /city/i.test(x))) blockers.push(`Choose the ${name} city`)

  const book = async () => {
    setBusy(true)
    try {
      const r = await shipmentBook(orderId, { ...d, courier: p.courier.code, moveStatus })
      setDone(r)
      toast.success(`Booked with ${name}: ${r.trackingNumber}`)
      onBooked?.(r.order)
    } catch (err) { toast.error(err.message, { duration: 10000 }) }
    finally { setBusy(false) }
  }

  const footer = done
    ? <><button className="btn-secondary" onClick={onClose}>Close</button><button className="btn-primary" onClick={() => printAirwayBills([orderId])}><Printer size={15} />Print airway bill</button></>
    : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={book} disabled={!d || busy || blockers.length > 0}><Truck size={15} />{busy ? 'Booking…' : `Book with ${name}`}</button></>

  return (
    <Modal open={open} onClose={onClose} size="lg" title="Book a Courier" subtitle={p ? `${p.order.orderNumber} · ${p.order.customer}` : 'Loading…'} footer={footer}>
      <div className="space-y-4 p-5 text-sm">
        {!done && couriers.length > 1 && (
          <Field label="Courier" hint={current && !current.connector ? `${current.name} isn't connected yet: book on its own site and type the tracking number on the order` : 'Couriers are set up in Settings › Courier accounts'}>
            <select className="input" value={code || p?.courier.code || ''} onChange={(e) => setCode(e.target.value)}>
              {couriers.map((c) => <option key={c.code} value={c.code}>{c.name}{c.isDefault ? ' (default)' : ''}{c.connector ? '' : ' · not connected'}</option>)}
            </select>
          </Field>
        )}
        {error && <p className="rounded-xl bg-rose-50 p-3 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>}
        {!p && !error && <p className="flex items-center gap-2 text-muted"><Loader2 size={15} className="animate-spin" />Reading the order and the courier's cities…</p>}
        {done && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-800 dark:border-teal-900 dark:bg-teal-950/40 dark:text-teal-200">
            <p className="flex items-center gap-2 font-semibold"><CheckCircle2 size={16} />Booked. Tracking number <span className="font-mono">{done.trackingNumber}</span></p>
            <p className="mt-1 text-xs">{done.label ? 'The airway bill is saved on the order: print it now or any time from the order.' : `${name} hasn't sent the airway bill yet; Print fetches it and saves it on the order.`}</p>
          </div>
        )}
        {done && p && <ShareTrackingLink orderId={orderId} orderNumber={p.order.orderNumber} customer={p.order.customer} phone={p.order.phone} trackingNumber={done.trackingNumber} />}
        {p && d && !done && current?.connector !== false && (<>
          <div className="rounded-xl bg-subtle px-3 py-2.5 text-ink-soft">
            <p className="font-semibold text-ink">{p.order.customer} · {p.order.phone || 'no phone'}</p>
            <p className="whitespace-pre-line text-xs">On the order: {[p.order.address, p.order.city].filter(Boolean).join(', ') || 'no address'}</p>
          </div>
          {blockers.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              {blockers.map((b) => <li key={b} className="flex gap-2"><AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />{b}</li>)}
              {blockers.some((b) => !/city/i.test(b)) && <li className="pl-6 text-xs">Fix it on the order (Edit), then book.</li>}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`${name} city`} hint={city ? (noRush ? `No ${service} service to ${city.name}` : `${service || 'The service'} delivers here`) : 'Type and pick from the list'}>
              <input className="input" list="courier-cities" value={cityText} onChange={(e) => pickCity(e.target.value)} placeholder="e.g. Lahore" />
              <datalist id="courier-cities">{cities.map((c) => <option key={c.id} value={c.name} />)}</datalist>
            </Field>
            <Field label="Service" hint="Set in Settings › Courier accounts">
              <div className="input flex items-center bg-subtle text-ink">{service || 'Standard'}</div>
            </Field>
            <Field label="Collect on delivery (PKR)" hint={Number(d.amount) > 0 ? 'Cash on delivery' : 'Nothing to collect: booked as Prepaid'}>
              <input className="input" type="number" min="0" step="1" value={d.amount} onChange={(e) => set('amount', e.target.value)} />
            </Field>
            <Field label="Weight (kg)" hint={`An estimate; ${name} weighs the parcel`}>
              <input className="input" type="number" min="0.1" step="0.1" value={d.weight} onChange={(e) => set('weight', e.target.value)} />
            </Field>
            <Field label="Pickup date">
              <input className="input" type="date" value={d.pickupDate} onChange={(e) => set('pickupDate', e.target.value)} />
            </Field>
            <Field label="Pickup from">
              <select className="input" value={d.pickupAddressId} onChange={(e) => set('pickupAddressId', Number(e.target.value))}>
                {p.pickupAddresses.map((a) => <option key={a.id} value={a.id}>{a.id} · {a.label}</option>)}
              </select>
            </Field>
            <Field label="Address on the airway bill" className="sm:col-span-2" hint="Tidied from the order's address. Check it reads right; changes here apply to this parcel only.">
              <textarea className="input min-h-[64px]" rows={2} maxLength={190} value={d.address} onChange={(e) => set('address', e.target.value)} />
            </Field>
            <Field label="Description on the airway bill" className="sm:col-span-2">
              <input className="input" maxLength={190} value={d.description} onChange={(e) => set('description', e.target.value)} />
            </Field>
            <Field label="Special instructions (optional)" className="sm:col-span-2">
              <input className="input" maxLength={190} value={d.instructions} onChange={(e) => set('instructions', e.target.value)} placeholder="e.g. Call before delivery" />
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <Quote q={q} loading={quoting} name={name} />
            {p.order.status === 'Ready' && (
              <label className="flex cursor-pointer items-center gap-2 text-muted"><input type="checkbox" className="accent-plum-600" checked={moveStatus} onChange={(e) => setMoveStatus(e.target.checked)} />Move to Out for Delivery</label>
            )}
          </div>
        </>)}
      </div>
    </Modal>
  )
}

// ── Several orders from the Orders list ─────────────────────────────────
export function CourierBulkModal({ orders, open, onClose, onDone }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [booking, setBooking] = useState(false)
  const [moveStatus, setMoveStatus] = useState(true)

  useEffect(() => {
    if (!open) return
    let live = true
    setRows(orders.map((o) => ({ o, state: 'loading' })))
    setLoading(true)
    ;(async () => {
      for (const o of orders) {
        // Already booked: nothing to check, just reprint
        const row = o.trackingNumber ? { o, state: 'booked', trackingNumber: o.trackingNumber, before: true }
          : await shipmentPreview(o.id).then((p) => ({ o, p, state: p.problems.length ? 'blocked' : 'ready', pick: !p.problems.length }), (err) => ({ o, state: 'blocked', error: err.message }))
        if (!live) return
        setRows((rs) => rs.map((r) => (r.o.id === o.id ? row : r)))
      }
      if (live) setLoading(false)
    })()
    return () => { live = false }
  }, [open, orders])

  const toBook = rows.filter((r) => r.state === 'ready' && r.pick)
  const courierName = rows.find((r) => r.p)?.p.courier.name
  const booked = rows.filter((r) => r.state === 'booked')
  const bookAll = async () => {
    setBooking(true)
    let ok = 0
    for (const r of toBook) {
      setRows((rs) => rs.map((x) => (x.o.id === r.o.id ? { ...x, state: 'booking' } : x)))
      try {
        const res = await shipmentBook(r.o.id, { ...r.p.draft, courier: r.p.courier.code, moveStatus })
        ok++
        setRows((rs) => rs.map((x) => (x.o.id === r.o.id ? { ...x, state: 'booked', trackingNumber: res.trackingNumber } : x)))
      } catch (err) {
        setRows((rs) => rs.map((x) => (x.o.id === r.o.id ? { ...x, state: 'failed', error: err.message } : x)))
      }
    }
    setBooking(false)
    if (ok) { toast.success(`Booked ${ok} parcel${ok === 1 ? '' : 's'}${courierName ? ` with ${courierName}` : ''}`); onDone?.() }
  }

  const tag = (r) => ({
    loading: <span className="flex items-center gap-1 text-faint"><Loader2 size={12} className="animate-spin" />Checking</span>,
    ready: <span className="text-teal-700 dark:text-teal-300">Ready</span>,
    blocked: <span className="text-amber-700 dark:text-amber-300">Can't book</span>,
    booking: <span className="flex items-center gap-1 text-accent"><Loader2 size={12} className="animate-spin" />Booking</span>,
    booked: <span className="font-mono text-teal-700 dark:text-teal-300">{r.trackingNumber}</span>,
    failed: <span className="text-rose-600">Failed</span>,
  })[r.state]

  return (
    <Modal open={open} onClose={onClose} size="lg" title={courierName ? `Book with ${courierName}` : 'Book a Courier'} subtitle={`${orders.length} order${orders.length === 1 ? '' : 's'} selected`}
      footer={<>
        <button className="btn-secondary" onClick={onClose} disabled={booking}>Close</button>
        {booked.length > 0 && <button className="btn-secondary" onClick={() => printAirwayBills(booked.map((r) => r.o.id))} disabled={booking}><Printer size={15} />Print {booked.length} airway bill{booked.length === 1 ? '' : 's'}</button>}
        <button className="btn-primary" onClick={bookAll} disabled={loading || booking || !toBook.length}><Truck size={15} />{booking ? 'Booking…' : `Book ${toBook.length}`}</button>
      </>}>
      <div className="divide-y divide-line text-sm">
        {rows.map((r) => (
          <div key={r.o.id} className="flex gap-3 px-5 py-3">
            <input type="checkbox" className="mt-1 accent-plum-600" disabled={r.state !== 'ready' || booking} checked={r.state === 'ready' ? !!r.pick : r.state === 'booked' || r.state === 'booking'}
              onChange={(e) => setRows((rs) => rs.map((x) => (x.o.id === r.o.id ? { ...x, pick: e.target.checked } : x)))} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="font-semibold text-ink">{r.o.orderNumber} <span className="font-normal text-muted">{r.o.customer}</span></p>
                <span className="text-xs">{tag(r)}</span>
              </div>
              {r.p && <p className="text-xs text-ink-soft">{r.p.draft.address}</p>}
              {r.p && <p className="text-xs text-muted">{r.p.draft.cityName || r.o.city || 'No city'} ·{Number(r.p.draft.amount) > 0 ? `COD ${money(r.p.draft.amount)}` : 'Prepaid'}{r.p.quote ? ` · ${r.p.courier.name} ${money(r.p.quote.total)}` : ''}</p>}
              {r.before && <p className="text-xs text-muted">Already booked</p>}
              {(r.p?.problems?.length > 0 || r.error) && <p className="text-xs text-amber-700 dark:text-amber-300">{r.error || r.p.problems.join('. ')}</p>}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs text-muted">
          <span>Booked with the default courier and its usual settings (Settings › Courier accounts): 1 kg, today's pickup, balance due as COD, tidied address. Open an order to change them or pick another courier.</span>
          <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="accent-plum-600" checked={moveStatus} onChange={(e) => setMoveStatus(e.target.checked)} />Move Ready orders to Out for Delivery</label>
        </div>
      </div>
    </Modal>
  )
}

// ── The parcel on the order page: tracking history, the courier's charges and its COD payout ──────────────
const when = (iso) => (iso ? new Date(iso.includes('T') ? iso : iso.replace(' ', 'T')).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '')
export function CourierShipment({ orderId, trackingNumber, order }) {
  const [d, setD] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [all, setAll] = useState(false)
  const load = async () => {
    setLoading(true); setError(null)
    try { setD(await shipmentDetails(orderId)) } catch (err) { setError(err.message) } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [orderId, trackingNumber]) // eslint-disable-line react-hooks/exhaustive-deps

  const name = d?.courier?.name || order?.shipment?.courierName || 'the courier'
  const delivered = /delivered/i.test(d?.status || '') && !/return|unsuccess/i.test(d?.status || '')
  const shown = all ? d?.history || [] : (d?.history || []).slice(0, 4)
  const row = (k, v, strong) => (v == null || v === false ? null : <div className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className={`text-right tabular-nums ${strong ? 'font-semibold text-ink' : 'text-ink-soft'}`}>{v}</dd></div>)
  const pk = (v) => money(v, 'PKR', 2)
  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs text-muted">{trackingNumber}</p>
          <p className={`font-semibold ${delivered ? 'text-teal-700 dark:text-teal-300' : 'text-ink'}`}>{d?.status || (loading ? `Asking ${name}…` : '—')}</p>
          {d?.shipment && <p className="text-xs text-muted">{[d.shipment.origin, d.shipment.destination].filter(Boolean).join(' → ')}{d.shipment.shippingMode ? ` · ${d.shipment.shippingMode}` : ''}{d.shipment.weight ? ` · ${d.shipment.weight} kg` : ''}</p>}
          {d?.shipment?.bookedWeight != null && d.shipment.weight != null && d.shipment.weight !== d.shipment.bookedWeight && (
            <p className="mt-1 inline-block rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              Booked {d.shipment.bookedWeight} kg · {name} weighed {d.shipment.weight} kg ({d.shipment.weight > d.shipment.bookedWeight ? '+' : ''}{Math.round((d.shipment.weight - d.shipment.bookedWeight) * 100) / 100} kg)
            </p>
          )}
        </div>
        {d?.courier?.connected !== false && <div className="flex flex-shrink-0 gap-1.5">
          <button className="btn-secondary px-2.5 py-1.5 text-xs" onClick={load} disabled={loading} aria-label={`Refresh from ${name}`} title={`Refresh from ${name}`}><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /></button>
          <button className="btn-secondary px-2.5 py-1.5 text-xs" onClick={() => printAirwayBills([orderId])}><Printer size={13} />Airway bill</button>
        </div>}
      </div>
      {d?.courier?.connected === false && <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted">{name} isn't connected to the CRM yet: follow the parcel and print its airway bill on {name}'s own site.</p>}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>}
      {d?.errors?.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{d.errors.join(' · ')}</p>}

      {d?.history?.length > 0 && (
        <ol className="relative ml-1 space-y-3 border-l border-line pl-4">
          {shown.map((h, i) => (
            <li key={i} className="relative">
              <span className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${i === 0 ? 'bg-accent' : 'bg-line-strong'}`} />
              <p className={i === 0 ? 'font-semibold text-ink' : 'text-ink-soft'}>{String(h.status).replace(/^Shipment - /, '')}{h.reason && <span className="font-normal text-amber-700 dark:text-amber-300"> · {h.reason}</span>}</p>
              <p className="text-[11px] text-faint">{when(h.at)}</p>
            </li>
          ))}
          {d.history.length > 4 && <li><button className="text-xs font-semibold text-accent" onClick={() => setAll((x) => !x)}>{all ? 'Show less' : `Show all ${d.history.length} updates`}</button></li>}
        </ol>
      )}

      {(d?.charges || d?.shipment) && (
        <div className="grid gap-4 border-t border-line pt-3 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 font-label text-[11px] font-semibold uppercase tracking-wider text-muted">{name} charges</p>
            {d.charges ? (
              <dl className="space-y-0.5 text-xs">
                {row('Weight charge', d.charges.weight != null && pk(d.charges.weight))}
                {row('Fuel surcharge', !!d.charges.fuel && pk(d.charges.fuel))}
                {row('FAF', !!d.charges.faf && pk(d.charges.faf))}
                {row('Cash handling', !!d.charges.cashHandling && pk(d.charges.cashHandling))}
                {row('GST', d.charges.gst != null && pk(d.charges.gst))}
                {row('Total', pk(d.charges.total), true)}
              </dl>
            ) : <p className="text-xs text-faint">{name} hasn't charged it yet</p>}
          </div>
          <div>
            <p className="mb-1.5 font-label text-[11px] font-semibold uppercase tracking-wider text-muted">Cash on delivery</p>
            <dl className="space-y-0.5 text-xs">
              {row('To collect', d.shipment?.collect != null && money(d.shipment.collect))}
              {d.expected && d.expected.collect > 0 && (<>
                {row(`Less ${name} charges`, d.expected.final ? `− ${pk(d.expected.charges)}` : 'after weighing')}
                {row('Less income tax 2% (WHT)', `− ${pk(d.expected.wht)}`)}
                {row('Less COD sales tax 2%', `− ${pk(d.expected.sst)}`)}
                {row(d.expected.final ? `${name} should pay` : `${name} should pay, before charges`, pk(d.expected.final ? d.expected.payout : d.expected.collect - d.expected.wht - d.expected.sst), true)}
              </>)}
              {row('Payment status', d.paymentStatus || 'Not paid out yet', !!d.paymentStatus)}
            </dl>
            {d.expected?.collect > 0 && <p className="mt-1 text-[11px] text-faint">{name} also takes a transfer fee per payout. The books use the courier's invoice when it comes.</p>}
            {d.payments.length > 0 && (
              <ul className="mt-2 space-y-1 border-t border-line pt-2 text-xs">
                {d.payments.map((x) => <li key={x.id} className="flex justify-between gap-2"><span className="text-muted">Payment #{x.id} · {when(x.at)}</span><span className="font-semibold tabular-nums text-ink">{pk(x.payable ?? x.amount)}</span></li>)}
              </ul>
            )}
          </div>
        </div>
      )}
      {order && <div className="border-t border-line pt-3"><ShareTrackingLink compact orderId={orderId} orderNumber={order.orderNumber} customer={order.customer} phone={order.phone} trackingNumber={trackingNumber} /></div>}
    </div>
  )
}

// ── A tracking number booked outside the CRM (the courier's own site): typed in, with its courier ──
export function TrackingNumberModal({ open, order, onClose, onSave }) {
  const couriers = useCouriers()
  const [code, setCode] = useState('')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setValue(order?.trackingNumber || '')
    setCode(order?.shipment?.courier || '')
  }, [open, order])
  const chosen = code || couriers[0]?.code || ''
  const name = couriers.find((c) => c.code === chosen)?.name || 'the courier'
  const save = async () => {
    setBusy(true)
    try { await onSave({ trackingNumber: value.trim(), courier: chosen }); onClose() } catch (err) { toast.error(err.message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Tracking Number" subtitle={order ? `${order.orderNumber} · ${order.customer}` : ''}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy || !chosen}>{busy ? 'Saving…' : value.trim() ? 'Save' : 'Remove'}</button></>}>
      <div className="space-y-4 p-5 text-sm">
        <Field label="Courier" hint="Switched on in Settings › Courier accounts">
          <select className="input" value={chosen} onChange={(e) => setCode(e.target.value)} disabled={!!order?.shipment && !!order?.trackingNumber}>
            {couriers.map((c) => <option key={c.code} value={c.code}>{c.name}{c.isDefault ? ' (default)' : ''}</option>)}
          </select>
        </Field>
        <Field label="Tracking number" hint={`The number on ${name}'s airway bill. It links the parcel to the courier's tracking and payouts. Leave it empty to remove it.`}>
          <input className="input font-mono" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 22320263606690" autoFocus />
        </Field>
      </div>
    </Modal>
  )
}
