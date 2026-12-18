import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Tags, Search, Save, Shirt } from 'lucide-react'
import { getPriceList, savePriceList } from '../../data/storage'
import { PageHeader, Skeleton, ErrorBanner, money } from '../../ui/kit'
import { useAuth } from '../../auth/AuthContext'

// Catalogue › Price list: each outfit's actual price, by collection. Orders start from it, and a discount
// (friends and family, a website sale) is measured against it. The website price is shown beside it: when it
// is lower, a sale is on and the difference is the sale.
export default function PriceList() {
  const { can } = useAuth()
  const canEdit = can('catalog:write')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState(null)
  const [edits, setEdits] = useState({})       // id → typed actual price
  const [q, setQ] = useState('')
  const [collection, setCollection] = useState('all')
  const [saving, setSaving] = useState(false)

  const load = () => getPriceList().then((r) => { setRows(r); setError(null) }).catch((e) => setError(e.message))
  useEffect(() => { load() }, [])

  const collections = useMemo(() => [...new Set((rows || []).map((r) => r.collection))], [rows])
  const shown = useMemo(() => (rows || []).filter((r) => (collection === 'all' || r.collection === collection)
    && (!q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()))), [rows, collection, q])
  const groups = useMemo(() => {
    const m = new Map()
    for (const r of shown) m.set(r.collection, [...(m.get(r.collection) || []), r])
    return [...m.entries()]
  }, [shown])

  const priceOf = (r) => (edits[r.id] !== undefined ? edits[r.id] : r.listPricePkr ?? '')
  const changed = Object.entries(edits).filter(([id, v]) => {
    const r = rows?.find((x) => String(x.id) === id)
    return r && String(v) !== String(r.listPricePkr ?? '')
  })

  const save = async () => {
    setSaving(true)
    try {
      await savePriceList(changed.map(([id, v]) => ({ id: Number(id), listPricePkr: v })))
      toast.success(`${changed.length} price${changed.length === 1 ? '' : 's'} saved`)
      setEdits({})
      await load()
    } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 pb-28 sm:p-6 lg:p-8">
      <PageHeader title="Price list" icon={Tags}
        subtitle="Each outfit's actual price. Orders start from it, and discounts are measured against it."
        actions={canEdit && <button className="btn-primary" onClick={save} disabled={saving || !changed.length}><Save size={15} />{saving ? 'Saving…' : changed.length ? `Save ${changed.length}` : 'Saved'}</button>} />
      <ErrorBanner onRetry={load}>{error}</ErrorBanner>

      <div className="flex flex-wrap items-center gap-3">
        <select className="input w-auto" value={collection} onChange={(e) => setCollection(e.target.value)} aria-label="Collection">
          <option value="all">All collections</option>
          {collections.map((c) => <option key={c}>{c}</option>)}
        </select>
        <div className="relative min-w-[12rem] flex-1">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input pl-9" placeholder="Find an outfit" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {!rows ? <Skeleton className="h-96" /> : groups.length === 0 ? <p className="py-10 text-center text-sm text-muted">No outfits match.</p> : groups.map(([name, list]) => (
        <section key={name} className="card overflow-hidden">
          <h2 className="border-b border-line bg-surface-accent px-4 py-2.5 text-sm font-semibold text-ink">{name} <span className="font-normal text-muted">· {list.length}</span></h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="px-4 py-2 font-medium">Outfit</th>
                  <th className="w-40 px-4 py-2 font-medium">Actual price</th>
                  <th className="w-32 px-4 py-2 text-right font-medium">Website now</th>
                  <th className="w-36 px-4 py-2 font-medium">Website sale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {list.map((r) => {
                  const actual = Number(priceOf(r)) || 0
                  const web = r.websitePricePkr
                  const off = actual > 0 && web != null && web < actual ? Math.round(((actual - web) / actual) * 100) : 0
                  const dirty = edits[r.id] !== undefined && String(edits[r.id]) !== String(r.listPricePkr ?? '')
                  return (
                    <tr key={r.id} className={r.isActive ? '' : 'opacity-60'}>
                      <td className="px-4 py-2">
                        <Link to={`/catalogue/products/${r.id}`} className="flex items-center gap-3 hover:text-accent">
                          <span className="h-10 w-8 flex-shrink-0 overflow-hidden rounded bg-subtle2">
                            {r.imageUrl ? <img src={r.imageUrl} alt="" className="h-full w-full object-cover" loading="lazy" /> : <Shirt size={14} className="m-auto mt-3 text-faint" />}
                          </span>
                          <span className="min-w-0"><span className="block truncate font-medium text-ink">{r.name}</span>{!r.isActive && <span className="text-xs text-faint">Not on the website</span>}</span>
                        </Link>
                      </td>
                      <td className="px-4 py-2">
                        {canEdit ? (
                          <div className="relative">
                            <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[11px] text-faint">PKR</span>
                            <input type="number" min="0" inputMode="numeric" className={`input pl-10 tabular-nums ${dirty ? 'border-brand-primary' : ''}`}
                              value={priceOf(r)} onChange={(e) => setEdits((x) => ({ ...x, [r.id]: e.target.value }))} aria-label={`Actual price of ${r.name}`} />
                          </div>
                        ) : <span className="tabular-nums text-ink">{r.listPricePkr != null ? money(r.listPricePkr) : '–'}</span>}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted">{web != null ? money(web) : '–'}</td>
                      <td className="px-4 py-2">
                        {off > 0
                          ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">On sale, {off}% off</span>
                          : web != null && actual > 0 && web > actual ? <span className="text-xs text-muted">Website price is higher</span> : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {canEdit && changed.length > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+56px)] z-30 border-t border-line bg-surface/95 p-3 backdrop-blur md:bottom-0">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
            <p className="text-sm text-muted">{changed.length} price{changed.length === 1 ? '' : 's'} changed</p>
            <div className="flex gap-2">
              <button className="btn-secondary" onClick={() => setEdits({})} disabled={saving}>Undo</button>
              <button className="btn-primary" onClick={save} disabled={saving}><Save size={15} />{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
