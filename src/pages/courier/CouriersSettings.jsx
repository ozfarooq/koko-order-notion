// Settings › Courier accounts: the courier companies this business can use. Switch one on, make it the default and fill
// in the account's details. Couriers whose API the CRM speaks are "Connected": booking, airway bills,
// tracking and payouts work from the CRM. The others can be switched on and used by typing their tracking
// numbers on orders, until their connection is built. API keys are kept on the server, never here.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Truck, CheckCircle2, CircleDashed, KeyRound, ExternalLink, Star, Activity, Loader2 } from 'lucide-react'
import { getCouriers, updateCourier, courierDiagnose } from '../../data/storage'
import { PageHeader, SkeletonRows } from '../../ui/kit'
import { forgetCouriers } from '../orders/CourierBooking'

// The settings each connector reads (only what it uses is shown)
const SETTINGS = {
  trax: [
    { key: 'pickupAddressId', label: 'Pickup address ID', hint: 'From Sonic › Pickup addresses (Koko: 468603)', type: 'number' },
    { key: 'service', label: 'Service', hint: 'Rush or Saver Plus', options: ['Rush', 'Saver Plus'] },
    { key: 'instructions', label: 'Default special instructions', hint: 'Printed on every airway bill' },
    { key: 'payoutBank', label: 'Payout bank', hint: 'Where Trax sends COD payouts (its API leaves the bank out)' },
  ],
}

export default function CouriersSettings() {
  const [list, setList] = useState(null)
  const [saving, setSaving] = useState(null)
  useEffect(() => { getCouriers().then(setList).catch((e) => toast.error(e.message)) }, [])

  const save = async (code, body, msg) => {
    setSaving(code)
    try { setList(await updateCourier(code, body)); forgetCouriers(); if (msg) toast.success(msg) } catch (e) { toast.error(e.message) } finally { setSaving(null) }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Admin" title="Couriers" icon={Truck}
        subtitle="The courier companies you use. Connected couriers book, print airway bills, track and report payouts from the CRM; the others work by typing their tracking numbers on orders." />
      {!list ? <SkeletonRows rows={5} /> : (
        <div className="space-y-3">
          {list.map((c) => (
            <section key={c.code} className={`card p-4 sm:p-5 ${c.enabled ? '' : 'opacity-90'}`}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg font-semibold text-ink">{c.name}</h2>
                    {c.isDefault && <span className="flex items-center gap-1 rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-semibold text-gold-700 dark:bg-gold-700/25 dark:text-gold-200"><Star size={11} />Default</span>}
                    {c.connector
                      ? <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"><CheckCircle2 size={11} />Connected</span>
                      : <span className="flex items-center gap-1 rounded-full bg-subtle2 px-2 py-0.5 text-[11px] font-semibold text-muted"><CircleDashed size={11} />Connection not built yet</span>}
                    {c.connector && <span className={`flex items-center gap-1 text-[11px] ${c.keySet ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600'}`}><KeyRound size={11} />{c.keySet ? 'API key set on the server' : 'API key missing on the server'}</span>}
                  </div>
                  {c.description && <p className="mt-1 text-sm text-muted">{c.description}</p>}
                  {c.website && <a href={c.website} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline">{c.website.replace(/^https?:\/\/(www\.)?/, '')}<ExternalLink size={11} /></a>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {c.enabled && !c.isDefault && <button className="btn-secondary px-3 py-1.5 text-xs" disabled={saving === c.code} onClick={() => save(c.code, { isDefault: true }, `${c.name} is now the default courier`)}>Make default</button>}
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
                    <input type="checkbox" className="h-4 w-4 accent-plum-600" checked={c.enabled} disabled={saving === c.code || (c.isDefault && c.enabled)}
                      onChange={(e) => save(c.code, { enabled: e.target.checked }, `${c.name} switched ${e.target.checked ? 'on' : 'off'}`)} />
                    {c.enabled ? 'On' : 'Off'}
                  </label>
                </div>
              </div>
              {c.connector && <ConnectionCheck courier={c} />}
              {c.enabled && SETTINGS[c.code] && <Settings courier={c} fields={SETTINGS[c.code]} busy={saving === c.code} onSave={(settings) => save(c.code, { settings }, `${c.name} settings saved`)} />}
              {c.enabled && !c.connector && (
                <p className="mt-3 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">Book {c.name} parcels on {c.name}'s own site, then add the tracking number on the order (Delivery › Tracking › Add) and choose {c.name}. Booking from the CRM starts once its connection is built.</p>
              )}
            </section>
          ))}
          <p className="text-xs text-faint">The default courier is preselected when booking. It can't be switched off; make another courier the default first.</p>
        </div>
      )}
    </div>
  )
}

function Settings({ courier, fields, busy, onSave }) {
  const [v, setV] = useState(courier.settings || {})
  useEffect(() => { setV(courier.settings || {}) }, [courier.settings])
  const changed = fields.some((f) => String(v[f.key] ?? '') !== String(courier.settings?.[f.key] ?? ''))
  return (
    <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-3">
      {fields.map((f) => (
        <label key={f.key} className="block text-xs font-semibold text-muted">{f.label}
          {f.options
            ? <select className="input mt-1" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
            : <input className="input mt-1" type={f.type || 'text'} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: f.type === 'number' ? Number(e.target.value) || '' : e.target.value })} />}
          {f.hint && <span className="mt-0.5 block font-normal text-faint">{f.hint}</span>}
        </label>
      ))}
      <div className="sm:col-span-3">
        <button className="btn-primary px-3 py-1.5 text-xs" disabled={!changed || busy} onClick={() => onSave(v)}>{busy ? 'Saving…' : 'Save settings'}</button>
      </div>
    </div>
  )
}

// Can the CRM's server reach the courier? Run on the live server, so it shows what the CRM sees
function ConnectionCheck({ courier }) {
  const [r, setR] = useState(null)
  const [busy, setBusy] = useState(false)
  const run = async () => { setBusy(true); setR(null); try { setR(await courierDiagnose(courier.code)) } catch (e) { setR({ error: e.message }) } finally { setBusy(false) } }
  const line = (label, ok, text) => <p className="flex gap-2"><span className={ok ? 'text-emerald-600' : 'text-rose-600'}>{ok ? '✓' : '✗'}</span><span className="text-muted">{label}</span><span className="text-ink">{text}</span></p>
  const step = (s) => !s ? null : Array.isArray(s.addresses)
    ? (s.connect?.ok ? `${s.addresses.join(', ')} · connected in ${s.connect.ms} ms` : `${s.addresses.join(', ')} · ${s.connect?.error || 'no connection'}`)
    : `address not found (${s.addresses?.error})`
  return (
    <div className="mt-3">
      <button className="btn-secondary px-3 py-1.5 text-xs" onClick={run} disabled={busy}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Activity size={13} />}{busy ? 'Checking…' : 'Check connection'}</button>
      {r && (r.error ? <p className="mt-2 text-xs text-rose-600">{r.error}</p> : (
        <div className="mt-2 space-y-1 rounded-lg bg-subtle p-3 font-mono text-[11px]">
          <p className="text-muted">Server region <span className="text-ink">{r.region}</span> · connects from IP <span className="font-semibold text-ink">{r.outboundIp || 'unknown'}</span> · Node <span className="text-ink">{r.node}</span> · OpenSSL <span className="text-ink">{r.openssl}</span></p>
          {line(courier.name, !!r.trax?.connect?.ok, step(r.trax))}
          {r.trax?.handshakeDefault && line('Handshake, Node default', r.trax.handshakeDefault.ok, r.trax.handshakeDefault.ok ? `done in ${r.trax.handshakeDefault.ms} ms` : `${r.trax.handshakeDefault.error} (not used for ${courier.name})`)}
          {r.trax?.handshake && line(`Handshake, as the CRM calls ${courier.name}`, r.trax.handshake.ok, r.trax.handshake.ok ? `done in ${r.trax.handshake.ms} ms${r.trax.handshake.protocol ? ` (${r.trax.handshake.protocol})` : ''}` : r.trax.handshake.error)}
          {r.api && line(`${courier.name} API`, r.api.ok, r.api.ok ? `answering (${r.api.cities} cities, ${r.api.ms} ms)` : `${r.api.error} after ${r.api.ms} ms`)}
          {line('Control (google.com)', !!r.control?.connect?.ok, step(r.control))}
          {!r.trax?.connect?.ok && r.control?.connect?.ok && <p className="pt-1 font-sans text-xs text-amber-700 dark:text-amber-300">The server reaches the internet but not {courier.name}: {courier.name}'s firewall is blocking it. Ask {courier.name} support to allow IP {r.outboundIp || '(shown above)'}.</p>}
        </div>
      ))}
    </div>
  )
}
