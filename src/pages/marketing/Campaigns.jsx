// Marketing › Campaigns: every campaign that ran in the period (or is active), with its figures. Opens into its ad sets and ads
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Target } from 'lucide-react'
import { getMarketingCampaigns } from '../../data/storage'
import { PageHeader, SkeletonRows, EmptyState, Segmented } from '../../ui/kit'
import { useMarketingFilters, Filters, RefreshButton, FreshnessLine, moneyFor, num, pct, ratio, StatusBadge, objectiveName, shopMoney } from './shared'

const STATUSES = [{ value: '', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'paused', label: 'Paused' }, { value: 'issues', label: 'Needs a look' }]

export default function MarketingCampaigns() {
  const navigate = useNavigate()
  const { filters, set, query, search } = useMarketingFilters()
  const [d, setD] = useState(null)
  const load = () => getMarketingCampaigns({ ...query, status: filters.status }).then(setD).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [query.from, query.to, query.account, query.platform, filters.status]) // eslint-disable-line react-hooks/exhaustive-deps

  const money = moneyFor(d?.display)
  const budget = (c) => (c.dailyBudget ? `${money(c.dailyBudget)} a day` : c.lifetimeBudget ? `${money(c.lifetimeBudget)} total` : 'Budget on ad sets')
  const open = (c) => navigate(`/marketing/campaigns/${c.id}${search}`)

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Marketing" title="Campaigns" icon={Target}
        subtitle={d?.account ? `${d.account.name} · campaigns that ran in the period, and every active one` : 'Campaigns that ran in the period, and every active one'}
        actions={<RefreshButton freshness={d?.freshness} onDone={load} />} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Filters filters={filters} set={set} accounts={d?.accounts} platforms={d?.display?.platforms} />
        <Segmented options={STATUSES} value={filters.status} onChange={(status) => set({ status })} />
      </div>

      {!d ? <SkeletonRows rows={6} /> : !d.connected ? (
        <EmptyState icon={Target} title="Meta isn't connected yet" action={<Link to="/marketing" className="btn-secondary">Back to overview</Link>} />
      ) : !d.campaigns.length ? (
        <EmptyState icon={Target} title="No campaigns" hint="None ran in this period with this filter. Try a longer period, or Refresh to read the latest from Meta." />
      ) : <>
        {/* Phones: one card per campaign */}
        <ul className="space-y-2 md:hidden">
          {d.campaigns.map((c) => (
            <li key={c.id}>
              <Link to={`/marketing/campaigns/${c.id}${search}`} className="card block p-3">
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 font-semibold text-ink">{c.name}</p>
                  <StatusBadge status={c.effectiveStatus} />
                </div>
                <p className="text-xs text-muted">{[objectiveName(c.objective), budget(c)].filter(Boolean).join(' · ')}</p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
                  <div><dt className="text-muted">Spend</dt><dd className="font-semibold tabular-nums text-ink">{money(c.spend)}</dd></div>
                  <div><dt className="text-muted">Reach</dt><dd className="tabular-nums text-ink">{num(c.reach)}</dd></div>
                  <div><dt className="text-muted">{d.display.resultLabel}</dt><dd className="tabular-nums text-ink">{num(c.results)}</dd></div>
                  <div><dt className="text-muted">Clicks</dt><dd className="tabular-nums text-ink">{num(c.clicks)}</dd></div>
                  <div><dt className="text-muted">CTR</dt><dd className="tabular-nums text-ink">{pct(c.ctr)}</dd></div>
                  <div><dt className="text-muted">Web orders</dt><dd className="font-semibold tabular-nums text-ink">{num(c.shopOrders)}{c.shopOrders ? <span className="font-normal text-muted"> · {shopMoney(c.shopRevenue)}</span> : null}</dd></div>
                </dl>
              </Link>
            </li>
          ))}
        </ul>

        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full min-w-[1080px] text-sm">
            <thead className="border-b border-line bg-subtle/60 text-left text-[11px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Campaign</th>
                <th className="px-3 py-2.5 text-right font-semibold">Spend</th>
                <th className="px-3 py-2.5 text-right font-semibold">Reach</th>
                <th className="px-3 py-2.5 text-right font-semibold">Impr.</th>
                <th className="px-3 py-2.5 text-right font-semibold">Freq.</th>
                <th className="px-3 py-2.5 text-right font-semibold">Clicks</th>
                <th className="px-3 py-2.5 text-right font-semibold">CTR</th>
                <th className="px-3 py-2.5 text-right font-semibold">CPC</th>
                <th className="px-3 py-2.5 text-right font-semibold">CPM</th>
                <th className="px-3 py-2.5 text-right font-semibold">{d.display.resultLabel}</th>
                <th className="px-3 py-2.5 text-right font-semibold">Per result</th>
                <th className="px-3 py-2.5 text-right font-semibold" title="Shopify orders that came from this campaign's ads">Web orders</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {d.campaigns.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-subtle/60" onClick={() => open(c)}>
                  <td className="max-w-[320px] px-3 py-2.5">
                    <Link to={`/marketing/campaigns/${c.id}${search}`} className="block truncate font-semibold text-ink hover:text-accent" onClick={(e) => e.stopPropagation()}>{c.name}</Link>
                    <span className="flex items-center gap-2 text-xs text-muted"><StatusBadge status={c.effectiveStatus} /><span className="truncate">{[objectiveName(c.objective), budget(c)].filter(Boolean).join(' · ')}</span></span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink">{money(c.spend)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(c.reach)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(c.impressions)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{ratio(c.frequency)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(c.clicks)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{pct(c.ctr)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(c.cpc, { digits: 2 })}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(c.cpm, { digits: 2 })}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(c.results)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{c.results ? money(c.costPerResult, { digits: 2 }) : '—'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums"><span className="font-semibold text-ink">{num(c.shopOrders)}</span>{c.shopOrders ? <span className="block text-[11px] text-muted">{shopMoney(c.shopRevenue)}</span> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {d.reachError && <p className="text-xs text-amber-700 dark:text-amber-300">Reach couldn't be read from Meta just now ({d.reachError}). The other figures are from the last refresh.</p>}
        <FreshnessLine freshness={d.freshness} display={d.display} />
      </>}
    </div>
  )
}
