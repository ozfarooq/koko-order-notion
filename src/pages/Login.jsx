import { useEffect, useState } from 'react'
import { useNavigate, useLocation, Navigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Eye, EyeOff, ArrowRight, ArrowLeft, ClipboardList, Scissors, Truck, BookOpen, MailCheck, KeyRound } from 'lucide-react'
import { useAuth, homeFor } from '../auth/AuthContext'
import { getLookbook, forgotPassword, resetPassword, changePassword } from '../data/storage'
import { LOOKBOOK } from '../data/lookbook'
import { GalleryCanvas } from './login/GalleryCanvas'
import { ease } from '../ui/motion'

// What the CRM covers, on the dark tile under the form
const MODULES = [[ClipboardList, 'Orders'], [Scissors, 'Production'], [Truck, 'Couriers'], [BookOpen, 'Books']]

const TAGLINE = 'From the first cut to the final fitting, every Koko piece passes through here.'

// Text that comes into focus a letter or a word at a time (blur to sharp, a small rise)
function Reveal({ as = 'p', text, by = 'word', delay = 0, className = '' }) {
  const Tag = motion[as]
  const parts = by === 'letter' ? [...text] : text.split(/(\s+)/)
  const step = by === 'letter' ? 0.045 : 0.05
  return (
    <Tag className={className} aria-label={text} initial="hidden" animate="show"
      variants={{ hidden: {}, show: { transition: { staggerChildren: step, delayChildren: delay } } }}>
      {parts.map((t, i) => (/^\s+$/.test(t) ? <span key={i}>{' '}</span> : (
        <motion.span key={i} aria-hidden className="inline-block"
          variants={{ hidden: { opacity: 0, y: 8, filter: 'blur(8px)' }, show: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.7, ease } } }}>
          {t}
        </motion.span>
      )))}
    </Tag>
  )
}

// Opening sequence: logo, then the welcome, then each field, then the button
const seq = { hidden: {}, show: { transition: { staggerChildren: 0.09, delayChildren: 0.1 } } }
const rise = { hidden: { opacity: 0, y: 14 }, show: { opacity: 1, y: 0, transition: { duration: 0.6, ease } } }

function PasswordInput({ id, label, value, onChange, autoComplete, autoFocus }) {
  const [show, setShow] = useState(false)
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="relative">
        <input id={id} className="input h-12 rounded-xl pr-11" type={show ? 'text' : 'password'} autoComplete={autoComplete} autoFocus={autoFocus}
          value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-faint transition hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
    </div>
  )
}

const RULE = 'At least 10 characters, not a common password or your username.'

// The other states of the sign-in card: forgot password, link sent, first sign-in (choose your password), reset
function AccountForm({ mode, setMode, tempPassword, token, onPasswordSet, onSignOut }) {
  const [identifier, setIdentifier] = useState('')
  const [current, setCurrent] = useState(tempPassword || '')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const mismatch = confirm && next !== confirm

  const run = async (e, fn) => {
    e.preventDefault()
    if (mismatch) return
    setBusy(true)
    setError('')
    try { await fn() } catch (err) { setError(err.message || 'Something went wrong') } finally { setBusy(false) }
  }
  const back = <button type="button" onClick={() => setMode('signin')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline"><ArrowLeft size={14} />Back to sign-in</button>
  const err = error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">{error}</p>
  const title = (t, sub) => <div><h1 className="text-[2.1rem] leading-tight text-ink">{t}</h1>{sub && <p className="mt-2 text-sm text-muted">{sub}</p>}</div>
  const submit = (label, disabled) => (
    <button type="submit" disabled={busy || disabled} className="btn-primary h-12 w-full rounded-xl text-[15px]">
      {busy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}{label}
    </button>
  )

  if (mode === 'forgot') return (
    <form onSubmit={(e) => run(e, async () => { await forgotPassword(identifier); setMode('sent') })} className="glass w-full max-w-md space-y-5 p-6 sm:p-8">
      {title('Forgot password', "Enter your username or email. We'll email you a link to choose a new password.")}
      <div>
        <label className="label" htmlFor="identifier">Username or email</label>
        <input id="identifier" className="input h-12 rounded-xl" autoFocus autoCapitalize="none" autoComplete="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
      </div>
      {err}
      {submit('Email me a link', !identifier.trim())}
      {back}
    </form>
  )
  if (mode === 'sent') return (
    <div className="glass w-full max-w-md space-y-5 p-6 sm:p-8">
      <MailCheck size={28} className="text-accent" />
      {title('Check your email', 'If that login has an email address, a link to choose a new password is on its way. It works once, for an hour. Nothing there? Check spam, or ask the owner.')}
      {back}
    </div>
  )
  if (mode === 'set') return (
    <form onSubmit={(e) => run(e, async () => { await changePassword(current, next); await onPasswordSet() })} className="glass w-full max-w-md space-y-5 p-6 sm:p-8">
      <KeyRound size={28} className="text-accent" />
      {title('Choose your password', 'You signed in with a temporary password. Choose your own to continue.')}
      {!tempPassword && <PasswordInput id="current" label="Temporary password (from the email)" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />}
      <PasswordInput id="new" label="New password" value={next} onChange={setNext} autoComplete="new-password" autoFocus={!!tempPassword} />
      <div>
        <PasswordInput id="confirm" label="Type it again" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        <p className={`mt-1 text-[11px] ${mismatch ? 'text-rose-600' : 'text-faint'}`}>{mismatch ? "The two passwords don't match" : RULE}</p>
      </div>
      {err}
      {submit('Save and continue', !current || !next || !confirm)}
      <button type="button" onClick={onSignOut} className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline"><ArrowLeft size={14} />Sign out</button>
    </form>
  )
  if (mode === 'reset') return (
    <form onSubmit={(e) => run(e, async () => { await resetPassword(token, next); setMode('resetDone') })} className="glass w-full max-w-md space-y-5 p-6 sm:p-8">
      <KeyRound size={28} className="text-accent" />
      {title('Choose a new password', token ? null : 'This link is incomplete. Ask for a new one.')}
      <PasswordInput id="new" label="New password" value={next} onChange={setNext} autoComplete="new-password" autoFocus />
      <div>
        <PasswordInput id="confirm" label="Type it again" value={confirm} onChange={setConfirm} autoComplete="new-password" />
        <p className={`mt-1 text-[11px] ${mismatch ? 'text-rose-600' : 'text-faint'}`}>{mismatch ? "The two passwords don't match" : RULE}</p>
      </div>
      {err}
      {submit('Save password', !token || !next || !confirm)}
      <button type="button" onClick={() => setMode('forgot')} className="text-sm font-semibold text-accent hover:underline">Send a new link</button>
    </form>
  )
  // resetDone
  return (
    <div className="glass w-full max-w-md space-y-5 p-6 sm:p-8">
      <KeyRound size={28} className="text-accent" />
      {title('Password changed', 'Sign in with your new password. You were signed out on every other device.')}
      {back}
    </div>
  )
}

export default function Login() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, login, logout, refresh } = useAuth()
  // /reset-password?token=… opens on "choose a new password"
  const resetToken = location.pathname === '/reset-password' ? new URLSearchParams(location.search).get('token') || '' : null
  const [mode, setMode] = useState(resetToken !== null ? 'reset' : 'signin')   // signin | forgot | sent | set | reset | resetDone
  const [tempPassword, setTempPassword] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [pieces, setPieces] = useState(LOOKBOOK)   // replaced by the newest collections once loaded

  useEffect(() => { getLookbook().then((r) => { if (r?.length >= 6) setPieces(r) }).catch(() => {}) }, [])

  const handleSubmit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const u = await login(username, password)
      // A temporary password: choose their own before anything else opens
      if (u.mustChangePassword) { setTempPassword(password); setPassword(''); setMode('set'); setLoading(false); return }
      // Back to the page they were trying to open, unless their role can't use it
      const from = location.state?.from
      navigate(u.role !== 'reseller' && from && !['/login', '/'].includes(from) ? from : homeFor(u), { replace: true })
    } catch (err) {
      setError(err.message || 'Could not sign in')
      setLoading(false)
    }
  }

  const passwordSet = async () => { const u = await refresh(); navigate(homeFor(u), { replace: true }) }
  if (user && !user.mustChangePassword) return <Navigate to={homeFor(user)} replace />
  const current = user?.mustChangePassword ? 'set' : mode === 'set' ? 'signin' : mode

  return (
    <div className="grid min-h-[100dvh] grid-cols-[minmax(0,1fr)] bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      {/* Sign-in side */}
      <motion.div variants={seq} initial="hidden" animate="show" className="relative isolate flex min-w-0 flex-col overflow-hidden px-6 py-8 sm:px-10 lg:px-16 lg:py-10">
        {/* Two soft glows, wine and champagne, drifting slowly behind the form */}
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
          <span className="login-glow login-glow-a" />
          <span className="login-glow login-glow-b" />
          <span className="login-glow login-glow-c" />
        </div>
        <motion.div variants={rise} className="flex items-center gap-3">
          <img src="/brand/emblem.png" alt="" className="h-12 w-auto dark:hidden" />
          <img src="/brand/emblem-white.png" alt="" className="hidden h-12 w-auto opacity-90 dark:block" />
          <img src="/brand/wordmark.png" alt="Koko Atelier" className="h-8 w-auto dark:hidden" />
          <img src="/brand/wordmark-white.png" alt="" className="hidden h-8 w-auto opacity-90 dark:block" />
          <span className="rounded border border-line-strong px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.18em] text-muted">CRM</span>
        </motion.div>

        <motion.div variants={rise} className="mt-6 h-64 overflow-hidden rounded-2xl sm:h-80 lg:hidden"><GalleryCanvas items={pieces} compact /></motion.div>

        <div className="flex flex-1 flex-col justify-center gap-4 py-10">
          {current !== 'signin' ? <AccountForm mode={current} setMode={setMode} tempPassword={tempPassword} token={resetToken} onPasswordSet={passwordSet} onSignOut={async () => { await logout(); setTempPassword(''); setMode('signin') }} /> : (
          <form onSubmit={handleSubmit} className="glass w-full max-w-md space-y-5 p-6 sm:p-8">
            <div>
              <p className="eyebrow flex items-center gap-2.5 text-accent">
                <motion.span className="h-px bg-accent" initial={{ width: 0 }} animate={{ width: 22 }} transition={{ duration: 0.7, delay: 0.25, ease }} />
                <motion.span initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.6, delay: 0.35, ease }}>Sign-in</motion.span>
              </p>
              <Reveal as="h1" text="Welcome Back" by="letter" delay={0.45} className="mt-2 text-[2.1rem] leading-tight text-ink" />
              <Reveal as="p" text={TAGLINE} by="word" delay={0.95} className="mt-2 text-sm text-muted" />
            </div>

            <motion.div variants={rise}>
              <label className="label" htmlFor="username">Username</label>
              <input id="username" className="input h-12 rounded-xl" type="text" autoFocus autoComplete="username" autoCapitalize="none"
                value={username} onChange={(e) => setUsername(e.target.value)} />
            </motion.div>
            <motion.div variants={rise}>
              <label className="label" htmlFor="password">Password</label>
              <div className="relative">
                <input id="password" className="input h-12 rounded-xl pr-11" type={show ? 'text' : 'password'} autoComplete="current-password"
                  value={password} onChange={(e) => setPassword(e.target.value)} />
                <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-faint transition hover:text-ink" aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <button type="button" onClick={() => setMode('forgot')} className="mt-1.5 text-xs font-semibold text-accent hover:underline">Forgot password?</button>
            </motion.div>

            {error && (
              <motion.p initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: [0, -6, 6, -3, 0] }} transition={{ duration: 0.35 }}
                className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </motion.p>
            )}

            <motion.div variants={rise}>
              <button type="submit" disabled={loading || !username || !password} className="btn-primary btn-shine group h-12 w-full rounded-xl text-[15px]">
                {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : null}
                {loading ? 'Signing in…' : 'Sign in'}
                {!loading && <ArrowRight size={16} className="transition-transform duration-300 group-hover:translate-x-1" />}
              </button>
            </motion.div>
          </form>
          )}
          {/* The dark tile: what's inside */}
          <motion.div variants={rise} className="tile-ink hidden w-full max-w-md items-center justify-between gap-2 px-5 py-4 sm:flex">
            {MODULES.map(([Icon, label], i) => (
              <motion.span key={label} className="flex flex-col items-center gap-1.5 text-[11px] font-medium text-[#F4EFF2]/70"
                initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 1.2 + i * 0.08, ease }}>
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.08] text-gold-300 ring-1 ring-white/10"><Icon size={16} /></span>
                {label}
              </motion.span>
            ))}
          </motion.div>
        </div>

        <motion.p variants={rise} className="text-xs text-faint">Koko Atelier CRM © {new Date().getFullYear()}</motion.p>
      </motion.div>

      {/* Lookbook canvas (desktop) */}
      <div className="hidden p-4 pl-0 lg:block">
        <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.9, ease }}
          className="relative h-full overflow-hidden rounded-[28px] bg-sidebar shadow-lift">
          <GalleryCanvas items={pieces} />
          {/* A glass caption over the lookbook */}
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 1, ease }}
            className="pointer-events-none absolute bottom-5 left-5 rounded-2xl border border-white/15 bg-[#1C1A1F]/45 px-4 py-3 text-[#F4EFF2] backdrop-blur-xl">
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-gold-300">The Atelier</p>
            <p className="mt-0.5 text-sm font-medium">Every piece, from the first cut to the final fitting</p>
          </motion.div>
        </motion.div>
      </div>
    </div>
  )
}
