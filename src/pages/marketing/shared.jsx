// Shared by the Marketing pages: the period / account / platform filters (kept in the address, so a link opens the
// same view), amounts in the ad account's currency (or PKR at the rate in settings), and the Refresh button.
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { RefreshCw, Loader2, ExternalLink } from 'lucide-react'
import { syncMarketing } from '../../data/storage'

const pk = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const monthStart = (d, back = 0) => { const x = new Date(`${d.slice(0, 7)}-01T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() - back); return x.toISOString().slice(0, 10) }

export const PRESETS = [['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['90d', 'Last 90 days'], ['custom', 'Custom']]
export function presetRange(preset, from, to) {
  const t = pk()
  if (preset === '7d') return { from: addDays(t, -6), to: t }
  if (preset === 'month') return { from: monthStart(t), to: t }
  if (preset === 'lastmonth') return { from: monthStart(t, 1), to: addDays(monthStart(t), -1) }
  if (preset === '90d') return { from: addDays(t, -89), to: t }
  if (preset === 'custom') return { from: from || addDays(t, -29), to: to || t }
  return { from: addDays(t, -29), to: t }
}

// The filters, read from and written to the address
export function useMarketingFilters() {
  const [params, setParams] = useSearchParams()
  const preset = params.get('period') || '30d'
  const { from, to } = presetRange(preset, params.get('from'), params.get('to'))
  const filters = { preset, from, to, account: params.get('account') || '', platform: params.get('platform') || '', status: params.get('status') || '' }
  const set = (patch) => {
    const next = { ...filters, ...patch }
    const p = new URLSearchParams()
    if (next.preset !== '30d') p.set('period', next.preset)
    if (next.preset === 'custom') { p.set('from', next.from); p.set('to', next.to) }
    for (const k of ['account', 'platform', 'status']) if (next[k]) p.set(k, next[k])
    setParams(p, { replace: true })
  }
  const query = { from, to, account: filters.account, platform: filters.platform }
  return { filters, set, query, search: params.toString() ? `?${params}` : '' }
}

export function Filters({ filters, set, accounts = [], platforms = [] }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input w-auto" value={filters.preset} onChange={(e) => set({ preset: e.target.value })} aria-label="Period">
        {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {filters.preset === 'custom' && <>
        <input type="date" className="input w-auto" value={filters.from} max={filters.to} onChange={(e) => set({ from: e.target.value })} aria-label="From" />
        <span className="text-sm text-muted">to</span>
        <input type="date" className="input w-auto" value={filters.to} min={filters.from} onChange={(e) => set({ to: e.target.value })} aria-label="To" />
      </>}
      {platforms.length > 1 && (
        <select className="input w-auto" value={filters.platform} onChange={(e) => set({ platform: e.target.value })} aria-label="Platform">
          <option value="">{platforms.map(platformName).join(' + ')}</option>
          {platforms.map((p) => <option key={p} value={p}>{platformName(p)} only</option>)}
        </select>
      )}
      {accounts.length > 1 && (
        <select className="input w-auto" value={filters.account || accounts[0].accountId} onChange={(e) => set({ account: e.target.value })} aria-label="Ad account">
          {accounts.map((a) => <option key={a.accountId} value={a.accountId}>{a.name}</option>)}
        </select>
      )}
    </div>
  )
}

const NAMES = { facebook: 'Facebook', instagram: 'Instagram', audience_network: 'Audience Network', messenger: 'Messenger' }
export const platformName = (p) => NAMES[p] || p
export const PLATFORM_COLORS = { facebook: '#3B5B9A', instagram: '#B4456B', audience_network: '#C9A96E', messenger: '#6E8FB0' }
export const SERIES_COLORS = ['#7B2D45', '#C9A96E', '#3B5B9A', '#B4456B', '#5E8C6A', '#A9A3AE']

// Amounts: the ad account's currency, or PKR at the settings' rate
export function moneyFor(display) {
  const pkr = display?.showPkr
  const cur = pkr ? 'PKR' : display?.currency || ''
  return (v, { digits } = {}) => {
    if (v == null || Number.isNaN(v)) return '—'
    const n = pkr ? v * display.pkrRate : v
    const d = digits ?? (cur === 'PKR' || Math.abs(n) >= 1000 ? 0 : 2)
    return `${cur} ${n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`
  }
}
export const num = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-US'))
export const compact = (v) => (v == null ? '—' : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${Math.round(v / 1e3)}k` : Math.round(v).toLocaleString('en-US'))
export const pct = (v, d = 2) => (v == null ? '—' : `${v.toFixed(d)}%`)
export const ratio = (v) => (v == null ? '—' : v.toFixed(2))
export const change = (now, before) => (before ? ((now - before) / before) * 100 : null)

const STATUS = {
  ACTIVE: ['Active', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300'],
  PAUSED: ['Paused', 'bg-subtle2 text-muted'],
  CAMPAIGN_PAUSED: ['Campaign paused', 'bg-subtle2 text-muted'],
  ADSET_PAUSED: ['Ad set paused', 'bg-subtle2 text-muted'],
  ARCHIVED: ['Archived', 'bg-subtle2 text-faint'],
  DELETED: ['Deleted', 'bg-subtle2 text-faint'],
  IN_PROCESS: ['Processing', 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300'],
  PENDING_REVIEW: ['In review', 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300'],
  PREAPPROVED: ['Pre-approved', 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300'],
  WITH_ISSUES: ['With issues', 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200'],
  DISAPPROVED: ['Rejected', 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300'],
  PENDING_BILLING_INFO: ['Billing needed', 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300'],
}
export function StatusBadge({ status }) {
  if (!status) return <span className="rounded bg-subtle2 px-1.5 py-0.5 text-[10px] font-semibold text-faint">Not listed</span>
  const [label, cls] = STATUS[status] || [status.toLowerCase().replace(/_/g, ' '), 'bg-subtle2 text-muted']
  return <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold ${cls}`}>{label}</span>
}
export const objectiveName = (o) => (o ? o.replace(/^OUTCOME_/, '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '')

export const when = (d) => (d ? new Date(d).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' }) : 'never')

// Refresh from Meta: the first call reads the latest, then calls again while older months are still loading.
// auto: refresh once on opening when the figures are older than the settings allow
let running = null
export function RefreshButton({ freshness, onDone, auto = false }) {
  const [busy, setBusy] = useState(!!running)
  const [note, setNote] = useState('')
  const tried = useRef(false)
  const run = async () => {
    if (running) return running
    setBusy(true); setNote('')
    running = (async () => {
      try {
        let r = await syncMarketing(false)
        onDone?.()
        while (r.more) {
          const a = r.accounts.find((x) => !x.done)
          setNote(a ? `Loading history: back to ${new Date(`${a.loadedFrom}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : 'Loading history…')
          r = await syncMarketing(true)
          onDone?.()
        }
        setNote('')
      } catch (err) { toast.error(err.message); setNote('') } finally { running = null; setBusy(false) }
    })()
    return running
  }
  useEffect(() => {
    if (auto && freshness && !tried.current && (freshness.stale || (freshness.loadedFrom && freshness.loadedFrom > freshness.historyTarget))) { tried.current = true; run() }
  }, [auto, freshness]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex items-center gap-2">
      {note && <span className="hidden text-xs text-muted sm:inline">{note}</span>}
      <button className="btn-secondary" onClick={run} disabled={busy} title={freshness?.lastSyncAt ? `Last read from Meta ${when(freshness.lastSyncAt)}` : 'Read from Meta'}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}{busy ? 'Refreshing…' : 'Refresh'}
      </button>
    </div>
  )
}

export function FreshnessLine({ freshness, display }) {
  if (!freshness) return null
  return (
    <p className="text-xs text-faint">
      Read from Meta {when(freshness.lastSyncAt)}
      {freshness.loadedFrom && ` · figures from ${new Date(`${freshness.loadedFrom}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`}
      {display && ` · results: ${display.resultLabel.toLowerCase()} · attribution: ${display.attribution.toLowerCase()}`}
      {display?.showPkr && ` · amounts in PKR at ${display.pkrRate} per ${display.currency}`}
      {freshness.lastError && <span className="text-rose-600"> · last refresh failed: {freshness.lastError}</span>}
    </p>
  )
}

// Sales in the shop's own currency (Shopify: PKR)
export const shopMoney = (v, cur = 'PKR') => (v == null ? '—' : `${cur} ${Math.round(v).toLocaleString('en-US')}`)

// Website orders matched to an ad (Shopify keeps the ad's IDs on the buyer's visits). Each row: the order (opens the CRM
// order, or Shopify when it isn't in the CRM), what was bought, the ad clicked before ordering and the first visit's ad
const statusText = (s) => (s === 'PAID' ? 'Paid' : s === 'PENDING' ? 'Payment pending' : s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '')
export function AdOrders({ ao, search = '', showCampaign = true }) {
  if (!ao?.list?.length) return null
  return (
    <section className="card p-4 sm:p-5">
      <h2 className="font-display text-[17px] font-semibold text-ink">Website Orders from Ads <span className="text-sm font-normal text-muted">({ao.count})</span></h2>
      <p className="mb-2 text-xs text-muted">From Shopify: the ad the buyer clicked before ordering, and what they bought (often another piece than the one in the ad){ao.firstVisit ? `; ${ao.firstVisit} first came from an ad and came back another way` : ''}. Cancelled orders are left out.</p>
      <ul className="divide-y divide-line">
        {ao.list.map((o) => (
          <li key={o.name} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-sm">
            <div className="w-28 flex-shrink-0">
              {o.crmOrderId
                ? <Link to={`/orders/${o.crmOrderId}`} className="font-semibold text-accent hover:underline">{o.crmOrderNumber}</Link>
                : o.shopifyUrl
                  ? <a href={o.shopifyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-accent hover:underline" title="Not in the CRM: opens Shopify">{o.name}<ExternalLink size={11} /></a>
                  : <span className="font-semibold text-ink">{o.name}</span>}
              <p className="text-[11px] text-muted">{o.crmOrderId ? `${o.name} · ` : 'not in the CRM · '}{new Date(o.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</p>
            </div>
            <div className="min-w-0 flex-1 text-xs">
              <p className="text-ink">{o.items?.length ? <>Bought <b className="font-semibold">{o.items.map((i) => `${i.name}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`).join(', ')}</b></> : <span className="text-muted">Items not read yet: Refresh</span>}</p>
              <p className="text-ink-soft">
                {o.touch === 'first' ? 'First came from ' : 'Clicked '}
                {o.adName ? <b className="font-semibold">{o.adName}</b> : 'an ad'}
                {showCampaign && <> in <Link to={`/marketing/campaigns/${o.campaignId}${search}`} className="text-accent hover:underline">{o.campaignName}</Link></>}
                {o.adsetName && <span className="text-muted"> · {o.adsetName}</span>}
                {o.touch === 'first' && <span className="text-muted">, then came back another way</span>}
              </p>
              {o.firstAd && <p className="text-muted">First visit {o.daysToOrder ? `${o.daysToOrder} day${o.daysToOrder === 1 ? '' : 's'} before` : 'earlier'}: {o.firstAd.adName || 'another ad'}{o.firstAd.other ? ' (another campaign)' : ''}</p>}
            </div>
            <div className="text-right">
              <p className="font-semibold tabular-nums text-ink">{shopMoney(o.total, o.currency)}</p>
              <p className="text-[11px] text-muted">{statusText(o.status)}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
