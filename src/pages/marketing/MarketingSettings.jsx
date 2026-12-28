// Marketing › Meta settings (owner): connect the Meta business with a System User access token, pick the ad accounts,
// and choose how the figures are read and shown. The token is checked with Meta before it is kept, kept encrypted on
// the server, and never shown again (only its last 4 characters).
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Settings2, KeyRound, CheckCircle2, AlertTriangle, Loader2, Activity, Trash2, ListChecks, Radar } from 'lucide-react'
import { getMarketingSettings, saveMarketingSettings, setMarketingToken, removeMarketingToken, getMetaAdAccounts, chooseMetaAdAccounts, testMarketing, checkMetaPixel } from '../../data/storage'
import { PageHeader, SkeletonRows, Field } from '../../ui/kit'
import { confirmDialog } from '../../ui/dialog'
import { RefreshButton, when } from './shared'

const ROLE_NAMES = { manager: 'Managers', staff: 'Studio staff', finance: 'Finance Manager' }

export default function MarketingSettings() {
  const [d, setD] = useState(null)
  const load = () => getMarketingSettings().then(setD).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [])

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Marketing" title="Meta settings" icon={Settings2}
        subtitle="Connect the Meta business, pick the ad accounts and choose how the figures are read. The CRM only reads from Meta: it never changes, pauses or pays for ads." />
      {!d ? <SkeletonRows rows={6} /> : <>
        <Connection d={d} onChange={setD} />
        {d.connected && d.tokenReadable && <Accounts d={d} onChange={setD} />}
        {d.connected && d.tokenReadable && d.accounts.some((a) => a.enabled) && <PixelCheck />}
        <Options d={d} onChange={setD} />
        {d.connected && <SyncLog d={d} reload={load} />}
        <HowTo />
      </>}
    </div>
  )
}

function Connection({ d, onChange }) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [test, setTest] = useState(null)
  const save = async () => {
    setBusy(true)
    try { const r = await setMarketingToken(token); onChange(r); setToken(''); toast.success(`Connected as ${r.tokenUser}`) } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!await confirmDialog('Remove the Meta token? The figures already loaded stay; nothing new is read until a token is pasted again.', { danger: true, confirmLabel: 'Remove' })) return
    try { onChange(await removeMarketingToken()); setTest(null); toast.success('Token removed') } catch (e) { toast.error(e.message) }
  }
  const check = async () => {
    setBusy(true); setTest(null)
    try { setTest(await testMarketing()) } catch (e) { setTest({ error: e.message }) } finally { setBusy(false) }
  }
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <h2 className="flex-1 font-display text-lg font-semibold text-ink">Connection</h2>
        {d.connected && d.tokenReadable && <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"><CheckCircle2 size={11} />Connected</span>}
        {d.connected && !d.tokenReadable && <span className="flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700"><AlertTriangle size={11} />Token can't be read: paste it again</span>}
      </div>
      {d.connected && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-subtle px-3 py-2 text-sm">
          <span className="flex items-center gap-1.5 text-ink"><KeyRound size={14} className="text-muted" />Token ending <b className="font-mono">{d.tokenLast4}</b></span>
          {d.tokenUser && <span className="text-muted">belongs to <span className="text-ink">{d.tokenUser}</span></span>}
          <span className="text-muted">saved {when(d.tokenSetAt)}</span>
          <span className="text-muted">Marketing API {d.apiVersion}</span>
        </div>
      )}
      <Field label={d.connected ? 'Replace the token' : 'Access token'} hint="The System User token from Meta Business Settings (it starts with EAA). It is checked with Meta, then kept encrypted on the server.">
        <textarea className="input min-h-[72px] font-mono text-xs" value={token} onChange={(e) => setToken(e.target.value)} placeholder="EAAG…" autoComplete="off" spellCheck={false} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={save} disabled={busy || token.trim().length < 40}>{busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />}{d.connected ? 'Check and replace' : 'Check and connect'}</button>
        {d.connected && d.tokenReadable && <button className="btn-secondary" onClick={check} disabled={busy}><Activity size={15} />Test connection</button>}
        {d.connected && <button className="btn-secondary text-rose-700" onClick={remove} disabled={busy}><Trash2 size={15} />Remove token</button>}
      </div>
      {!d.keyFromEnv && <p className="text-xs text-amber-700 dark:text-amber-300">The server has no SETTINGS_KEY yet, so the token is encrypted with a key worked out from the server's other settings. Add SETTINGS_KEY (a long random text) in Vercel › Settings › Environment Variables, then paste the token again.</p>}
      {test && (test.error ? <p className="text-sm text-rose-600">{test.error}</p> : (
        <div className="space-y-1 rounded-lg bg-subtle p-3 text-sm">
          <p className="text-muted">Meta answers for <span className="text-ink">{test.tokenUser}</span></p>
          {test.accounts.map((a) => (
            <p key={a.accountId} className={a.ok ? (a.active ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700') : 'text-rose-600'}>
              {a.ok ? `✓ ${a.name} (act_${a.accountId}) · ${a.currency} · ${a.timezone}${a.active ? '' : ' · account not active'}` : `✗ act_${a.accountId}: ${a.error}`}
            </p>
          ))}
          {!test.accounts.length && <p className="text-amber-700">No ad account picked yet.</p>}
        </div>
      ))}
    </section>
  )
}

function Accounts({ d, onChange }) {
  const [list, setList] = useState(null)
  const [pick, setPick] = useState(new Set(d.accounts.filter((a) => a.enabled).map((a) => a.accountId)))
  const [busy, setBusy] = useState(false)
  const fetchList = async () => {
    setBusy(true)
    try { const l = await getMetaAdAccounts(); setList(l); setPick(new Set(l.filter((a) => a.enabled).map((a) => a.accountId))) } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const save = async () => {
    setBusy(true)
    try { onChange(await chooseMetaAdAccounts([...pick])); setList(null); toast.success('Ad accounts saved. Press Refresh to load them.') } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const toggle = (id) => setPick((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const enabled = d.accounts.filter((a) => a.enabled)
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex-1 font-display text-lg font-semibold text-ink">Ad accounts</h2>
        <button className="btn-secondary" onClick={fetchList} disabled={busy}>{busy && !list ? <Loader2 size={15} className="animate-spin" /> : <ListChecks size={15} />}Choose from Meta</button>
      </div>
      {list ? (
        <div className="space-y-2">
          {list.map((a) => (
            <label key={a.accountId} className="flex cursor-pointer items-start gap-3 rounded-lg border border-line p-3 hover:bg-subtle/60">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-plum-600" checked={pick.has(a.accountId)} onChange={() => toggle(a.accountId)} />
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-semibold text-ink">{a.name}</span>
                <span className="text-xs text-muted">act_{a.accountId} · {a.currency} · {a.timezone}{a.business ? ` · ${a.business}` : ''}{Number(a.status) !== 1 ? ' · not active' : ''}</span>
              </span>
            </label>
          ))}
          <div className="flex gap-2">
            <button className="btn-primary" onClick={save} disabled={busy || !pick.size}>Save ad accounts</button>
            <button className="btn-secondary" onClick={() => setList(null)} disabled={busy}>Cancel</button>
          </div>
        </div>
      ) : enabled.length ? (
        <ul className="divide-y divide-line">
          {enabled.map((a) => (
            <li key={a.accountId} className="py-2 text-sm">
              <p className="font-semibold text-ink">{a.name} <span className="font-normal text-muted">· act_{a.accountId} · {a.currency}</span></p>
              <p className="text-xs text-muted">
                {a.loadedFrom ? `Figures loaded ${a.loadedFrom} to ${a.loadedTo}` : 'Not loaded yet'} · last refresh {when(a.lastSyncAt)}
                {a.lastError && <span className="text-rose-600"> · {a.lastError}</span>}
              </p>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">No ad account picked. Choose from Meta.</p>}
    </section>
  )
}

// What each pixel received, and which pixel the active ad sets optimise for
const FUNNEL = ['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout', 'AddPaymentInfo', 'Purchase']
function PixelCheck() {
  const [r, setR] = useState(null)
  const [busy, setBusy] = useState(false)
  const run = async () => { setBusy(true); setR(null); try { setR(await checkMetaPixel()) } catch (e) { setR({ error: e.message }) } finally { setBusy(false) } }
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-semibold text-ink">Pixel check</h2>
          <p className="text-xs text-muted">What the website sent Meta in the last 7 days, and which pixel the active ad sets look at. Sales campaigns need Purchase events.</p>
        </div>
        <button className="btn-secondary" onClick={run} disabled={busy}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Radar size={15} />}{busy ? 'Checking…' : 'Check the pixel'}</button>
      </div>
      {r?.error && <p className="text-sm text-rose-600">{r.error}</p>}
      {r?.accounts?.map((a) => (
        <div key={a.accountId} className="space-y-2">
          {a.error && <p className="text-xs text-rose-600">{a.name}: {a.error}</p>}
          {!a.pixels.length && !a.error && <p className="text-sm text-muted">{a.name}: no pixel found on this ad account.</p>}
          {a.pixels.map((p) => {
            const ev = p.events || {}
            const shopping = (ev.AddToCart || 0) + (ev.InitiateCheckout || 0)
            const verdict = p.error ? null
              : !Object.keys(ev).length ? ['rose', 'Nothing received in 7 days.']
              : !ev.Purchase && shopping ? ['amber', 'Shopping events arrive but no Purchase: Meta never hears about the sales.']
              : ev.Purchase ? ['emerald', `${ev.Purchase} purchase${ev.Purchase === 1 ? '' : 's'} received.`] : null
            const tone = { rose: 'text-rose-600', amber: 'text-amber-700 dark:text-amber-300', emerald: 'text-emerald-700 dark:text-emerald-300' }
            return (
              <div key={p.id} className="rounded-lg border border-line p-3 text-sm">
                <p className="font-semibold text-ink">{p.name || 'Pixel'} <span className="font-mono text-xs font-normal text-muted">{p.id}</span></p>
                <p className="text-xs text-muted">Last event {p.lastFired ? when(p.lastFired) : 'unknown'}{p.unavailable ? ' · unavailable' : ''}</p>
                {p.usedBy.length > 0
                  ? <p className="mt-1 text-xs text-ink-soft">Used by {p.usedBy.length} active ad set{p.usedBy.length === 1 ? '' : 's'}: {p.usedBy.map((u) => `${u.adset}${u.event ? ` (${u.event.toLowerCase().replace(/_/g, ' ')})` : ''}`).join(', ')}</p>
                  : <p className="mt-1 text-xs text-muted">No active ad set optimises for this pixel.</p>}
                {p.error ? <p className="mt-1 text-xs text-rose-600">{p.error}</p> : (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[...FUNNEL, ...Object.keys(ev).filter((k) => !FUNNEL.includes(k))].filter((k) => FUNNEL.includes(k) || ev[k]).map((k) => (
                      <span key={k} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${ev[k] ? 'bg-subtle2 text-ink' : k === 'Purchase' ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300' : 'bg-subtle text-faint'}`}>{k} {(ev[k] || 0).toLocaleString()}</span>
                    ))}
                  </div>
                )}
                {verdict && <p className={`mt-2 text-xs font-semibold ${tone[verdict[0]]}`}>{verdict[1]}</p>}
              </div>
            )
          })}
        </div>
      ))}
    </section>
  )
}

function Options({ d, onChange }) {
  const [v, setV] = useState(d.settings)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setV(d.settings) }, [d.settings])
  const o = d.options
  const changed = JSON.stringify(v) !== JSON.stringify(d.settings)
  const toggleIn = (key, x) => setV((s) => ({ ...s, [key]: s[key].includes(x) ? s[key].filter((y) => y !== x) : [...s[key], x] }))
  const save = async () => {
    const reload = v.attribution !== d.settings.attribution || v.includeArchived !== d.settings.includeArchived
    if (reload && !await confirmDialog('Load the figures again? Changing the attribution window or archived ads means every day is read from Meta again on the next refresh.', { confirmLabel: 'Save and reload' })) return
    setBusy(true)
    try { onChange(await saveMarketingSettings(v)); toast.success('Settings saved') } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const box = (checked, onToggle, label) => (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-plum-600" checked={checked} onChange={onToggle} />{label}</label>
  )
  return (
    <section className="card space-y-4 p-4 sm:p-5">
      <h2 className="font-display text-lg font-semibold text-ink">How figures are read and shown</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="What counts as a result" hint="Shown on every page as the result column and cost per result">
          <select className="input" value={v.result} onChange={(e) => setV({ ...v, result: e.target.value })}>{Object.entries(o.results).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="Attribution window" hint="Which conversions Meta credits to an ad. Same as Ads Manager matches what you see there">
          <select className="input" value={v.attribution} onChange={(e) => setV({ ...v, attribution: e.target.value })}>{Object.entries(o.attribution).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </Field>
        <Field label="History to load (months)" hint="Meta keeps 37 months">
          <input type="number" min="1" max="37" className="input" value={v.historyMonths} onChange={(e) => setV({ ...v, historyMonths: e.target.value })} />
        </Field>
        <Field label="Refresh by itself after (hours)" hint="When a Marketing page opens and the figures are older than this">
          <input type="number" min="1" max="48" className="input" value={v.refreshHours} onChange={(e) => setV({ ...v, refreshHours: e.target.value })} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="label">Platforms shown</p>
          <div className="space-y-1.5">{Object.entries(o.platforms).map(([k, l]) => <div key={k}>{box(v.platforms.includes(k), () => toggleIn('platforms', k), l)}</div>)}</div>
        </div>
        <div>
          <p className="label">Orders counted for cost per order</p>
          <div className="space-y-1.5">{o.channels.map((c) => <div key={c}>{box(v.costPerOrderChannels.includes(c), () => toggleIn('costPerOrderChannels', c), c)}</div>)}</div>
        </div>
        <div>
          <p className="label">Who can see Marketing</p>
          <p className="mb-1.5 text-xs text-faint">Owners always can; only owners change these settings</p>
          <div className="space-y-1.5">{o.roles.map((r) => <div key={r}>{box(v.viewerRoles.includes(r), () => toggleIn('viewerRoles', r), ROLE_NAMES[r] || r)}</div>)}</div>
        </div>
        <div className="space-y-2">
          <p className="label">More</p>
          {box(v.includeArchived, () => setV({ ...v, includeArchived: !v.includeArchived }), 'Include archived campaigns and ads')}
          {box(v.showPkr, () => setV({ ...v, showPkr: !v.showPkr }), 'Show amounts in PKR')}
          {v.showPkr && (
            <Field label="PKR per unit of the ad account's currency" hint="A fixed rate, e.g. 280 for USD">
              <input type="number" min="0" step="0.01" className="input" value={v.pkrRate ?? ''} onChange={(e) => setV({ ...v, pkrRate: e.target.value })} />
            </Field>
          )}
        </div>
      </div>
      <div className="flex gap-2">
        <button className="btn-primary" onClick={save} disabled={!changed || busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        {changed && <button className="btn-secondary" onClick={() => setV(d.settings)} disabled={busy}>Undo changes</button>}
      </div>
    </section>
  )
}

function SyncLog({ d, reload }) {
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex-1 font-display text-lg font-semibold text-ink">Refreshes</h2>
        <RefreshButton onDone={reload} />
      </div>
      {d.runs.length ? (
        <ul className="divide-y divide-line text-sm">
          {d.runs.map((r) => (
            <li key={r.id} className="flex flex-wrap gap-x-3 py-1.5">
              <span className="w-40 text-muted">{when(r.startedAt)}</span>
              <span className="text-ink">{r.by || 'Automatic'}</span>
              <span className="text-muted">{r.finishedAt ? `${r.rows.toLocaleString()} rows${r.detail ? ` · ${r.detail}` : ''}` : 'running or stopped'}</span>
              {r.error && <span className="w-full text-xs text-rose-600">{r.error}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted">Nothing read from Meta yet. <Link to="/marketing" className="font-semibold text-accent">Open the overview</Link> to start the first refresh.</p>}
    </section>
  )
}

function HowTo() {
  return (
    <section className="card space-y-2 p-4 text-sm text-ink-soft sm:p-5">
      <h2 className="font-display text-lg font-semibold text-ink">Getting the token</h2>
      <ol className="list-decimal space-y-1.5 pl-5">
        <li>In <b>developers.facebook.com › My Apps</b>, create an app of type <b>Business</b>, linked to the Koko business, and add the <b>Marketing API</b> product. It can stay in development mode.</li>
        <li>In <b>business.facebook.com › Settings › Users › System users</b>, add a system user (e.g. "Koko CRM", role Employee).</li>
        <li>On that system user, <b>Assign assets</b>: the ad account with <b>View performance</b>, and the app.</li>
        <li><b>Generate token</b>: choose the app, expiry <b>Never</b>, permissions <b>ads_read</b> and <b>business_management</b>. Copy it and paste it above.</li>
      </ol>
      <p className="text-xs text-faint">The token is only good for reading figures. Removing the system user in Meta stops it at once.</p>
    </section>
  )
}
