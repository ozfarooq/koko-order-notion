// Courier › Payments: every courier payout with its parcels, charges, the taxes withheld and what reached the
// bank. Past payouts come in from the courier's own export (Trax: Sonic › Finance › Payments › Excel) or pasted IDs.
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Wallet, Plus, Upload, FileSpreadsheet, AlertTriangle } from 'lucide-react'
import { getCourierPayouts, getCourierPayout, addCourierPayouts, getCouriers, getPayoutBooks, postPayoutBooks } from '../../data/storage'
import { useAuth } from '../../auth/AuthContext'
import { PageHeader, StatCard, Modal, SkeletonRows, EmptyState } from '../../ui/kit'
import { pkr, pkr2, day, SyncButton, toExcel, CourierPicker, useCourierFilter } from './shared'

export default function CourierPayments() {
  const [all, setRows] = useState(null)
  const [courierShown] = useCourierFilter()
  const rows = all && (courierShown ? all.filter((r) => r.courier === courierShown) : all)
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const open = params.get('payout') ? { courier: params.get('courier') || 'trax', id: params.get('payout') } : null
  const setOpen = (r) => { const n = new URLSearchParams(params); if (r) { n.set('courier', r.courier); n.set('payout', r.paymentId) } else { n.delete('courier'); n.delete('payout') } setParams(n, { replace: true }) }
  const load = () => getCourierPayouts().then(setRows).catch((e) => toast.error(e.message))
  useEffect(() => { load() }, [])

  // Totals count the payouts that reached the bank; the ones the courier has only processed are shown apart
  const paid = (rows || []).filter((r) => r.received), coming = (rows || []).filter((r) => !r.received)
  const sum = (k, list = paid) => list.reduce((t, r) => t + (Number(r[k]) || 0), 0)
  const excel = () => toExcel('Courier payments',
    ['Paid on', 'Courier', 'Payment ID', 'Bank', 'Status', 'Parcels', 'Delivered', 'Returned', 'Collected', 'Charges', 'GST', 'WHT', 'COD SST', 'IBFT', 'Paid'],
    rows.map((r) => [day(r.paidAt), r.courierName, r.paymentId, r.bank || '', r.status || '', r.parcels, r.delivered, r.returned, r.collection, r.charges, r.gst, r.wht, r.sst, r.ibft, r.payable]))

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6 lg:p-8">
      <PageHeader eyebrow="Courier" title="Payments" icon={Wallet} subtitle="What the couriers collected for you, what it kept and what reached the bank"
        actions={<>
          <button className="btn-secondary" onClick={excel} disabled={!rows?.length}><FileSpreadsheet size={15} />Excel</button>
          <CourierPicker />
          <SyncButton onDone={load} auto />
          <button className="btn-primary" onClick={() => setAdding(true)}><Plus size={15} />Add past payouts</button>
        </>} />

      {rows && rows.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Collected from customers" value={Math.round(sum('collection'))} prefix="PKR " sub={`${paid.length} payout${paid.length === 1 ? '' : 's'} in the bank`} />
          <StatCard label="Courier charges with GST" value={Math.round(sum('charges') + sum('gst'))} prefix="PKR " sub={`${sum('collection') ? ((sum('charges') + sum('gst')) / sum('collection') * 100).toFixed(1) : 0}% of collections`} />
          <StatCard label="Taxes withheld" value={Math.round(sum('wht') + sum('sst'))} prefix="PKR " sub={`WHT ${pkr(sum('wht'))} · COD SST ${pkr(sum('sst'))}`} />
          <StatCard label="Paid to the bank" value={Math.round(sum('payable'))} prefix="PKR " tone="green" sub={`after ${pkr(sum('ibft'))} transfer fees${coming.length ? ` · ${pkr(sum('payable', coming))} more on its way (${coming.length} not paid yet)` : ''}`} />
        </div>
      )}

      {!rows ? <SkeletonRows rows={6} /> : !rows.length ? (
        <EmptyState icon={Wallet} title="No payouts yet" hint="Bring in past payouts from the courier's own export (Trax: Sonic › Finance › Payments › Excel). New ones are found when you refresh from the couriers."
          action={<button className="btn-primary" onClick={() => setAdding(true)}><Plus size={15} />Add past payouts</button>} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr>
              <th className="th">Paid on</th><th className="th">Payment ID</th><th className="th">Bank</th><th className="th text-right">Parcels</th>
              <th className="th text-right">Collected</th><th className="th text-right">Charges + GST</th><th className="th text-right">Taxes</th><th className="th text-right">Fee</th><th className="th text-right">Paid</th>
            </tr></thead>
            <tbody key={courierShown} className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={`${r.courier}:${r.paymentId}`} onClick={() => setOpen(r)} className={`cursor-pointer hover:bg-subtle/60 ${r.received ? '' : 'bg-amber-50/60 dark:bg-amber-900/10'}`}>
                  <td className="td whitespace-nowrap">{day(r.paidAt)}</td>
                  <td className="td font-semibold tabular-nums text-accent"><span className="mr-1.5 font-sans text-xs font-semibold text-muted">{r.courierName}</span>{r.paymentId}{!r.received && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" title="The courier has worked this payout out but not sent the money yet">{r.status} · not in the bank yet</span>}</td>
                  <td className="td whitespace-nowrap text-muted">{(r.bank || '—').replace(/ Limited$/, '')}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums">{r.detailMissing ? <span className="text-faint">—</span> : <>{r.delivered}<span className="text-faint"> delivered</span>{r.returned > 0 && <span className="text-rose-600"> · {r.returned} returned</span>}</>}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums">{pkr(r.collection)}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums">{pkr2(r.charges + r.gst)}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums">{pkr(r.wht + r.sst)}</td>
                  <td className="td whitespace-nowrap text-right tabular-nums text-muted">{pkr(r.ibft)}</td>
                  <td className={`td whitespace-nowrap text-right font-semibold tabular-nums ${!r.received ? 'text-muted' : r.payable < 0 ? 'text-rose-600' : 'text-ink'}`}>{pkr(r.payable)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="border-t-2 border-line font-semibold">
              <td className="td" colSpan={4}>{paid.length} payouts in the bank{coming.length ? <span className="font-normal text-muted"> (not counting {coming.length} not paid yet)</span> : ''}</td>
              <td className="td text-right tabular-nums">{pkr(sum('collection'))}</td><td className="td text-right tabular-nums">{pkr2(sum('charges') + sum('gst'))}</td>
              <td className="td text-right tabular-nums">{pkr(sum('wht') + sum('sst'))}</td><td className="td text-right tabular-nums">{pkr(sum('ibft'))}</td><td className="td text-right tabular-nums">{pkr(sum('payable'))}</td>
            </tr></tfoot>
          </table>
        </div>
      )}

      <PayoutModal payout={open} onClose={() => setOpen(null)} />
      <AddPayouts open={adding} onClose={() => setAdding(false)} onDone={load} />
    </div>
  )
}

// Is the payout in the books? Posted by itself once the courier pays it; a problem (an amount that doesn't
// match what the order owes, say) waits here for a person, with a button to try again after fixing it
function PayoutBooks({ payout: p }) {
  const { can } = useAuth()
  const [b, setB] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => getPayoutBooks(p.courier, p.paymentId).then(setB).catch(() => setB(null))
  useEffect(() => { if (can('finance:read')) load() }, [p.courier, p.paymentId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!b) return null
  const post = async () => {
    setBusy(true)
    try {
      const r = await postPayoutBooks(p.courier, p.paymentId)
      toast.success(r.skipped || `Posted to the books${r.ordersPaid?.length ? ` · ${r.ordersPaid.join(', ')} now Paid` : ''}`)
      load()
    } catch (e) { toast.error(e.message); load() } finally { setBusy(false) }
  }
  return (
    <div className="mt-3 border-t border-line pt-3 text-xs">
      {b.posted
        ? <p className="font-semibold text-emerald-700 dark:text-emerald-300">In the books{b.entryNo ? ` · entry ${b.entryNo}` : ''}</p>
        : <>
          <p className={b.problem ? 'text-rose-600' : 'text-muted'}>{b.problem ? `Not in the books: ${b.problem}` : 'Not in the books (paid before the books start, or added from the export)'}</p>
          {can('finance:post') && <button className="btn-secondary mt-2 px-3 py-1.5 text-xs" onClick={post} disabled={busy}>{busy ? 'Posting…' : 'Post to the books'}</button>}
        </>}
    </div>
  )
}

// One payout: its parcels with the order each belongs to, and how the money adds up
function PayoutModal({ payout, onClose }) {
  const [p, setP] = useState(null)
  const id = payout?.id
  useEffect(() => { setP(null); if (payout) getCourierPayout(payout.courier, payout.id).then(setP).catch((e) => toast.error(e.message)) }, [payout?.courier, payout?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!payout) return null
  const line = (label, v, strong, minus) => (
    <div className={`flex justify-between gap-3 py-1 ${strong ? 'border-t border-line pt-2 font-semibold text-ink' : 'text-ink-soft'}`}><span>{label}</span><span className="whitespace-nowrap tabular-nums">{minus && v ? '− ' : ''}{pkr2(v)}</span></div>
  )
  return (
    <Modal open onClose={onClose} size="xl" title={p ? `${p.courierName} Payout ${id}` : `Payout ${id}`} subtitle={p ? `${day(p.paidAt)}${p.bank ? ` · ${p.bank}` : ''}${p.status ? ` · ${p.status}` : ''}` : 'Loading…'}>
      {!p ? <div className="p-5"><SkeletonRows rows={4} /></div> : (
        <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0">
            {p.detailMissing ? (
              <p className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-200"><AlertTriangle size={16} className="mt-0.5 flex-shrink-0" />The courier's system can't open this early payout, so only its totals from the courier's export are kept. The parcel list is on the courier's portal.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr><th className="th">Parcel</th><th className="th">Type</th><th className="th">Order</th><th className="th text-right">Weight</th><th className="th text-right">Collected</th><th className="th text-right">Charges</th><th className="th text-right">GST</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {p.shipments.map((s, i) => (
                      <tr key={i}>
                        <td className="td whitespace-nowrap tabular-nums text-xs">{s.tracking}</td>
                        <td className="td"><span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${/deliver/i.test(s.type) ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300' : /return/i.test(s.type) ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300' : 'bg-subtle2 text-muted'}`}>{s.type === 'Arrival' ? 'Booking' : s.type}</span></td>
                        <td className="td">{s.order ? <Link to={`/orders/${s.order.id}`} className="font-semibold text-accent hover:underline">{s.order.orderNumber}</Link> : <span className="text-xs text-faint">{s.orderId || 'Not in the CRM'}</span>}{s.order && <p className="text-xs text-muted">{s.order.customer}</p>}</td>
                        <td className="td text-right tabular-nums">{s.weight != null ? `${s.weight} kg` : '—'}</td>
                        <td className="td text-right tabular-nums">{s.amount && /deliver/i.test(s.type) ? pkr(s.amount) : '—'}</td>
                        <td className="td text-right tabular-nums" title={[s.weightCharges && `weight ${s.weightCharges}`, s.fuel && `fuel ${s.fuel}`, s.faf && `FAF ${s.faf}`, s.cashHandling && `cash handling ${s.cashHandling}`, s.returnCharges && `return ${s.returnCharges}`].filter(Boolean).join(' · ')}>{pkr2(s.charges)}</td>
                        <td className="td text-right tabular-nums">{pkr2(s.gst)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-faint">"Booking" rows are the courier's charges for picking a parcel up; "Delivered" rows carry the cash collected and the cash handling fee. Hover a charge for its parts.</p>
              </div>
            )}
          </div>
          <div className="rounded-xl bg-subtle p-4 text-sm">
            {line('Collected from customers', p.collection, true)}
            {line(`${p.courierName} charges`, p.charges, false, true)}
            {line('GST on charges', p.gst, false, true)}
            {line('Income tax withheld (WHT 2%)', p.wht, false, true)}
            {line('COD sales tax (2%)', p.sst, false, true)}
            {line('Bank transfer fee (IBFT)', p.ibft, false, true)}
            {line(p.received ? 'Paid to the bank' : 'To be paid to the bank', p.payable, true)}
            {!p.received && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">{p.courierName} shows this payout as {p.status || 'not paid'}: worked out, but the money hasn't been sent yet. It counts as paid once {p.courierName} marks it Paid (checked each time the courier screens open).</p>}
            {p.received && p.courier === 'trax' && <PayoutBooks payout={p} />}
          </div>
        </div>
      )}
    </Modal>
  )
}

// The courier's export (Trax: the Sonic Excel): find the header row (Payment ID …) and read each payout's row. Pasted text (IDs, or the
// table copied from the portal) works the same way.
function readExportTable(aoa) {
  const norm = (c) => String(c ?? '').toLowerCase().replace(/[^a-z]/g, '')
  const h = aoa.findIndex((r) => r.some((c) => norm(c) === 'paymentid'))
  if (h < 0) return null
  const head = aoa[h].map(norm)
  const at = (name) => head.indexOf(name)
  const cols = { id: at('paymentid'), collection: at('totalamount'), charges: at('totalcharges'), gst: at('totalgst'), wht: at('totalwht'), sst: at('totalcodsst'),
    payable: at('totalpayable'), bank: at('bank'), status: at('status'), paidAt: at('donedatetime') }
  const rows = {}
  for (const r of aoa.slice(h + 1)) {
    const id = String(r[cols.id] ?? '').trim()
    if (!/^\d{4,10}$/.test(id)) continue
    rows[id] = Object.fromEntries(Object.entries(cols).filter(([k, i]) => k !== 'id' && i >= 0).map(([k, i]) => [k, r[i] == null ? '' : String(r[i])]))
  }
  return rows
}

function AddPayouts({ open, onClose, onDone }) {
  // Couriers whose payouts the CRM can fetch (switched on, connected)
  const [couriers, setCouriers] = useState([])
  const [courier, setCourier] = useState('')
  useEffect(() => { if (open) getCouriers().then((l) => { const ok = l.filter((c) => c.enabled && c.payouts); setCouriers(ok); setCourier((c) => c || ok.find((x) => x.isDefault)?.code || ok[0]?.code || '') }).catch(() => {}) }, [open])
  const courierName = couriers.find((c) => c.code === courier)?.name || 'the courier'
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(null)
  const [result, setResult] = useState(null)
  const input = useRef(null)
  useEffect(() => { if (open) { setText(''); setFile(null); setResult(null) } }, [open])

  const pick = async (f) => {
    if (!f) return
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: false })
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' })
      const rows = readExportTable(aoa)
      if (!rows || !Object.keys(rows).length) throw new Error('No "Payment ID" column in this file. Use the courier\'s payments export (Trax: Sonic › Finance › Payments › Excel).')
      setFile({ name: f.name, rows })
    } catch (e) { toast.error(e.message) }
  }

  const run = async () => {
    let rows = file?.rows || {}
    if (!file) {
      const table = readExportTable(text.split(/\r?\n/).map((l) => l.split('\t')))
      rows = table || Object.fromEntries([...text.matchAll(/\b\d{6,8}\b/g)].map((m) => [m[0], null]))
    }
    const ids = Object.keys(rows)
    if (!ids.length) return toast.error('No payment IDs found')
    const added = [], failed = []
    for (let i = 0; i < ids.length; i += 8) {
      setBusy(`Fetching ${Math.min(i + 8, ids.length)} of ${ids.length} from ${courierName}…`)
      const batch = ids.slice(i, i + 8)
      try {
        const r = await addCourierPayouts({ courier, ids: batch, rows: Object.fromEntries(batch.filter((id) => rows[id]).map((id) => [id, rows[id]])) })
        added.push(...r.added); failed.push(...r.failed)
      } catch (e) { failed.push(...batch.map((paymentId) => ({ paymentId, error: e.message }))) }
    }
    setBusy(null); setResult({ added, failed }); onDone()
  }

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} title="Add Past Payouts" subtitle={courier === 'trax' ? 'From the Sonic portal: Finance › Payments › Excel' : `From ${courierName}'s payments export`}
      footer={result ? <button className="btn-primary" onClick={onClose}>Done</button> : <>
        <button className="btn-secondary" onClick={onClose} disabled={!!busy}>Cancel</button>
        <button className="btn-primary" onClick={run} disabled={!!busy || !courier || (!file && !text.trim())}>{busy || `Fetch from ${courierName}`}</button>
      </>}>
      <div className="space-y-4 p-5 text-sm">
        {result ? (
          <div className="space-y-2">
            <p className="font-semibold text-emerald-700 dark:text-emerald-300">{result.added.length} payout{result.added.length === 1 ? '' : 's'} added or updated.</p>
            {result.failed.length > 0 && <div className="rounded-lg bg-rose-50 p-3 text-rose-700 dark:bg-rose-900/20 dark:text-rose-300">
              <p className="font-semibold">{result.failed.length} could not be fetched:</p>
              {result.failed.map((f) => <p key={f.paymentId} className="text-xs">{f.paymentId}: {f.error}</p>)}
            </div>}
          </div>
        ) : <>
          {couriers.length > 1 && (
            <label className="block text-xs font-semibold text-muted">Courier
              <select className="input mt-1" value={courier} onChange={(e) => setCourier(e.target.value)}>{couriers.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select>
            </label>
          )}
          {!couriers.length && <p className="rounded-lg bg-amber-50 p-3 text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">No switched-on courier can fetch payouts yet (Settings › Courier accounts).</p>}
          <button type="button" onClick={() => input.current?.click()} className="flex w-full flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-line p-5 text-center transition hover:border-accent/50 hover:bg-subtle">
            <Upload size={20} className="text-accent" />
            <span className="font-semibold text-ink">{file ? file.name : `Upload ${courierName}'s payments Excel file`}</span>
            <span className="text-xs text-muted">{file ? `${Object.keys(file.rows).length} payouts found` : 'The bank, status and totals in the file are kept with each payout'}</span>
          </button>
          <input ref={input} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          {!file && <>
            <p className="text-center text-xs text-faint">or paste payment IDs (or the table copied from the courier's portal)</p>
            <textarea className="input min-h-[96px] font-mono text-xs" placeholder={'1777890\n1776131\n…'} value={text} onChange={(e) => setText(e.target.value)} />
          </>}
          <p className="text-xs text-muted">Each payout is fetched from the courier with all its parcels and charges. Adding one again just refreshes it.</p>
        </>}
      </div>
    </Modal>
  )
}
