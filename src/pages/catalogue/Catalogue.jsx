import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { toast } from 'sonner'
import { Shirt, Search, Upload, ArrowLeft, FileSpreadsheet, RefreshCw, Check, Flame, Sparkles, Store } from 'lucide-react'
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, Tooltip } from 'recharts'
import { getCollections, getProducts, getCatalogueInsights, importCatalogue, previewStoreSync, runStoreSync } from '../../data/storage'
import { PageHeader, Skeleton, EmptyState, Modal, money } from '../../ui/kit'
import { listParent, listItem } from '../../ui/motion'
import { useAuth } from '../../auth/AuthContext'

const range = (a, b) => (a == null ? '' : a === b ? money(a) : `${money(a)} – ${Number(b).toLocaleString()}`)

// Sold week by week, as a small line
function WeekLine({ weeks, id }) {
  if (!weeks?.some((w) => w > 0)) return <span className="h-6 w-16" />
  return (
    <div className="h-6 w-16">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={weeks.map((v) => ({ v }))} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
          <defs><linearGradient id={`wk${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7B2D45" stopOpacity={0.3} /><stop offset="100%" stopColor="#7B2D45" stopOpacity={0} /></linearGradient></defs>
          <Area type="monotone" dataKey="v" stroke="#7B2D45" strokeWidth={1.5} fill={`url(#wk${id})`} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

const Badge = ({ children, tone }) => <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shadow-sm backdrop-blur ${tone}`}>{children}</span>

// One outfit: photo, price, what sold in the last 30 days and what's in the studio
export function ProductCard({ p, stats, best }) {
  return (
    <motion.div variants={listItem}>
      <Link to={`/catalogue/products/${p.id}`} className="group block overflow-hidden rounded-2xl border border-line bg-surface shadow-soft transition duration-300 hover:-translate-y-1 hover:shadow-lift">
        <div className="relative aspect-[3/4] overflow-hidden bg-subtle2">
          {p.imageUrl ? <img src={p.imageUrl} alt={p.name} loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-105" />
            : <div className="flex h-full items-center justify-center text-faint"><Shirt size={32} /></div>}
          <div className="absolute left-2 top-2 flex flex-wrap gap-1">
            {best && <Badge tone="bg-plum-950/80 text-gold-200"><Flame size={10} />Best seller</Badge>}
            {stats?.isNew && <Badge tone="bg-white/85 text-plum-700"><Sparkles size={10} />New</Badge>}
            {!p.isActive && <Badge tone="bg-plum-950/80 text-white">Hidden on Shopify</Badge>}
          </div>
        </div>
        <div className="p-3">
          {p.collection && <p className="truncate text-[10px] font-semibold uppercase tracking-[0.16em] text-faint">{p.collection}</p>}
          <div className="flex items-baseline justify-between gap-2">
            <p className="truncate font-display text-[15px] font-semibold text-ink">{p.name}</p>
            <p className="whitespace-nowrap text-xs font-semibold text-accent">{money(p.listPricePkr ?? p.pricePkr)}</p>
          </div>
          {stats && (
            <div className="mt-2 flex items-end justify-between gap-2 border-t border-line pt-2">
              <div className="text-[11px] leading-tight">
                <p className="text-faint">Sold, 30 days</p>
                <p className="font-display text-base font-semibold tabular-nums text-ink">{stats.sold30}</p>
              </div>
              <WeekLine weeks={stats.weeks} id={p.id} />
              <div className="text-right text-[11px] leading-tight">
                <p className="text-faint">In studio</p>
                <p className="font-semibold tabular-nums text-ink">{stats.inStudio}{stats.samples ? <span className="font-normal text-faint"> +{stats.samples} sample</span> : ''}</p>
              </div>
            </div>
          )}
        </div>
      </Link>
    </motion.div>
  )
}

const SERIES = ['#7B2D45', '#C9A96E', '#A9506B', '#DDC79C', '#7A7480']
const monthShort = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })

// Above the collections: units by collection (dark tile) and what's selling now
function Insights({ d, products }) {
  const selling = products.map((p) => ({ p, s: d.products[p.id] })).filter((x) => x.s?.sold30 > 0).sort((a, b) => b.s.sold30 - a.s.sold30).slice(0, 5)
  const units = d.byMonth.reduce((t, m) => t + d.collections.reduce((u, c) => u + (m[c] || 0), 0), 0)
  return (
    <motion.div variants={listParent} initial="hidden" animate="show" className="grid gap-4 lg:grid-cols-3">
      <motion.section variants={listItem} className="tile-ink p-4 sm:p-5 lg:col-span-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="font-display text-[17px] font-semibold">Units Sold by Collection</h2><p className="muted-ink text-xs">Last 6 months, by order date</p></div>
          <p className="font-display text-xl font-semibold tabular-nums">{units} <span className="muted-ink text-xs font-medium">pieces</span></p>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
          {d.collections.map((c, i) => <span key={c} className="muted-ink flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: SERIES[i] }} />{c}</span>)}
        </div>
        <div className="mt-3 h-52">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.byMonth} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
              <XAxis dataKey="month" tickFormatter={monthShort} tick={{ fontSize: 11, fill: 'rgba(244,239,242,0.5)' }} axisLine={false} tickLine={false} />
              <Tooltip cursor={{ fill: 'rgba(255,255,255,0.05)' }} labelFormatter={(m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} />
              {d.collections.map((c, i) => <Bar key={c} dataKey={c} stackId="u" fill={SERIES[i]} barSize={28} radius={i === d.collections.length - 1 ? [5, 5, 0, 0] : 0} animationDuration={900} />)}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </motion.section>
      <motion.section variants={listItem} className="panel p-4 sm:p-5">
        <h2 className="font-display text-[17px] font-semibold text-ink">Selling Now</h2>
        <p className="text-xs text-muted">Most pieces sold in the last 30 days</p>
        {selling.length === 0 ? <p className="py-10 text-center text-sm text-muted">Nothing sold in the last 30 days.</p> : (
          <ul className="mt-3 space-y-2">
            {selling.map(({ p, s }, i) => (
              <li key={p.id}>
                <Link to={`/catalogue/products/${p.id}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 transition hover:bg-subtle/70">
                  <span className="w-4 text-center font-display text-sm text-faint">{i + 1}</span>
                  <div className="h-11 w-9 flex-shrink-0 overflow-hidden rounded-lg bg-subtle2">{p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : <Shirt size={14} className="m-auto mt-3 text-faint" />}</div>
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink">{p.name}</p><p className="truncate text-[11px] text-faint">{p.collection}</p></div>
                  <WeekLine weeks={s.weeks} id={`top${p.id}`} />
                  <p className="w-8 text-right font-display text-base font-semibold tabular-nums text-ink">{s.sold30}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(() => { const inStudio = Object.values(d.products).reduce((t, s) => t + s.inStudio, 0), samples = Object.values(d.products).reduce((t, s) => t + s.samples, 0)
          return <p className="mt-3 flex items-center gap-1.5 border-t border-line pt-3 text-xs text-muted"><Store size={13} className="text-gold-500" />In the studio: <span className="font-semibold text-ink">{inStudio} for sale</span> · {samples} samples</p> })()}
      </motion.section>
    </motion.div>
  )
}

// Shopify "Products → Export → CSV" → one entry per handle
async function parseShopifyCsv(file) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.text(), { type: 'string' })
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })
  if (!rows.length || !('Handle' in rows[0])) throw new Error("This doesn't look like a Shopify products export (no Handle column)")
  const byHandle = new Map()
  for (const r of rows) {
    if (!r.Handle) continue
    const p = byHandle.get(r.Handle) || { handle: r.Handle }
    if (r.Title) Object.assign(p, { title: r.Title, tags: r.Tags, status: r.Status || 'active' })
    if (p.pricePkr == null && r['Variant Price'] !== '') Object.assign(p, { pricePkr: Number(r['Variant Price']) || null, compareAtPkr: Number(r['Variant Compare At Price']) || null })
    if (!p.imageUrl && r['Image Src'] && (r['Image Position'] === 1 || r['Image Position'] === '1' || !p.imageUrl)) p.imageUrl = r['Image Src']
    if (r['Image Src']) (p.photos ||= []).push([Number(r['Image Position']) || 99, r['Image Src']])
    if (r['Body (HTML)']) p.description = r['Body (HTML)']
    byHandle.set(r.Handle, p)
  }
  return [...byHandle.values()].filter((p) => p.title).map(({ photos = [], ...p }) => ({
    ...p, images: [...new Set(photos.sort((a, b) => a[0] - b[0]).map((x) => x[1]))].slice(0, 4),
  }))
}

function ImportModal({ open, onClose, onDone }) {
  const [parsed, setParsed] = useState(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  useEffect(() => { if (open) { setParsed(null); setResult(null) } }, [open])
  const choose = async (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    try { setParsed(await parseShopifyCsv(f)) } catch (err) { toast.error(err.message) }
  }
  const run = async () => {
    setBusy(true)
    try {
      const r = await importCatalogue(parsed)
      setResult(r)
      toast.success(`Catalogue updated · ${r.updated} updated, ${r.added.length} added`)
      onDone()
    } catch (err) { toast.error(err.message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Refresh from Shopify" subtitle="Shopify Admin → Products → Export → All products (CSV)" size="md"
      footer={result ? <button className="btn-primary" onClick={onClose}>Done</button>
        : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={run} disabled={!parsed || busy}><Upload size={15} />{busy ? 'Importing…' : 'Import'}</button></>}>
      <div className="space-y-4 p-5">
        {!result && (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-4 py-8 text-sm text-muted transition hover:border-plum-300 hover:text-accent">
            <FileSpreadsheet size={26} />
            {parsed ? <span className="font-semibold text-ink">{parsed.length} products ready to import</span> : 'Choose the products_export.csv file'}
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={choose} />
          </label>
        )}
        {parsed && !result && <p className="text-xs text-muted">Existing products (same Shopify handle) get their name, price, photo and visibility refreshed. New products are added; a matching tag puts them in a collection, otherwise you can set it on the product page.</p>}
        {result && (
          <div className="space-y-2 text-sm">
            <p className="text-ink">{result.updated} products updated · {result.added.length} added</p>
            {result.added.length > 0 && <p className="text-muted">New: {result.added.join(', ')}</p>}
            {result.skipped.length > 0 && <p className="text-rose-600">Skipped: {result.skipped.join('; ')}</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

// Pulls collections, pieces, prices and photos straight from kokoatelier.com
function StoreSyncModal({ open, onClose, onDone }) {
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState(new Set())
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!open) return
    setPreview(null); setResult(null); setError('')
    previewStoreSync().then((p) => {
      setPreview(p)
      setPicked(new Set(p.collections.filter((c) => c.suggested && (!c.inApp || c.toAdd?.length)).map((c) => c.handle)))
    }).catch((err) => setError(err.message))
  }, [open])
  const toggle = (h) => setPicked((s) => { const n = new Set(s); n.has(h) ? n.delete(h) : n.add(h); return n })
  const run = async () => {
    setBusy(true)
    try {
      const r = await runStoreSync([...picked])
      setResult(r)
      toast.success('Catalogue synced with the website')
      onDone()
    } catch (err) { toast.error(err.message) } finally { setBusy(false) }
  }
  const fresh = preview?.collections.filter((c) => !c.inApp) || []
  const growing = preview?.collections.filter((c) => c.inApp && c.toAdd?.length) || []
  const Row = ({ c }) => (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5 hover:bg-subtle">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#7B2D45]" checked={picked.has(c.handle)} onChange={() => toggle(c.handle)} />
      <span className="min-w-0 flex-1">
        <span className="font-semibold text-ink">{c.title}</span> <span className="text-xs text-muted">· {c.products} pieces</span>
        {c.toAdd?.length > 0 && <span className="block truncate text-xs text-muted">Adds {c.toAdd.join(', ')}</span>}
        {!c.toAdd && <span className="block text-xs text-faint">Website grouping (sale, category). Pieces stay in their own collections.</span>}
      </span>
    </label>
  )
  return (
    <Modal open={open} onClose={onClose} title="Sync from website" subtitle="Collections, pieces, prices and photos from kokoatelier.com" size="md"
      footer={result || error ? <button className="btn-primary" onClick={onClose}>Done</button>
        : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={run} disabled={!preview || busy}><RefreshCw size={15} className={busy ? 'animate-spin' : ''} />{busy ? 'Syncing…' : 'Sync'}</button></>}>
      <div className="space-y-4 p-5 text-sm">
        {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>}
        {!preview && !error && <div className="space-y-2"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /><p className="text-xs text-muted">Reading the website…</p></div>}
        {preview && !result && (<>
          {growing.length > 0 && <div><p className="eyebrow mb-1">New pieces in existing collections</p>{growing.map((c) => <Row key={c.handle} c={c} />)}</div>}
          <div>
            <p className="eyebrow mb-1">Collections not in the app yet</p>
            {fresh.length ? fresh.map((c) => <Row key={c.handle} c={c} />) : <p className="px-3 text-muted">None, the app has every collection.</p>}
          </div>
          <p className="text-xs text-muted">{preview.updates.length ? `Prices or photos changed for ${preview.updates.length} pieces (${preview.updates.slice(0, 6).join(', ')}${preview.updates.length > 6 ? '…' : ''}); these refresh too.` : 'All prices and photos already match the website.'} Pieces already in a collection are never moved. Hidden (unpublished) pieces aren't visible on the website, so use Import CSV for those.</p>
        </>)}
        {result && (
          <div className="space-y-2">
            {result.collectionsCreated.length > 0 && <p className="flex items-center gap-2 text-ink"><Check size={15} className="text-emerald-600" />New collections: {result.collectionsCreated.join(', ')}</p>}
            <p className="text-ink">{result.added.length} pieces added · {result.placed.length} placed in a collection · {result.updated} refreshed</p>
            {result.added.length + result.placed.length > 0 && <p className="text-muted">{[...result.added, ...result.placed].join(', ')}</p>}
            {result.skipped.length > 0 && <p className="text-rose-600">Skipped: {result.skipped.join('; ')}</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

export default function Catalogue() {
  const { collectionId } = useParams()
  const navigate = useNavigate()
  const { can } = useAuth()
  const [collections, setCollections] = useState(null)
  const [products, setProducts] = useState(null)
  const [query, setQuery] = useState('')
  const [importing, setImporting] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [insights, setInsights] = useState(null)

  const load = () => {
    getCollections().then(setCollections).catch(() => setCollections([]))
    getProducts().then(setProducts).catch(() => setProducts([]))
    getCatalogueInsights().then(setInsights).catch(() => {})
  }
  useEffect(load, [])

  const current = collectionId ? collections?.find((c) => String(c.id) === collectionId) : null
  const shown = useMemo(() => {
    if (!products) return null
    const q = query.trim().toLowerCase()
    return products.filter((p) =>
      (!collectionId || (collectionId === 'none' ? !p.collection : p.collection === current?.name)) &&
      (!q || p.name.toLowerCase().includes(q) || (p.collection || '').toLowerCase().includes(q)))
  }, [products, query, collectionId, current])

  const showGrid = collectionId || query.trim()
  // The three best sellers of the last 30 days get a badge
  const best = useMemo(() => new Set(insights ? Object.entries(insights.products).filter(([, s]) => s.sold30 > 0).sort((a, b) => b[1].sold30 - a[1].sold30).slice(0, 3).map(([id]) => id) : []), [insights])

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        eyebrow={collectionId ? 'Collection' : 'Retail'}
        title={collectionId ? current?.name || '…' : 'Catalogue'}
        subtitle={collectionId ? (current ? `${current.products} pieces · ${range(current.minPrice, current.maxPrice)}` : '') : `${products?.length ?? '…'} products in ${collections ? collections.length : '…'} collections · from Shopify`}
        icon={Shirt}
        actions={<>
          {collectionId && <button className="btn-secondary" onClick={() => navigate('/catalogue')}><ArrowLeft size={14} />All collections</button>}
          {can('catalog:write') && !collectionId && <>
            <button className="btn-secondary" onClick={() => setImporting(true)}><Upload size={14} />Import CSV</button>
            <button className="btn-primary" onClick={() => setSyncing(true)}><RefreshCw size={14} />Sync from website</button>
          </>}
        </>}
      />

      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
        <input className="input h-11 pl-9" placeholder={collectionId ? `Search in ${current?.name || 'collection'}` : 'Search all products'} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {!showGrid && insights && products && <Insights d={insights} products={products} />}

      {!showGrid ? (
        !collections ? <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="aspect-[4/5]" />)}</div> : (
          <motion.div variants={listParent} initial="hidden" animate="show" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {collections.map((c) => (
              <motion.div key={c.id} variants={listItem}>
                <Link to={`/catalogue/collections/${c.id}`} className="group relative block aspect-[4/5] overflow-hidden rounded-2xl bg-plum-950 shadow-soft">
                  {c.cover && <img src={c.cover} alt="" loading="lazy" className="h-full w-full object-cover opacity-90 transition duration-700 group-hover:scale-105 group-hover:opacity-100" />}
                  <div className="absolute inset-0 bg-gradient-to-t from-plum-950/90 via-plum-950/20 to-transparent" />
                  <div className="absolute inset-x-0 bottom-0 p-4">
                    <div className="mb-2 h-px w-10 bg-gold-400" />
                    <p className="font-display text-2xl font-semibold leading-tight text-white">{c.name}</p>
                    <p className="text-xs text-white/70">{c.products} pieces · {range(c.minPrice, c.maxPrice)}</p>
                  </div>
                </Link>
              </motion.div>
            ))}
          </motion.div>
        )
      ) : !shown ? <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="aspect-[3/4]" />)}</div>
        : shown.length === 0 ? <EmptyState icon={Shirt} title="No products found" hint="Try another name." />
        : (
          <motion.div key={`${collectionId}-${query}`} variants={listParent} initial="hidden" animate="show" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((p) => <ProductCard key={p.id} p={p} stats={insights?.products[p.id]} best={best.has(String(p.id))} />)}
          </motion.div>
        )}

      <ImportModal open={importing} onClose={() => setImporting(false)} onDone={load} />
      <StoreSyncModal open={syncing} onClose={() => setSyncing(false)} onDone={load} />
    </div>
  )
}
