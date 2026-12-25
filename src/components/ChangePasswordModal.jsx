import { useState } from 'react'
import { X, KeyRound } from 'lucide-react'
import { changePassword, signOutOtherDevices } from '../data/storage'
import { Portal } from '../ui/kit'

export default function ChangePasswordModal({ onClose }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const [others, setOthers] = useState(null)

  const mismatch = confirm && next !== confirm
  const signOutOthers = async () => {
    try { const r = await signOutOtherDevices(); setOthers(r.signedOut) } catch (err) { setError(err.message) }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (mismatch) return
    setSaving(true)
    setError(null)
    try {
      await changePassword(current, next)
      setDone(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Portal><div className="fixed inset-0 z-50 flex justify-center overflow-y-auto overscroll-contain bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" onMouseDown={onClose}>
      <form className="card m-auto w-full max-w-sm p-6 space-y-4" onMouseDown={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink"><KeyRound size={18} /> Change password</h2>
          <button type="button" className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-subtle2" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {done ? (
          <>
            <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">Your password has been changed. Any other phone or computer signed in as you has been signed out.</p>
            <button type="button" className="btn-primary w-full justify-center" onClick={onClose}>Done</button>
          </>
        ) : (
          <>
            <div>
              <label className="label">Current password</label>
              <input className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
            </div>
            <div>
              <label className="label">New password</label>
              <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
              <p className="mt-1 text-[11px] text-faint">At least 10 characters. A short phrase works well, e.g. three words with a number.</p>
            </div>
            <div>
              <label className="label">Confirm new password</label>
              <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              {mismatch && <p className="mt-1 text-xs text-red-600">Passwords don't match</p>}
            </div>
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
            <button type="submit" className="btn-primary w-full justify-center" disabled={saving || !current || !next || mismatch}>
              {saving ? 'Saving…' : 'Change password'}
            </button>
            <div className="border-t border-line pt-3 text-center">
              {others == null
                ? <button type="button" className="text-xs font-semibold text-accent hover:underline" onClick={signOutOthers}>Sign out my other devices</button>
                : <p className="text-xs text-muted">{others ? `Signed out ${others} other device${others === 1 ? '' : 's'}.` : 'No other devices were signed in.'}</p>}
            </div>
          </>
        )}
      </form>
    </div></Portal>
  )
}
