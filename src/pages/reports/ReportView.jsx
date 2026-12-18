// One report: branded header, filters (kept in the address, so a report link can be shared), summary cards with
// the change against the period before, charts and a sortable table with totals. Download as Excel or print / PDF.
import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, FileSpreadsheet, Printer, RefreshCw, TrendingUp, TrendingDown, ArrowUpDown, Info } from 'lucide-react'
import { toast } from 'sonner'
import { getReports, runReport } from '../../data/storage'
import { ErrorBanner, Skeleton } from '../../ui/kit'
import { ReportChart, fmt, fmtDay } from './charts'
import { titleCase } from '../../ui/text'

// ── Dates ──
const pkToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10)
const fyStart = (d) => { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return `${m >= 7 ? y : y - 1}-07-01` }
const PRESETS = [
  { key: 'today', label: 'Today', range: (t) => [t, t] },
  { key: '7', label: '7 days', range: (t) => [shift(t, -6), t] },
  { key: '30', label: '30 days', range: (t) => [shift(t, -29), t] },
  { key: '90', label: '90 days', range: (t) => [shift(t, -89), t] },
  { key: 'month', label: 'This month', range: (t) => [`${t.slice(0, 7)}-01`, t] },
  { key: 'lastmonth', label: 'Last month', range: (t) => { const first = `${t.slice(0, 7)}-01`; const end = shift(first, -1); return [`${end.slice(0, 7)}-01`, end] } },
  { key: 'fy', label: 'Financial year', range: (t) => [fyStart(t), t] },
  { key: 'all', label: 'All time', range: () => [null, null] },
  { key: 'custom', label: 'Custom' },
]
const rangeText = (from, to, all) => (all ? 'All time' : from === to ? fmtDay(from) : `${fmtDay(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmtDay(to)}`)

const STATUS_TONE = {
  New: 'bg-gold-100 text-gold-700', 'In Tailoring': 'bg-amber-50 text-amber-700', Ready: 'bg-plum-50 text-plum-700', 'Out for Delivery': 'bg-sky-50 text-sky-700',
  'Payment Pending': 'bg-orange-50 text-orange-700', Paid: 'bg-emerald-50 text-emerald-700', Delivered: 'bg-emerald-50 text-emerald-700', Cancelled: 'bg-rose-50 text-rose-700',
  Returned: 'bg-stone-100 text-stone-600', Posted: 'bg-emerald-50 text-emerald-700', 'On the way': 'bg-sky-50 text-sky-700', Booked: 'bg-gold-100 text-gold-700',
}

function Card({ c, currency, prevLabel }) {
  const change = c.prev !== undefined && typeof c.value === 'number' ? (c.prev ? Math.round(((c.value - c.prev) / Math.abs(c.prev)) * 1000) / 10 : null) : undefined
  return (
    <div className="card print-avoid p-4">
      <p className="text-xs font-medium text-muted">{c.label}</p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
        <p className="font-display text-lg font-semibold tabular-nums text-ink sm:text-[1.45rem]">{c.format === 'text' ? c.value : fmt(c.value, c.format, currency)}</p>
        {change != null && change !== 0 && (
          <span className={`flex items-center gap-0.5 text-xs font-semibold ${change > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
            {change > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{Math.abs(change)}%
          </span>
        )}
      </div>
      {(c.hint || c.prev !== undefined) && <p className="mt-0.5 text-[11px] text-faint">{c.hint || `${fmt(c.prev, c.format, currency)} ${prevLabel}`}</p>}
    </div>
  )
}

function Cell({ col, row, currency }) {
  const v = row[col.key]
  if (col.link && row[col.link]) return <Link to={row[col.link]} className="font-medium text-accent hover:underline print:text-ink print:no-underline">{v}</Link>
  if (col.format === 'status') return v ? <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[v] || 'bg-subtle2 text-ink-soft'}`}>{v}</span> : '—'
  if (col.image) {
    return (
      <span className="flex items-center gap-2.5">
        {row[col.image] ? <img src={row[col.image]} alt="" className="h-9 w-7 flex-shrink-0 rounded object-cover print:hidden" loading="lazy" /> : null}
        <span>{v ?? '—'}</span>
      </span>
    )
  }
  return fmt(v, col.format, currency)
}
const numeric = (f) => ['money', 'currency', 'number', 'percent', 'days'].includes(f)

export default function ReportView() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const [catalog, setCatalog] = useState(null)
  const [r, setR] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const [sort, setSort] = useState(null)

  useEffect(() => { getReports().then(setCatalog).catch((e) => setError(e.message)) }, [])
  // Printing (the button or Ctrl+P) shows the report page instead of the order PDF template's print area
  useEffect(() => {
    document.body.classList.add('printing-report')
    return () => document.body.classList.remove('printing-report')
  }, [])
  const meta = catalog?.reports.find((x) => x.id === id)
  const opts = catalog?.options || {}
  const has = (k) => meta?.filters.includes(k)
  const preset = params.get('range') || meta?.defaultRange || '30'
  const today = pkToday()
  const [from, to] = preset === 'custom' ? [params.get('from') || shift(today, -29), params.get('to') || today] : (PRESETS.find((p) => p.key === preset) || PRESETS[2]).range(today)
  const set = (k, v) => { const n = new URLSearchParams(params); if (v === '' || v == null) n.delete(k); else n.set(k, v); setParams(n, { replace: true }) }

  const query = useMemo(() => {
    if (!meta) return null
    const q = {}
    if (has('dates')) { if (preset === 'all') q.all = '1'; else { q.from = from; q.to = to } }
    for (const k of ['channel', 'city', 'collection', 'size', 'method', 'reseller', 'supplier', 'customer', 'status', 'days', 'discount', 'orderStatus', 'within']) if (has(k) && params.get(k)) q[k] = params.get(k)
    if (has('stockStatus') && params.get('stockStatus')) q.status = params.get('stockStatus')
    return q
  }, [meta, params.toString(), from, to, preset]) // eslint-disable-line react-hooks/exhaustive-deps

  const load = () => {
    if (!query) return
    setLoading(true)
    runReport(id, query).then((x) => { setR({ ...x, title: titleCase(x.title) }); setError(null) }).catch((e) => setError(e.message)).finally(() => setLoading(false))
  }
  useEffect(load, [id, JSON.stringify(query)]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSort(null) }, [id])

  const rows = useMemo(() => {
    const list = r?.table.rows || []
    if (!sort) return list
    const c = r.table.columns.find((x) => x.key === sort.key)
    return [...list].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key]
      const d = numeric(c?.format) ? (Number(x) || 0) - (Number(y) || 0) : String(x ?? '').localeCompare(String(y ?? ''))
      return sort.dir === 'asc' ? d : -d
    })
  }, [r, sort])

  const span = r?.range ? rangeText(r.range.from, r.range.to, r.range.all) : null
  const prevLabel = r?.range && !r.range.all ? `in ${rangeText(r.range.prevFrom, r.range.prevTo)}` : 'before'
  const filterText = [query?.channel, query?.city, opts.collections?.find((c) => String(c.id) === query?.collection)?.name, query?.size && `Size ${query.size}`,
    opts.methods?.find((m) => m.id === query?.method)?.name, opts.resellers?.find((x) => String(x.id) === query?.reseller)?.name, opts.suppliers?.find((x) => String(x.id) === query?.supplier)?.name].filter(Boolean).join(' · ')

  const toExcel = async () => {
    try {
      const XLSX = await import('xlsx')
      const head = r.table.columns.map((c) => c.label)
      const body = rows.map((row) => r.table.columns.map((c) => {
        const v = row[c.key]
        return numeric(c.format) ? (v == null ? '' : Number(v)) : c.format === 'status' || c.format === 'text' ? v ?? '' : fmt(v, c.format, r.currency)
      }))
      const totals = r.table.totals ? [r.table.columns.map((c) => { const v = r.table.totals[c.key]; return v == null ? '' : numeric(c.format) ? Number(v) : v })] : []
      const aoa = [['Koko Atelier'], [r.title], [[span, filterText].filter(Boolean).join(' · ') || ''], [`Generated ${new Date(r.generatedAt).toLocaleString('en-PK')}`], [],
        ...r.cards.map((c) => [c.label, c.format === 'text' ? c.value : fmt(c.value, c.format, r.currency)]), [], head, ...body, ...totals, [], ...r.notes.map((n) => [n])]
      const ws = XLSX.utils.aoa_to_sheet(aoa)
      ws['!cols'] = head.map((h, i) => ({ wch: Math.min(48, Math.max(h.length, ...body.map((b) => String(b[i] ?? '').length)) + 2) }))
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, ws, r.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ''))
      XLSX.writeFile(wb, `Koko ${r.title}${span ? ` ${span}` : ''}.xlsx`.replace(/[\\/:*?"<>|]/g, '-'))
    } catch (e) { toast.error(`Couldn't create the Excel file: ${e.message}`) }
  }

  const select = (k, label, list, toKey = (x) => x, toLabel = (x) => x, all = 'All') => (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      <span className="sr-only">{label}</span>
      <select className="input w-auto max-w-[11rem] py-1.5 text-xs" value={params.get(k) || ''} onChange={(e) => set(k, e.target.value)}>
        <option value="">{all === 'All' ? `${label}: all` : all}</option>
        {(list || []).map((x) => <option key={toKey(x)} value={toKey(x)}>{toLabel(x)}</option>)}
      </select>
    </label>
  )
  const customerName = opts.customers?.find((c) => c.id === params.get('customer'))

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8 print:max-w-none print:p-0">
      {/* Branded header: on screen and on paper */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-soft print:rounded-none print:border-0 print:shadow-none">
        <div className="h-1.5 bg-gradient-to-r from-plum-500 via-plum-400 to-gold-400" />
        <div className="flex flex-wrap items-start justify-between gap-4 p-5">
          <div className="flex min-w-0 items-start gap-4">
            <img src="/brand/emblem.png" alt="" className="h-14 w-auto flex-shrink-0 dark:hidden print:block" />
            <img src="/brand/emblem-white.png" alt="" className="hidden h-14 w-auto flex-shrink-0 dark:block print:hidden" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <img src="/brand/wordmark.png" alt="Koko Atelier" className="h-5 w-auto dark:invert print:invert-0" />
                <span className="font-label text-[10px] font-semibold uppercase tracking-[0.22em] text-muted">· Reports · {meta?.group || r?.group || ''}</span>
              </div>
              <h1 className="mt-1 font-display text-2xl font-semibold text-ink sm:text-[1.75rem]">{r?.title || titleCase(meta?.title) || 'Report'}</h1>
              <p className="text-sm text-muted">{r?.subtitle || meta?.blurb}</p>
              {r && <p className="mt-1 text-xs text-faint">{[span, filterText].filter(Boolean).join(' · ')}{span ? ' · ' : ''}Generated {new Date(r.generatedAt).toLocaleString('en-PK', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <Link to="/reports" className="btn-secondary"><ArrowLeft size={14} />All reports</Link>
            <button className="btn-secondary" onClick={load} disabled={loading} aria-label="Refresh"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button>
            <button className="btn-secondary" onClick={toExcel} disabled={!r}><FileSpreadsheet size={14} />Excel</button>
            <button className="btn-primary" onClick={() => window.print()} disabled={!r}><Printer size={14} />Print / PDF</button>
          </div>
        </div>

        {/* Filters */}
        {meta && meta.filters.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line bg-subtle/40 px-5 py-3 print:hidden">
            {has('dates') && (
              <div className="no-scrollbar flex min-w-0 max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
                {PRESETS.map((p) => (
                  <button key={p.key} onClick={() => set('range', p.key)}
                    className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition ${preset === p.key ? 'bg-plum-700 text-white' : 'text-muted hover:bg-subtle hover:text-ink'}`}>{p.label}</button>
                ))}
              </div>
            )}
            {has('dates') && preset === 'custom' && (
              <span className="flex items-center gap-1.5 text-xs">
                <input type="date" className="input w-auto py-1.5 text-xs" value={from} max={to} onChange={(e) => set('from', e.target.value)} />
                <span className="text-muted">to</span>
                <input type="date" className="input w-auto py-1.5 text-xs" value={to} min={from} max={today} onChange={(e) => set('to', e.target.value)} />
              </span>
            )}
            {has('customer') && (
              <label className="flex min-w-[14rem] flex-1 items-center gap-1.5 text-xs text-muted sm:max-w-sm">
                <span>Customer</span>
                <input className="input py-1.5 text-xs" list="report-customers" placeholder="Type a name or phone" defaultValue={customerName ? `${customerName.name}${customerName.phone ? ` · ${customerName.phone}` : ''}` : ''}
                  onChange={(e) => { const c = opts.customers?.find((x) => `${x.name}${x.phone ? ` · ${x.phone}` : ''}` === e.target.value); if (c) set('customer', c.id) }} />
                <datalist id="report-customers">{(opts.customers || []).map((c) => <option key={c.id} value={`${c.name}${c.phone ? ` · ${c.phone}` : ''}`} />)}</datalist>
              </label>
            )}
            {has('channel') && select('channel', 'Channel', opts.channels)}
            {has('city') && select('city', 'City', opts.cities)}
            {has('collection') && select('collection', 'Collection', opts.collections, (x) => String(x.id), (x) => x.name)}
            {has('size') && select('size', 'Size', opts.sizes)}
            {has('method') && select('method', 'Paid by', opts.methods, (x) => x.id, (x) => x.name)}
            {has('discount') && select('discount', 'Discount', opts.discounts, (x) => x.id, (x) => x.name)}
            {has('orderStatus') && select('orderStatus', 'Status', opts.orderStatuses)}
            {has('within') && select('within', 'Due within', ['7', '14', '30'], (x) => x, (x) => `${x} days`, '14 days')}
            {has('reseller') && select('reseller', 'Reseller', opts.resellers, (x) => String(x.id), (x) => x.name)}
            {has('supplier') && select('supplier', 'Supplier', opts.suppliers, (x) => String(x.id), (x) => x.name)}
            {has('status') && select('status', 'Stage', opts.statuses)}
            {has('stockStatus') && select('stockStatus', 'Status', opts.stockStatuses, (x) => x, (x) => x, 'At Studio')}
            {has('days') && select('days', 'Quiet for', ['60', '90', '180', '365'], (x) => x, (x) => `${x}+ days`, '90+ days')}
          </div>
        )}
      </div>

      <ErrorBanner onRetry={load}>{error}</ErrorBanner>
      {!r ? (
        <div className="space-y-4"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /><Skeleton className="h-64" /></div>
      ) : r.needs ? (
        <div className="card p-10 text-center text-sm text-muted">{r.notes[0]}</div>
      ) : (
        <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          {r.cards.length > 0 && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 print:grid-cols-4">{r.cards.map((c) => <Card key={c.label} c={c} currency={r.currency} prevLabel={prevLabel} />)}</div>}

          {r.charts.length > 0 && (
            <div className={`grid gap-4 ${r.charts.length > 1 ? 'lg:grid-cols-2 print:grid-cols-2' : ''}`}>
              {r.charts.map((c) => (
                <section key={c.title} className="card print-avoid p-4 sm:p-5">
                  <h2 className="mb-3 font-display text-[15px] font-semibold text-ink">{titleCase(c.title)}</h2>
                  <ReportChart chart={c} currency={r.currency} />
                </section>
              ))}
            </div>
          )}

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
              <h2 className="font-display text-[15px] font-semibold text-ink">Details</h2>
              <span className="text-xs text-muted">{rows.length} row{rows.length === 1 ? '' : 's'}</span>
            </div>
            {rows.length === 0 ? <p className="p-8 text-center text-sm text-muted">Nothing for these dates and filters.</p> : (
              <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-surface-accent/60">
                      {r.table.columns.map((c) => (
                        <th key={c.key} className={`whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted first:pl-4 last:pr-4 sm:first:pl-5 ${numeric(c.format) ? 'text-right' : 'text-left'}`}>
                          <button className="inline-flex items-center gap-1 uppercase hover:text-ink print:pointer-events-none" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === 'desc' ? 'asc' : 'desc' }))}>
                            {c.label}<ArrowUpDown size={10} className={`print:hidden ${sort?.key === c.key ? 'text-accent' : 'opacity-30'}`} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((row, i) => (
                      <tr key={i} className="print-avoid hover:bg-subtle/40">
                        {r.table.columns.map((c) => <td key={c.key} className={`px-3 py-2 first:pl-4 last:pr-4 sm:first:pl-5 ${numeric(c.format) ? 'whitespace-nowrap text-right tabular-nums' : ''} ${c === r.table.columns[0] ? 'font-medium text-ink' : 'text-ink-soft'}`}><Cell col={c} row={row} currency={r.currency} /></td>)}
                      </tr>
                    ))}
                  </tbody>
                  {r.table.totals && (
                    <tfoot>
                      <tr className="border-t-2 border-plum-200 bg-plum-50/60 font-semibold text-ink dark:bg-plum-900/20">
                        {r.table.columns.map((c) => <td key={c.key} className={`px-3 py-2.5 first:pl-4 last:pr-4 sm:first:pl-5 ${numeric(c.format) ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{r.table.totals[c.key] == null ? '' : typeof r.table.totals[c.key] === 'string' && !numeric(c.format) ? r.table.totals[c.key] : fmt(r.table.totals[c.key], c.format, r.currency)}</td>)}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
          </section>

          {r.notes.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-subtle/60 px-4 py-3 text-xs text-muted">
              <Info size={14} className="mt-0.5 flex-shrink-0" /><div className="space-y-1">{r.notes.map((n) => <p key={n}>{n}</p>)}</div>
            </div>
          )}
          <p className="hidden text-center text-[10px] text-faint print:block">Koko Atelier · {r.title} · printed {new Date().toLocaleString('en-PK')}</p>
        </div>
      )}
    </div>
  )
}
