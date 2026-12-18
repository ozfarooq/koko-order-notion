import { useState, useEffect, useMemo } from 'react'
import CountrySelect, { DEFAULT_COUNTRY } from '../ui/CountrySelect'
import { useNavigate, useParams, useLocation } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { toast } from 'sonner'
import { ArrowLeft, Save, Plus, Trash2, Shirt, User, Ruler, CreditCard, Truck, StickyNote, Minus, Gift, Warehouse } from 'lucide-react'
import { addOrder, updateOrder, getOrderById, getNextNumbers, getCustomer, getPiecesForOrder, getProducts, STATUS_OPTIONS, CHANNELS } from '../data/storage'
import { MEASUREMENT_FIELDS, SIZE_OPTIONS } from '../data/measurements'
import CustomerPicker from './orders/CustomerPicker'
import ProductPicker from './orders/ProductPicker'
import { Field, money, Skeleton } from '../ui/kit'
import { ease } from '../ui/motion'
import { titleCase } from '../ui/text'

const today = () => new Date().toISOString().slice(0, 10)
const sameText = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b || '').replace(/\s+/g, ' ').trim().toLowerCase()
let keySeq = 0
const lineKey = () => `l${++keySeq}`

// address / city / country are the customer's saved address; the delivery address is the same unless
// sameAddress is unticked, then deliveryAddress / deliveryCity / deliveryCountry are used for this order only
const EMPTY = {
  customerId: null, customer: '', phone: '', email: '', address: '', city: '', country: '',
  sameAddress: true, deliveryAddress: '', deliveryCity: '', deliveryCountry: '',
  items: [], status: 'New', orderDate: today(), deliveryDate: '', channel: '', shopifyOrderNumber: '',
  amount: '', amountManual: false, advancePaid: '', paymentNotes: '', specialInstructions: '', orderType: 'Sale', prHandle: '',
  measurements: {},
  // A discount on the order: its kind, given in rupees or as a % of the items, and a note
  discountType: '', discountMode: 'rs', discountValue: '', discountNote: '',
  // How it reaches the customer; '' = follow the channel (Studio and WhatsApp are collected from the studio)
  fulfilment: '',
}

const FULFILMENTS = [['courier', 'Courier'], ['pickup', 'Studio pickup'], ['hand_delivery', 'Hand delivery']]
const fulfilmentFor = (channel) => (['Studio', 'WhatsApp'].includes(channel) ? 'pickup' : 'courier')

export const DISCOUNT_TYPES = [['friends_family', 'Friends & Family'], ['website_sale', 'Website Sale'], ['other', 'Other']]

function Section({ icon: Icon, title, hint, children, action }) {
  return (
    <motion.section layout className="card p-5">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-plum-50 text-plum-600 dark:bg-plum-900/40 dark:text-plum-300"><Icon size={16} /></div>
        <div className="flex-1"><h2 className="font-display text-[17px] font-semibold text-ink">{titleCase(title)}</h2>{hint && <p className="text-xs text-muted">{hint}</p>}</div>
        {action}
      </div>
      {children}
    </motion.section>
  )
}

export default function OrderForm() {
  const navigate = useNavigate()
  const { id } = useParams()
  const isEdit = Boolean(id)
  const [form, setForm] = useState(EMPTY)
  const [orderNumber, setOrderNumber] = useState('')
  const [next, setNext] = useState(null)
  const [loading, setLoading] = useState(isEdit)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState({})
  const [picking, setPicking] = useState(false)
  const { state } = useLocation()

  // "New order" from a customer profile starts with that customer filled in
  useEffect(() => {
    if (isEdit || !state?.customerId) return
    getCustomer(state.customerId).then((c) => setForm((f) => ({
      ...f, customerId: c.id, customer: c.name, phone: c.phone, email: c.email, address: c.address, city: c.city, country: c.country || '',
      measurements: c.latestMeasurements ? Object.fromEntries(Object.entries(c.latestMeasurements).filter(([k]) => !['orderId', 'orderNumber'].includes(k))) : f.measurements,
    }))).catch(() => {})
  }, [state?.customerId, isEdit])

  // "Sell this piece" from Inventory: one line for that exact studio piece, at its asking price
  useEffect(() => {
    const p = state?.stockPiece
    if (isEdit || !p) return
    getProducts().catch(() => []).then((list) => {
      const prod = list.find((x) => x.id === p.productId)
      setForm((f) => (f.items.some((l) => l.pinId === p.id) ? f : {
        ...f,
        items: [...f.items, {
          key: lineKey(), productId: p.productId, product: p.product, imageUrl: p.imageUrl, collection: p.collection,
          size: p.size, quantity: 1, productPrice: prod?.listPricePkr ?? prod?.pricePkr ?? null,
          listPrice: p.askingPricePkr ?? prod?.listPricePkr ?? prod?.pricePkr ?? null,
          unitPrice: p.askingPricePkr ?? prod?.listPricePkr ?? prod?.pricePkr ?? '',
          note: p.damaged ? `Sold as is (damaged)${p.damageNote ? `: ${p.damageNote}` : ''}` : '',
          useStock: true, pinId: p.id,
        }],
      }))
    })
  }, [state?.stockPiece, isEdit])

  // New orders: show the number they'll get and continue the Shopify numbering
  useEffect(() => {
    if (isEdit) return
    getNextNumbers().then(setNext).catch(() => {})
  }, [isEdit])

  useEffect(() => {
    if (!isEdit) return
    getOrderById(id).then((o) => {
      const items = o.items.map((i) => ({
        key: lineKey(), productId: i.productId, product: i.product, imageUrl: i.imageUrl, collection: i.collection,
        size: i.size || '', quantity: i.quantity, unitPrice: i.unitPrice ?? '', note: i.note || '', listPrice: i.listPrice != null ? Number(i.listPrice) : null,
        productPrice: i.productPrice != null ? Number(i.productPrice) : null,
        useStock: (o.stockPieces || []).some((s) => s.productId === i.productId && s.size === i.size && s.status === 'At Studio'),
      }))
      const subtotal = items.reduce((s, i) => s + (Number(i.unitPrice) || 0) * i.quantity, 0)
      setOrderNumber(o.orderNumber)
      setForm({
        ...EMPTY,
        customerId: o.customerId, customer: o.customer, phone: o.phone, email: o.email,
        address: o.customerAddress, city: o.customerCity, country: o.customerCountry,
        // Delivered somewhere other than the customer's saved address?
        sameAddress: !o.address || (sameText(o.address, o.customerAddress) && sameText(o.city, o.customerCity)),
        deliveryAddress: o.address, deliveryCity: o.city, deliveryCountry: o.country,
        items, status: o.status, orderDate: o.orderDate || today(), deliveryDate: o.deliveryDate || '',
        channel: o.channel || '', shopifyOrderNumber: o.shopifyOrderNumber || '',
        amount: o.amount ?? '', amountManual: false, advancePaid: o.advancePaid ?? '',
        // What came off the items' price on top of any line prices: a % when it was given as one, else rupees
        discountType: o.discountType || (o.orderType !== 'PR' && Number(o.amount) < subtotal ? 'other' : ''),
        discountMode: o.discountPct ? 'pct' : 'rs',
        discountValue: o.discountPct ? String(o.discountPct) : o.orderType !== 'PR' && Number(o.amount) < subtotal ? String(Math.round((subtotal - Number(o.amount)) * 100) / 100) : '',
        discountNote: o.discountNote || '',
        fulfilment: o.fulfilment || 'courier',
        orderType: o.orderType || 'Sale', prHandle: o.prHandle || '',
        paymentNotes: o.paymentNotes, specialInstructions: o.specialInstructions, measurements: o.measurements || {},
      })
    }).catch(() => { toast.error('Order not found'); navigate('/orders') })
      .finally(() => setLoading(false))
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const setLine = (key, patch) => setForm((f) => ({ ...f, items: f.items.map((l) => (l.key === key ? { ...l, ...patch } : l)) }))
  const removeLine = (key) => setForm((f) => ({ ...f, items: f.items.filter((l) => l.key !== key) }))
  const addProduct = (p) => {
    setPicking(false)
    setForm((f) => ({ ...f, items: [...f.items, { key: lineKey(), productId: p.id, product: p.name, imageUrl: p.imageUrl, collection: p.collection, size: 'Medium', quantity: 1,
      unitPrice: p.listPricePkr ?? p.pricePkr ?? '', listPrice: p.listPricePkr ?? p.pricePkr ?? null, productPrice: p.listPricePkr ?? p.pricePkr ?? null }] }))
    setErrors((e) => ({ ...e, items: undefined }))
  }
  const addCustomLine = () => setForm((f) => ({ ...f, items: [...f.items, { key: lineKey(), productId: null, product: '', size: 'Custom', quantity: 1, unitPrice: '' }] }))

  // Studio pieces (shoot samples, reseller returns) that could fill a line instead of stitching a new one
  const [studio, setStudio] = useState([])
  const productKey = [...new Set(form.items.map((l) => l.productId).filter(Boolean))].sort().join(',')
  useEffect(() => {
    if (!productKey) { setStudio([]); return }
    getPiecesForOrder(productKey, isEdit ? id : null).then(setStudio).catch(() => setStudio([]))
  }, [productKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Hand out pieces line by line; pieces already reserved for this order come first
  const stock = useMemo(() => {
    const pool = [...studio].sort((a, b) => Number(b.reserved) - Number(a.reserved))
    const byLine = {}
    for (const l of form.items) {
      // Damaged pieces are only used when chosen on purpose ("Sell this piece", or already on this order); the chosen piece goes first
      const match = pool.filter((p) => p.productId === l.productId && p.size === l.size && (!p.damaged || p.reserved || p.id === l.pinId))
        .sort((a, b) => Number(b.id === l.pinId) - Number(a.id === l.pinId))
      const take = l.useStock ? match.slice(0, Number(l.quantity) || 1) : []
      byLine[l.key] = { available: match, taken: take }
      take.forEach((p) => pool.splice(pool.indexOf(p), 1))
    }
    return byLine
  }, [studio, form.items])
  const stockPieceIds = Object.values(stock).flatMap((x) => x.taken.map((p) => p.id))

  const subtotal = useMemo(() => form.items.reduce((s, l) => s + (Number(l.unitPrice) || 0) * (Number(l.quantity) || 0), 0), [form.items])
  // Actual prices (Catalogue › Price list); a line charged below its actual price is a discount already (a website sale)
  const listTotal = useMemo(() => form.items.reduce((s, l) => s + Math.max(Number(l.listPrice ?? l.unitPrice) || 0, Number(l.unitPrice) || 0) * (Number(l.quantity) || 0), 0), [form.items])
  const isPR = form.orderType === 'PR'
  const extra = isPR ? 0 : Math.min(subtotal, Math.max(0, form.discountMode === 'pct'
    ? Math.round(subtotal * (Number(form.discountValue) || 0)) / 100 : Number(form.discountValue) || 0))
  const amount = isPR ? 0 : Math.round((subtotal - extra) * 100) / 100
  const discount = isPR ? 0 : Math.max(0, Math.round((listTotal - amount) * 100) / 100)
  // Typing the order total instead: the difference becomes the discount, in rupees
  const setTotal = (v) => setForm((f) => ({ ...f, discountMode: 'rs', discountValue: v === '' ? '' : String(Math.max(0, Math.round((subtotal - Number(v)) * 100) / 100)),
    discountType: f.discountType || (Number(v) < subtotal ? 'other' : '') }))
  const balance = isPR ? 0 : amount - (Number(form.advancePaid) || 0)

  const validate = () => {
    const e = {}
    if (!form.customer.trim()) e.customer = 'Choose or add a customer'
    if (!form.items.some((l) => l.productId || l.product.trim())) e.items = 'Add at least one product'
    if (!amount && !isPR) e.amount = 'Enter the order amount'
    if (!isPR && discount > 0 && !form.discountType) e.discount = 'Say what kind of discount this is'
    if (!isPR && form.discountMode === 'pct' && Number(form.discountValue) > 100) e.discount = 'A discount can be 100% at most'
    if (!form.channel && !isEdit) e.channel = 'Choose where the order came from'
    setErrors(e)
    if (Object.keys(e).length) toast.error(Object.values(e)[0])
    return !Object.keys(e).length
  }

  const handleSubmit = async (e) => {
    e?.preventDefault()
    if (!validate()) return
    setSaving(true)
    const payload = {
      customerId: form.customerId, customer: form.customer, phone: form.phone, email: form.email,
      // the customer's saved address, and where this order goes
      customerAddress: form.address, customerCity: form.city, customerCountry: form.country || DEFAULT_COUNTRY,
      address: form.sameAddress ? form.address : form.deliveryAddress, city: form.sameAddress ? form.city : form.deliveryCity,
      country: (form.sameAddress ? form.country : form.deliveryCountry) || DEFAULT_COUNTRY,
      items: form.items.filter((l) => l.productId || l.product.trim()).map((l) => ({
        productId: l.productId, product: l.product, size: l.size, quantity: Number(l.quantity) || 1,
        unitPrice: l.unitPrice === '' ? null : Number(l.unitPrice), note: l.note,
        listPrice: l.listPrice == null || l.listPrice === '' ? null : Math.max(Number(l.listPrice), Number(l.unitPrice) || 0),
      })),
      status: form.status, orderDate: form.orderDate, deliveryDate: form.deliveryDate,
      ...(form.channel ? { channel: form.channel, shopifyOrderNumber: form.channel === 'Shopify' ? form.shopifyOrderNumber : '' } : {}),
      orderType: form.orderType, prHandle: isPR ? form.prHandle : '',
      stockPieceIds,
      amount, advancePaid: isPR ? 0 : Number(form.advancePaid) || 0,
      discountType: isPR || discount <= 0 ? '' : form.discountType,
      discountPct: !isPR && discount > 0 && form.discountMode === 'pct' && Number(form.discountValue) > 0 ? Number(form.discountValue) : '',
      discountNote: isPR || discount <= 0 ? '' : form.discountNote,
      fulfilment: form.fulfilment || fulfilmentFor(form.channel),
      paymentNotes: form.paymentNotes, specialInstructions: form.specialInstructions, measurements: form.measurements,
    }
    try {
      if (isEdit) {
        await updateOrder(id, payload)
        toast.success(`${orderNumber} updated`)
        navigate(`/orders/${id}`)
      } else {
        const created = await addOrder(payload)
        toast.success(`${created.orderNumber} created`)
        navigate(`/orders/${created.id}`)
      }
    } catch (err) {
      toast.error(`Couldn't save: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6 lg:p-8"><Skeleton className="h-12 w-64" /><Skeleton className="h-64" /><Skeleton className="h-64" /></div>

  return (
    <form onSubmit={handleSubmit} className="mx-auto max-w-6xl space-y-6 p-4 pb-28 sm:p-6 lg:p-8 lg:pb-8">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button type="button" className="btn-icon border border-line bg-surface" onClick={() => navigate(-1)} aria-label="Back"><ArrowLeft size={16} /></button>
        <div className="flex-1">
          <p className="eyebrow">{isEdit ? 'Edit order' : next ? `New order · ${next.orderNumber}` : 'New order'}</p>
          <h1 className="text-3xl text-ink">{isEdit ? orderNumber : 'Create an Order'}</h1>
        </div>
        <button type="submit" className="btn-primary hidden lg:inline-flex" disabled={saving}><Save size={15} />{saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create order'}</button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Section icon={User} title="Customer" hint="Search existing customers so repeat clients keep one record">
            <CustomerPicker value={form} onChange={(c) => { setForm((f) => ({ ...f, ...c })); setErrors((e) => ({ ...e, customer: undefined })) }} error={errors.customer} />
            <AnimatePresence initial={false}>
              {(form.customerId || form.customer) && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease }} className="overflow-hidden">
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field label="Name"><input className="input" value={form.customer} onChange={set('customer')} /></Field>
                    <Field label="Phone"><input className="input" type="tel" value={form.phone} onChange={set('phone')} placeholder="03xx xxxxxxx" /></Field>
                    <Field label="Email" className="sm:col-span-2"><input className="input" type="email" value={form.email} onChange={set('email')} /></Field>
                    <Field label="Address" hint="Saved on the customer's record" className="sm:col-span-2"><textarea className="input" rows={3} value={form.address} onChange={set('address')} placeholder="House, street, area" /></Field>
                    <Field label="City"><input className="input" value={form.city} onChange={set('city')} placeholder="Lahore" /></Field>
                    <Field label="Country"><CountrySelect value={form.country} onChange={(v) => setForm((f) => ({ ...f, country: v }))} /></Field>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </Section>

          <Section icon={Shirt} title="Items" hint="Prices come from the price list (Catalogue › Price list); adjust per line if needed"
            action={<button type="button" className="btn-secondary px-3 py-1.5 text-xs" onClick={() => setPicking(true)}><Plus size={14} />Add product</button>}>
            {form.items.length === 0 ? (
              <button type="button" onClick={() => setPicking(true)}
                className={`flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-10 text-sm transition hover:border-plum-300 hover:text-accent ${errors.items ? 'border-rose-300 text-rose-600' : 'border-line text-muted'}`}>
                <Shirt size={24} />Choose products from the catalogue
              </button>
            ) : (
              <ul className="space-y-3">
                <AnimatePresence initial={false}>
                  {form.items.map((l) => (
                    <motion.li key={l.key} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.22, ease }}
                      className="flex flex-col gap-3 rounded-xl border border-line p-3 sm:flex-row sm:flex-wrap sm:items-center">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <div className="h-16 w-12 flex-shrink-0 overflow-hidden rounded-lg bg-subtle2">
                          {l.imageUrl ? <img src={l.imageUrl} alt="" className="h-full w-full object-cover" /> : <div className="flex h-full items-center justify-center text-faint"><Shirt size={18} /></div>}
                        </div>
                        <div className="min-w-0 flex-1">
                          {l.productId
                            ? <><p className="truncate font-medium text-ink">{l.product}</p><p className="truncate text-xs text-faint">{l.collection || 'Separates'}</p></>
                            : <input className="input" placeholder="Custom item description" value={l.product} onChange={(e) => setLine(l.key, { product: e.target.value })} />}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select className="input w-28" value={l.size} onChange={(e) => setLine(l.key, { size: e.target.value })}>
                          {[...new Set([...SIZE_OPTIONS, l.size].filter(Boolean))].map((s) => <option key={s}>{s}</option>)}
                        </select>
                        <div className="flex items-center rounded-lg border border-line">
                          <button type="button" className="px-2 py-2 text-muted hover:text-ink" onClick={() => setLine(l.key, { quantity: Math.max(1, (Number(l.quantity) || 1) - 1) })} aria-label="Less"><Minus size={13} /></button>
                          <span className="w-6 text-center text-sm font-semibold text-ink">{l.quantity}</span>
                          <button type="button" className="px-2 py-2 text-muted hover:text-ink" onClick={() => setLine(l.key, { quantity: (Number(l.quantity) || 1) + 1 })} aria-label="More"><Plus size={13} /></button>
                        </div>
                        <div className="relative w-32">
                          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-faint">PKR</span>
                          <input type="number" min="0" className="input pl-10" value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} placeholder="Price" />
                        </div>
                        <button type="button" className="btn-icon hover:text-rose-600" onClick={() => removeLine(l.key)} aria-label="Remove"><Trash2 size={15} /></button>
                      </div>
                      {!isPR && l.listPrice > 0 && Number(l.unitPrice) < l.listPrice && (
                        <p className="w-full text-xs text-muted">Actual price {money(l.listPrice)}, charged {money(Number(l.unitPrice) || 0)} ({Math.round((1 - (Number(l.unitPrice) || 0) / l.listPrice) * 100)}% off)</p>
                      )}
                      {isPR && l.productId && !Number(l.unitPrice) && (l.productPrice || l.listPrice) > 0 && (
                        <button type="button" onClick={() => setLine(l.key, { unitPrice: l.productPrice || l.listPrice, listPrice: l.productPrice || l.listPrice })}
                          className="flex w-full items-center gap-2 rounded-lg bg-pink-50 px-3 py-2 text-left text-xs text-pink-800 transition hover:bg-pink-100 dark:bg-pink-950/40 dark:text-pink-200">
                          <Gift size={14} className="flex-shrink-0" />The price is 0, so this gift's value won't be recorded. <b className="underline">Use the actual price ({money(l.productPrice || l.listPrice)})</b>
                        </button>
                      )}
                      {l.productId && l.note !== undefined && l.note !== '' && (
                        <input className="input py-1.5 text-xs" value={l.note} onChange={(e) => setLine(l.key, { note: e.target.value })} aria-label="Line note" />
                      )}
                      {stock[l.key]?.available.length > 0 && (() => {
                        const { available, taken } = stock[l.key]
                        const samples = available.filter((p) => p.kind === 'Sample').length
                        const what = samples === available.length ? `shoot sample${samples > 1 ? 's' : ''}` : samples ? 'pieces, incl. a shoot sample' : `piece${available.length > 1 ? 's' : ''}`
                        return (
                          <label className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-xs transition ${l.useStock ? 'bg-plum-50 text-plum-800 dark:bg-plum-900/30 dark:text-plum-200' : 'bg-subtle text-muted hover:text-ink'}`}>
                            <input type="checkbox" className="h-4 w-4 accent-[#7B2D45]" checked={!!l.useStock} onChange={(e) => setLine(l.key, { useStock: e.target.checked })} />
                            <Warehouse size={14} className="flex-shrink-0" />
                            <span>
                              {available.length} {l.size} {what} at the studio. {l.useStock
                                ? <b>Using {taken.length} from stock{taken.some((p) => p.damaged) ? ' (damaged piece, sold as is)' : ''}{taken.length < (Number(l.quantity) || 1) ? '; the rest will be stitched' : ''}.</b>
                                : 'Tick to send it instead of stitching a new one.'}
                            </span>
                          </label>
                        )
                      })()}
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            )}
            <div className="mt-3 flex items-center justify-between text-sm">
              <button type="button" className="text-xs font-semibold text-muted hover:text-accent" onClick={addCustomLine}>+ Custom item</button>
              {form.items.length > 0 && <p className="text-muted">{isPR ? 'Value given' : 'Items total'} <span className="ml-2 font-semibold text-ink">{money(subtotal)}</span></p>}
            </div>
            {isPR && form.items.length > 0 && <p className="mt-2 text-[11px] text-faint">PR / gift: keep each outfit's website price. It's recorded as the value given; nothing is charged.</p>}
          </Section>

          <Section icon={Truck} title="Delivery">
            <div className="mb-4 flex flex-wrap gap-1.5">
              {FULFILMENTS.map(([v, l]) => {
                const on = (form.fulfilment || fulfilmentFor(form.channel)) === v
                return (
                  <button key={v} type="button" onClick={() => setForm((f) => ({ ...f, fulfilment: v }))}
                    className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${on ? 'border-brand-primary bg-brand-primary text-white' : 'border-line bg-surface text-ink hover:border-plum-300'}`}>{l}</button>
                )
              })}
            </div>
            {(form.fulfilment || fulfilmentFor(form.channel)) === 'pickup' && <p className="mb-3 text-xs text-muted">The customer collects it from the studio: no courier booking. Mark it collected on the order when they do.</p>}
            <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-ink">
              <input type="checkbox" checked={form.sameAddress} onChange={(e) => setForm((f) => ({ ...f, sameAddress: e.target.checked,
                ...(!e.target.checked && !f.deliveryAddress ? { deliveryAddress: f.address, deliveryCity: f.city, deliveryCountry: f.country } : {}) }))} />
              Deliver to the customer's address
            </label>
            {form.sameAddress ? (
              <p className="mt-3 whitespace-pre-wrap rounded-xl bg-subtle/70 p-3 text-sm text-ink-soft">
                {form.address || form.city ? [form.address, form.city, form.country || DEFAULT_COUNTRY].filter(Boolean).join('\n') : 'Add the address in the customer details above.'}</p>
            ) : (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <Field label="Delivery address" hint="For this order only; the customer's saved address stays as it is" className="sm:col-span-2">
                  <textarea className="input" rows={3} value={form.deliveryAddress} onChange={set('deliveryAddress')} placeholder="House, street, area" /></Field>
                <Field label="City"><input className="input" value={form.deliveryCity} onChange={set('deliveryCity')} placeholder="Lahore" /></Field>
                <Field label="Country"><CountrySelect value={form.deliveryCountry} onChange={(v) => setForm((f) => ({ ...f, deliveryCountry: v }))} /></Field>
              </div>
            )}
          </Section>

          <Section icon={Ruler} title="Measurements" hint="Inches · leave blank what isn't needed">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {MEASUREMENT_FIELDS.map((m) => (
                <Field key={m.key} label={m.label}>
                  <input className="input" inputMode="decimal" value={form.measurements[m.key] || ''}
                    onChange={(e) => setForm((f) => ({ ...f, measurements: { ...f.measurements, [m.key]: e.target.value } }))} />
                </Field>
              ))}
            </div>
            <Field label="Measurement notes" className="mt-4">
              <textarea className="input" rows={2} value={form.measurements.additionalNotes || ''}
                onChange={(e) => setForm((f) => ({ ...f, measurements: { ...f.measurements, additionalNotes: e.target.value } }))} />
            </Field>
          </Section>

          <Section icon={StickyNote} title="Notes">
            <Field label="Special instructions"><textarea className="input" rows={3} value={form.specialInstructions} onChange={set('specialInstructions')} /></Field>
          </Section>
        </div>

        {/* Summary */}
        <aside className="min-w-0 space-y-6 lg:sticky lg:top-6 lg:self-start">
          <section className="card space-y-4 p-5">
            <h2 className="section-title">Order</h2>
            <Field label="Order type" hint={isPR ? 'Sent free to an influencer. Not counted as revenue.' : undefined}>
              <div className="grid grid-cols-2 gap-1.5">
                {[['Sale', 'Sale'], ['PR', 'PR / gift']].map(([v, l]) => (
                  <button key={v} type="button" onClick={() => setForm((f) => ({ ...f, orderType: v }))}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition ${form.orderType === v ? 'border-brand-primary bg-brand-primary text-white' : 'border-line bg-surface text-ink hover:border-plum-300'}`}>
                    {v === 'PR' && <Gift size={14} />}{l}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Sales channel" error={errors.channel}>
              <div className="flex flex-wrap gap-1.5">
                {CHANNELS.map((c) => (
                  <button key={c} type="button" onClick={() => setForm((f) => ({ ...f, channel: c }))}
                    className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${form.channel === c ? 'border-brand-primary bg-brand-primary text-white' : 'border-line bg-surface text-ink hover:border-plum-300'}`}>
                    {c}
                  </button>
                ))}
              </div>
            </Field>
            {form.channel === 'Shopify' && (
              <Field label="Shopify order no." hint={isEdit ? undefined : 'Website orders are best brought in with Orders › Import from Koko Atelier Shopify Store, which fills this in.'}>
                <input className="input" value={form.shopifyOrderNumber} onChange={set('shopifyOrderNumber')} placeholder={next?.lastShopify ? `Last saved: ${next.lastShopify}` : '#1195'} />
              </Field>
            )}
            <Field label="Status">
              <select className="input" value={form.status} onChange={set('status')}>{STATUS_OPTIONS.map((s) => <option key={s.value}>{s.value}</option>)}</select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Order date"><input type="date" className="input" value={form.orderDate} onChange={set('orderDate')} /></Field>
              <Field label="Delivery date"><input type="date" className="input" value={form.deliveryDate} onChange={set('deliveryDate')} /></Field>
            </div>
          </section>

          {isPR ? (
          <section className="card space-y-4 p-5">
            <div className="flex items-center gap-2"><Gift size={16} className="text-pink-500" /><h2 className="section-title">PR / gift</h2></div>
            <Field label="Influencer's handle" hint="Who the outfit is for, e.g. their Instagram">
              <input className="input" value={form.prHandle} onChange={set('prHandle')} placeholder="@handle" />
            </Field>
            <div className="flex items-center justify-between rounded-xl bg-subtle p-3">
              <span className="text-sm text-muted">Value given</span>
              <span className="font-display text-2xl font-semibold text-ink">{money(subtotal)}</span>
            </div>
            <p className="text-xs text-faint">The outfit's website price, kept to show what PR costs. No payment is collected and it isn't counted as revenue.</p>
            <Field label="Notes"><textarea className="input" rows={2} value={form.paymentNotes} onChange={set('paymentNotes')} placeholder="e.g. Reel and 2 stories agreed" /></Field>
          </section>
          ) : (
          <section className="card space-y-4 p-5">
            <div className="flex items-center gap-2"><CreditCard size={16} className="text-gold-500" /><h2 className="section-title">Payment</h2></div>
            <Field label="Discount" error={errors.discount}>
              <select className="input" value={form.discountType} onChange={(e) => setForm((f) => ({ ...f, discountType: e.target.value, ...(e.target.value ? {} : { discountValue: '', discountNote: '' }) }))}>
                <option value="">No Discount</option>
                {DISCOUNT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            {form.discountType && (
              <div className="space-y-3">
                <div className="flex gap-2">
                  <div className="flex flex-shrink-0 gap-1 rounded-lg border border-line p-0.5">
                    {[['rs', 'PKR'], ['pct', '%']].map(([m, l]) => (
                      <button key={m} type="button" onClick={() => setForm((f) => ({ ...f, discountMode: m, discountValue: '' }))}
                        className={`min-w-[2.75rem] rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${form.discountMode === m ? 'bg-brand-primary text-white' : 'text-muted hover:text-ink'}`}>{l}</button>
                    ))}
                  </div>
                  <input type="number" min="0" max={form.discountMode === 'pct' ? 100 : undefined} className="input" value={form.discountValue}
                    onChange={set('discountValue')} placeholder={form.discountMode === 'pct' ? 'e.g. 10' : 'e.g. 1450'} aria-label="Discount amount" />
                </div>
                <input className="input" value={form.discountNote} onChange={set('discountNote')} placeholder="Reason or any detail about the discount (optional)" aria-label="Discount note" />
              </div>
            )}
            <div className="space-y-1.5 rounded-xl border border-line p-3 text-sm">
              <div className="flex justify-between text-muted"><span>Actual Price</span><span className="tabular-nums">{money(listTotal)}</span></div>
              {discount > 0 && <div className="flex justify-between text-muted"><span>Discount{form.discountMode === 'pct' && Number(form.discountValue) > 0 ? ` (${Number(form.discountValue)}%)` : ''}</span><span className="tabular-nums">−{money(discount)}</span></div>}
              <Field label="Order total" error={errors.amount}>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-faint">PKR</span>
                  <input type="number" min="0" className="input pl-11 text-base font-semibold" value={amount || ''} onChange={(e) => setTotal(e.target.value)} />
                </div>
              </Field>
            </div>
            <Field label="Advance paid">
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-faint">PKR</span>
                <input type="number" min="0" className="input pl-11" value={form.advancePaid} onChange={set('advancePaid')} placeholder="0" />
              </div>
            </Field>
            <div className="flex items-center justify-between rounded-xl bg-subtle p-3">
              <span className="text-sm text-muted">Balance due</span>
              <motion.span key={balance} initial={{ scale: 0.95, opacity: 0.6 }} animate={{ scale: 1, opacity: 1 }}
                className={`font-display text-2xl font-semibold ${balance > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{money(balance)}</motion.span>
            </div>
            <Field label="Payment notes"><textarea className="input" rows={2} value={form.paymentNotes} onChange={set('paymentNotes')} placeholder="e.g. advance via JazzCash" /></Field>
          </section>
          )}
        </aside>
      </div>

      {/* Phone save bar */}
      <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+56px)] z-30 border-t border-line bg-surface/95 p-3 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          {isPR
            ? <div className="flex-1"><p className="text-[11px] text-muted">PR / gift · value given</p><p className="text-sm font-semibold text-ink">{money(subtotal)}</p></div>
            : <div className="flex-1"><p className="text-[11px] text-muted">Total · balance</p><p className="text-sm font-semibold text-ink">{money(amount)} · <span className={balance > 0 ? 'text-rose-600' : 'text-emerald-700'}>{money(balance)}</span></p></div>}
          <button type="submit" className="btn-primary" disabled={saving}><Save size={15} />{saving ? 'Saving…' : isEdit ? 'Save' : 'Create'}</button>
        </div>
      </div>

      <ProductPicker open={picking} onClose={() => setPicking(false)} onPick={addProduct} />
    </form>
  )
}
