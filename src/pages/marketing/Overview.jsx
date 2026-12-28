// Marketing › Overview: what the Meta ads cost and did in a period: spend, reach, impressions, clicks, results,
// Facebook against Instagram, spend per day by campaign, the biggest campaigns, and the cost per CRM order
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Megaphone, ArrowRight, Settings2, PlugZap, AlertTriangle } from 'lucide-react'
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts'
import { getMarketingOverview } from '../../data/storage'
import { useAuth } from '../../auth/AuthContext'
import { PageHeader, StatCard, SkeletonCards, EmptyState } from '../../ui/kit'
import { useMarketingFilters, Filters, RefreshButton, FreshnessLine, moneyFor, num, compact, pct, change, ratio, platformName, PLATFORM_COLORS, SERIES_COLORS, StatusBadge, objectiveName, AdOrders, shopMoney } from './shared'

const dayLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export default function MarketingOverview() {
  const { can } = useAuth()
  const { filters, set, query, search } = useMarketingFilters()
  const [d, setD] = useState(null)
  const load = () => getMarketingOverview(query).then(setD).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [query.from, query.to, query.account, query.platform]) // eslint-disable-line react-hooks/exhaustive-deps

  if (d && !d.connected) return <NotConnected canSet={can('marketing:settings')} />
  const money = moneyFor(d?.display)
  const t = d?.totals
  const delta = (now, before, lowerIsBetter = false) => {
    const c = change(now, before)
    if (c == null) return 'no spend in the period before'
    const good = lowerIsBetter ? c < 0 : c > 0
    return <span className={Math.abs(c) < 0.5 ? '' : good ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>{c > 0 ? '+' : ''}{c.toFixed(0)}% on the period before</span>
  }
  const totalSpend = d?.byPlatform?.reduce((a, p) => a + p.spend, 0) || 0
  const ao = d?.adOrders || { count: 0, list: [] }
  const pixelGap = d?.display?.result === 'purchase' && !t?.purchases && ao.count > 0

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Marketing" title="Meta ads" icon={Megaphone}
        subtitle={d?.account ? `${d.account.name} · Facebook and Instagram ads` : 'Facebook and Instagram ads'}
        actions={<RefreshButton freshness={d?.freshness} onDone={load} auto />} />
      <Filters filters={filters} set={set} accounts={d?.accounts} platforms={d?.display?.platforms} />

      {!d ? <SkeletonCards count={6} /> : !d.freshness.loadedFrom ? (
        <EmptyState icon={Megaphone} title="No figures yet" hint="The first refresh reads your campaigns and the last 12 months of figures from Meta. It runs by itself when the page opens; it can take a minute." />
      ) : <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <StatCard dark label="Spend" value={money(t.spend)} sub={delta(t.spend, d.previous.spend, true)} />
          <StatCard label="Reach" value={t.reach == null ? '—' : compact(t.reach)} sub={t.reach == null ? (d.reachError ? 'Meta didn\'t answer: try Refresh' : 'not available') : `people · seen ${ratio(t.frequency)} times each`} />
          <StatCard label="Impressions" value={compact(t.impressions)} sub={`CPM ${money(t.cpm, { digits: 2 })}`} />
          <StatCard label="Clicks" value={compact(t.clicks)} sub={`CTR ${pct(t.ctr)} · CPC ${money(t.cpc, { digits: 2 })}`} />
          <StatCard label={`${d.display.resultLabel} (Meta)`} value={num(t.results)} sub={t.results ? `${money(t.costPerResult, { digits: 2 })} each` : 'none reported by Meta'} />
          <StatCard label="Website orders from ads" value={num(ao.count)} tone="green"
            sub={ao.count ? `${shopMoney(ao.revenue, ao.currency)} sales · ${money(ao.costPerOrder)} each${ao.roas != null ? ` · ${ao.roas.toFixed(1)}× spend` : ''}` : 'none in this period (Shopify)'} />
        </div>

        {pixelGap && (
          <div className="flex gap-3 rounded-xl border border-amber-300/70 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/30 dark:text-amber-200">
            <AlertTriangle size={18} className="mt-0.5 flex-shrink-0" />
            <p>Shopify shows <b>{ao.count} order{ao.count === 1 ? '' : 's'}</b> from these ads, but Meta received <b>no purchases</b> from the website: the pixel sends product views and add-to-carts, not the purchase. So Meta can't optimise the sales campaigns for buyers.
              Fix it in Shopify › <b>Facebook &amp; Instagram</b> app › Settings › <b>Data sharing</b>: set it to <b>Maximum</b>, then check Meta Events Manager shows <b>Purchase</b> after the next order. Until then, the website orders here are counted from Shopify.</p>
          </div>
        )}

        {/* Facebook against Instagram */}
        <section className="card p-4 sm:p-5">
          <h2 className="mb-3 font-display text-[17px] font-semibold text-ink">Facebook and Instagram</h2>
          {totalSpend > 0 && (
            <div className="mb-4 flex h-2.5 overflow-hidden rounded-full bg-subtle2" aria-hidden>
              {d.byPlatform.map((p) => <div key={p.platform} style={{ width: `${(p.spend / totalSpend) * 100}%`, background: PLATFORM_COLORS[p.platform] || '#A9A3AE' }} />)}
            </div>
          )}
          {d.byPlatform.length ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {d.byPlatform.map((p) => (
                <div key={p.platform} className="rounded-xl border border-line p-3">
                  <p className="flex items-center gap-2 text-sm font-semibold text-ink"><span className="h-2.5 w-2.5 rounded-full" style={{ background: PLATFORM_COLORS[p.platform] || '#A9A3AE' }} />{p.label}
                    <span className="ml-auto text-xs font-normal text-muted">{totalSpend ? `${((p.spend / totalSpend) * 100).toFixed(0)}% of spend` : ''}</span></p>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-muted">Spend</dt><dd className="text-right font-semibold tabular-nums text-ink">{money(p.spend)}</dd>
                    <dt className="text-muted">Reach</dt><dd className="text-right tabular-nums text-ink">{p.reach == null ? '—' : num(p.reach)}</dd>
                    <dt className="text-muted">Impressions</dt><dd className="text-right tabular-nums text-ink">{num(p.impressions)}</dd>
                    <dt className="text-muted">Clicks · CTR</dt><dd className="text-right tabular-nums text-ink">{num(p.clicks)} · {pct(p.ctr)}</dd>
                    <dt className="text-muted">{d.display.resultLabel}</dt><dd className="text-right tabular-nums text-ink">{num(p.results)}{p.results ? ` · ${money(p.costPerResult, { digits: 2 })}` : ''}</dd>
                  </dl>
                </div>
              ))}
            </div>
          ) : <p className="py-6 text-center text-sm text-muted">No ads ran in this period.</p>}
        </section>

        <section className="card p-4 sm:p-5">
          <h2 className="mb-3 font-display text-[17px] font-semibold text-ink">Spend per Day</h2>
          {t.spend > 0 ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={d.series} margin={{ top: 4, right: 4, left: -4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="currentColor" className="text-line" />
                  <XAxis dataKey="date" tickFormatter={dayLabel} tick={{ fontSize: 11 }} minTickGap={16} />
                  <YAxis tickFormatter={(v) => compact(d.display.showPkr ? v * d.display.pkrRate : v)} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => money(v)} labelFormatter={dayLabel} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  {d.seriesKeys.map((k, i) => (
                    <Bar key={k.key} dataKey={k.key} name={k.name.length > 32 ? `${k.name.slice(0, 30)}…` : k.name} stackId="a" fill={SERIES_COLORS[i % SERIES_COLORS.length]}
                      radius={i === d.seriesKeys.length - 1 ? [3, 3, 0, 0] : undefined} isAnimationActive={false} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="py-10 text-center text-sm text-muted">No spend in this period.</p>}
        </section>

        <section className="card p-4 sm:p-5">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="font-display text-[17px] font-semibold text-ink">Campaigns</h2>
            <Link to={`/marketing/campaigns${search}`} className="flex items-center gap-1 text-sm font-semibold text-accent">All campaigns<ArrowRight size={14} /></Link>
          </div>
          {d.campaigns.length ? (
            <ul className="divide-y divide-line">
              {d.campaigns.map((c) => (
                <li key={c.id}>
                  <Link to={`/marketing/campaigns/${c.id}${search}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm hover:bg-subtle/60">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">{c.name}</span>
                      <span className="flex items-center gap-2 text-xs text-muted"><StatusBadge status={c.status} />{objectiveName(c.objective)}</span>
                    </span>
                    <span className="w-24 text-right text-xs text-muted"><span className="block font-semibold tabular-nums text-ink">{num(c.shopOrders)}</span>website order{c.shopOrders === 1 ? '' : 's'}</span>
                    <span className="w-28 text-right font-semibold tabular-nums text-ink">{money(c.spend)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="py-6 text-center text-sm text-muted">No campaign spent in this period.</p>}
        </section>

        <AdOrders ao={ao} search={search} />

        <div className="space-y-1">
          <FreshnessLine freshness={d.freshness} display={d.display} />
          <p className="text-xs text-faint">Reach is counted by Meta for the whole period (someone who saw ads on several days counts once), so it is not the sum of the days or of the platforms.
            Website orders from ads are Shopify orders whose visit came from one of these ads (cancelled ones left out), whatever the pixel sent Meta.
            {d.orders.count > 0 && ` All ${d.orders.channels.join(' + ')} orders in the CRM: ${d.orders.count}, ${money(d.orders.costPerOrder)} of spend each.`}
            {ao.count > 0 && ao.roas == null && ' Set the PKR rate in Meta settings to see sales against spend.'}</p>
        </div>
      </>}
    </div>
  )
}

function NotConnected({ canSet }) {
  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Marketing" title="Meta ads" icon={Megaphone} />
      <div className="mt-6">
        <EmptyState icon={PlugZap} title="Meta isn't connected yet"
          hint={canSet ? 'Paste the access token from your Meta business and pick the ad account. The campaigns and figures load after that.' : 'Ask the owner to connect the Meta ad account on Marketing › Meta settings.'}
          action={canSet && <Link to="/marketing/settings" className="btn-primary"><Settings2 size={15} />Connect Meta</Link>} />
      </div>
    </div>
  )
}
