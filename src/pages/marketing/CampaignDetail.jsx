// Marketing › Campaigns › one campaign: its figures, Facebook against Instagram, spend and results per day, its ad sets
// and each ad with its picture and text
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Target, ArrowLeft, ExternalLink, ImageOff } from 'lucide-react'
import { ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts'
import { getMarketingCampaign } from '../../data/storage'
import { PageHeader, StatCard, SkeletonCards } from '../../ui/kit'
import { useMarketingFilters, Filters, RefreshButton, FreshnessLine, moneyFor, num, compact, pct, ratio, StatusBadge, objectiveName, PLATFORM_COLORS, AdOrders, shopMoney } from './shared'

const dayLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export default function MarketingCampaign() {
  const { id } = useParams()
  const { filters, set, query, search } = useMarketingFilters()
  const [d, setD] = useState(null)
  const load = () => getMarketingCampaign(id, query).then(setD).catch((e) => toast.error(e.message))
  useEffect(() => { setD(null); load() }, [id, query.from, query.to, query.platform]) // eslint-disable-line react-hooks/exhaustive-deps

  const money = moneyFor(d?.display)
  const c = d?.campaign
  const budget = (x) => (x.dailyBudget ? `${money(x.dailyBudget)} a day` : x.lifetimeBudget ? `${money(x.lifetimeBudget)} total` : null)
  const adsetName = new Map((d?.adsets || []).map((a) => [a.id, a.name]))

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <Link to={`/marketing/campaigns${search}`} className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-accent"><ArrowLeft size={14} />Campaigns</Link>
      <PageHeader eyebrow="Campaign" title={c?.name || 'Campaign'} icon={Target}
        subtitle={c ? [objectiveName(c.objective), budget(c), c.start && `from ${new Date(c.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`, c.stop && `to ${new Date(c.stop).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`].filter(Boolean).join(' · ') : ''}
        actions={d && <>
          <a href={d.adsManagerUrl} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink size={15} />Ads Manager</a>
          <RefreshButton freshness={d.freshness} onDone={load} />
        </>} />
      <div className="flex flex-wrap items-center gap-3">
        <Filters filters={filters} set={set} platforms={d?.display?.platforms} />
        {c && <StatusBadge status={c.effectiveStatus} />}
      </div>

      {!d ? <SkeletonCards count={6} /> : <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <StatCard dark label="Spend" value={money(c.spend)} sub={`CPM ${money(c.cpm, { digits: 2 })}`} />
          <StatCard label="Reach" value={c.reach == null ? '—' : compact(c.reach)} sub={c.reach == null ? 'not available' : `seen ${ratio(c.frequency)} times each`} />
          <StatCard label="Impressions" value={compact(c.impressions)} />
          <StatCard label="Clicks" value={compact(c.clicks)} sub={`CTR ${pct(c.ctr)} · CPC ${money(c.cpc, { digits: 2 })}`} />
          <StatCard label="Website orders" value={num(d.adOrders.count)} tone="green" sub={d.adOrders.count ? `${shopMoney(d.adOrders.revenue, d.adOrders.currency)} · ${money(d.adOrders.costPerOrder)} each` : `${compact(c.linkClicks)} link clicks`} />
          <StatCard label={`${d.display.resultLabel} (Meta)`} value={num(c.results)} sub={c.results ? `${money(c.costPerResult, { digits: 2 })} each` : 'none reported by Meta'} />
        </div>

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <section className="card p-4 sm:p-5">
            <h2 className="mb-3 font-display text-[17px] font-semibold text-ink">Spend and {d.display.resultLabel} per Day</h2>
            {c.spend > 0 ? (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={d.series} margin={{ top: 4, right: 4, left: -4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-line" />
                    <XAxis dataKey="date" tickFormatter={dayLabel} tick={{ fontSize: 11 }} minTickGap={16} />
                    <YAxis yAxisId="spend" tickFormatter={(v) => compact(d.display.showPkr ? v * d.display.pkrRate : v)} tick={{ fontSize: 11 }} />
                    <YAxis yAxisId="results" orientation="right" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v, n) => (n === 'Spend' ? money(v) : num(v))} labelFormatter={dayLabel} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar yAxisId="spend" dataKey="spend" name="Spend" fill="#7B2D45" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                    <Line yAxisId="results" dataKey="results" name={d.display.resultLabel} stroke="#C9A96E" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            ) : <p className="py-10 text-center text-sm text-muted">No spend in this period.</p>}
          </section>
          <section className="card p-4 sm:p-5">
            <h2 className="mb-3 font-display text-[17px] font-semibold text-ink">By Platform</h2>
            {d.byPlatform.length ? (
              <ul className="space-y-3">
                {d.byPlatform.map((p) => (
                  <li key={p.platform} className="text-sm">
                    <p className="flex items-center gap-2 font-semibold text-ink"><span className="h-2.5 w-2.5 rounded-full" style={{ background: PLATFORM_COLORS[p.platform] || '#A9A3AE' }} />{p.label}<span className="ml-auto tabular-nums">{money(p.spend)}</span></p>
                    <p className="pl-[18px] text-xs text-muted">{p.reach == null ? '' : `${num(p.reach)} reached · `}{num(p.impressions)} impressions · {num(p.clicks)} clicks · {num(p.results)} {d.display.resultLabel.toLowerCase()}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="py-6 text-center text-sm text-muted">No figures in this period.</p>}
          </section>
        </div>

        <section className="card overflow-hidden">
          <h2 className="border-b border-line px-4 py-3 font-display text-[17px] font-semibold text-ink sm:px-5">Ad Sets <span className="text-sm font-normal text-muted">({d.adsets.length})</span></h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="bg-subtle/60 text-left text-[11px] uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-3 py-2 font-semibold">Ad set</th><th className="px-3 py-2 text-right font-semibold">Spend</th>
                  <th className="px-3 py-2 text-right font-semibold">Reach</th><th className="px-3 py-2 text-right font-semibold">Impr.</th>
                  <th className="px-3 py-2 text-right font-semibold">Clicks</th><th className="px-3 py-2 text-right font-semibold">CTR</th>
                  <th className="px-3 py-2 text-right font-semibold">{d.display.resultLabel}</th><th className="px-3 py-2 text-right font-semibold">Per result</th>
                  <th className="px-3 py-2 text-right font-semibold">Web orders</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {d.adsets.map((a) => (
                  <tr key={a.id}>
                    <td className="max-w-[300px] px-3 py-2">
                      <p className="truncate font-semibold text-ink">{a.name}</p>
                      <p className="flex items-center gap-2 text-xs text-muted"><StatusBadge status={a.effectiveStatus} />{budget(a)}</p>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink">{money(a.spend)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(a.reach)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(a.impressions)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(a.clicks)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pct(a.ctr)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(a.results)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{a.results ? money(a.costPerResult, { digits: 2 }) : '—'}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink">{num(a.shopOrders)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2 className="mb-3 font-display text-[17px] font-semibold text-ink">Ads <span className="text-sm font-normal text-muted">({d.ads.length})</span></h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {d.ads.map((a) => (
              <article key={a.id} className="card flex flex-col overflow-hidden">
                <div className="flex gap-3 p-3">
                  {a.thumbnail
                    ? <img src={a.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-20 w-20 flex-shrink-0 rounded-lg bg-subtle2 object-cover" />
                    : <span className="flex h-20 w-20 flex-shrink-0 items-center justify-center rounded-lg bg-subtle2 text-faint"><ImageOff size={18} /></span>}
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 font-semibold text-ink">{a.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted"><StatusBadge status={a.effectiveStatus} /><span className="truncate">{adsetName.get(a.adsetId)}</span></p>
                    {(a.title || a.body) && <p className="mt-1 line-clamp-2 text-xs text-ink-soft">{a.title ? <b className="font-semibold">{a.title} </b> : null}{a.body}</p>}
                  </div>
                </div>
                <dl className="mt-auto grid grid-cols-4 gap-2 border-t border-line px-3 py-2 text-xs">
                  <div><dt className="text-muted">Spend</dt><dd className="font-semibold tabular-nums text-ink">{money(a.spend)}</dd></div>
                  <div><dt className="text-muted">Reach</dt><dd className="tabular-nums text-ink">{compact(a.reach)}</dd></div>
                  <div><dt className="text-muted">CTR</dt><dd className="tabular-nums text-ink">{pct(a.ctr)}</dd></div>
                  <div><dt className="text-muted" title="Shopify orders from this ad">Web orders</dt><dd className="font-semibold tabular-nums text-ink">{num(a.shopOrders)}</dd></div>
                </dl>
                {a.previewUrl && <a href={a.previewUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 border-t border-line px-3 py-2 text-xs font-semibold text-accent hover:bg-subtle/60">See the ad on Facebook<ExternalLink size={11} /></a>}
              </article>
            ))}
          </div>
        </section>

        <AdOrders ao={d.adOrders} showCampaign={false} />
        {d.reachError && <p className="text-xs text-amber-700 dark:text-amber-300">Reach couldn't be read from Meta just now ({d.reachError}).</p>}
        <FreshnessLine freshness={d.freshness} display={d.display} />
      </>}
    </div>
  )
}
