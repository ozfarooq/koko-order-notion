import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Store, Save } from 'lucide-react'
import { getStudioDetails, saveStudioDetails } from '../data/storage'
import { PageHeader, Field, Skeleton } from '../ui/kit'

// Settings › Studio details: where customers collect their orders, used in the "ready for pickup" WhatsApp message
export default function StudioDetails() {
  const [d, setD] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => { getStudioDetails().then(setD).catch((e) => toast.error(e.message)) }, [])
  const save = async () => {
    setSaving(true)
    try { setD(await saveStudioDetails(d)); toast.success('Studio details saved') } catch (e) { toast.error(e.message) } finally { setSaving(false) }
  }
  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader title="Studio details" icon={Store} subtitle="Where customers collect their orders. The 'ready for pickup' WhatsApp message shows this." />
      {!d ? <Skeleton className="h-64" /> : (
        <section className="card space-y-4 p-5">
          <Field label="Studio address" hint="As customers should read it, with a landmark if it helps">
            <textarea className="input" rows={4} value={d.address} onChange={(e) => setD({ ...d, address: e.target.value })} placeholder="House, street, area, city" />
          </Field>
          <Field label="Pickup timings" hint="Days and hours the studio is open for pickups">
            <input className="input" value={d.timings} onChange={(e) => setD({ ...d, timings: e.target.value })} placeholder="e.g. Monday to Saturday, 12 pm to 7 pm" />
          </Field>
          {!d.address && <p className="rounded-lg bg-subtle p-3 text-xs text-muted">Until an address is saved, the message asks the customer to message the studio to arrange a time.</p>}
          <div className="flex justify-end"><button className="btn-primary" onClick={save} disabled={saving}><Save size={15} />{saving ? 'Saving…' : 'Save'}</button></div>
        </section>
      )}
    </div>
  )
}
