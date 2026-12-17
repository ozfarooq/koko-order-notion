import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { Bell, Wallet, Truck, AlertTriangle, Undo2, Globe, MessageCircle, Clock, Inbox, RefreshCw, CheckCheck } from 'lucide-react'
import { getNotifications, markNotificationsSeen, checkNotifications } from '../data/storage'
import { ease } from '../ui/motion'

// The bell at the top right: what needs doing, and what has happened (lib/notifications.js). The couriers and
// the website are asked once per sign-in and then every 5 hours while the CRM is open.
export const BELL_CHECKED_KEY = 'koko-bell-checked'   // cleared at sign-out, so the next sign-in asks again
const ICONS = { payout: Wallet, delivered: Truck, delivery_problem: AlertTriangle, returned: Undo2, website_order: Globe,
  website: Globe, messages: MessageCircle, stuck: Clock, payout_problem: AlertTriangle, inbox: Inbox }
const TONE = { delivery_problem: 'text-amber-600', payout_problem: 'text-red-600', stuck: 'text-amber-600', returned: 'text-amber-600', payout: 'text-emerald-600' }

function ago(at) {
  const m = Math.round((Date.now() - new Date(at)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : `${d} days ago`
}

function Item({ item, onGo }) {
  const Icon = ICONS[item.kind] || Bell
  const body = (
    <>
      <Icon size={16} className={`mt-0.5 flex-shrink-0 ${TONE[item.kind] || 'text-accent'}`} />
      <span className="min-w-0 flex-1">
        <span className={`block text-sm ${item.unread ? 'font-semibold text-ink' : 'text-ink-soft'}`}>{item.title}</span>
        {item.detail && <span className="block truncate text-xs text-muted">{item.detail}</span>}
        {item.at && <span className="block text-[11px] text-faint">{ago(item.at)}</span>}
      </span>
      {item.unread && <span className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full bg-accent" />}
    </>
  )
  const cls = 'flex items-start gap-3 rounded-lg px-3 py-2 transition hover:bg-subtle'
  return item.link ? <Link to={item.link} onClick={onGo} className={cls}>{body}</Link> : <div className={cls}>{body}</div>
}

export default function NotificationBell() {
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const busy = useRef(false)

  const load = useCallback(() => getNotifications().then(setData).catch(() => {}), [])
  const check = useCallback(async (force) => {
    if (busy.current) return
    busy.current = true; setChecking(true)
    try { await checkNotifications(force) } catch { /* the bell still shows what it has */ }
    busy.current = false; setChecking(false)
    load()
  }, [load])

  // On opening the CRM: a fresh sign-in asks the couriers and the website straight away; otherwise only when
  // the last check is 5 hours old. Read again every 10 minutes.
  useEffect(() => {
    let first = true
    const tick = async () => {
      const d = await getNotifications().catch(() => null)
      if (d) setData(d)
      let signedIn = false
      try { signedIn = first && !sessionStorage.getItem(BELL_CHECKED_KEY); sessionStorage.setItem(BELL_CHECKED_KEY, '1') } catch { /* private mode */ }
      first = false
      if (signedIn) check(true)
      else if (d?.checkDue) check(false)
    }
    tick()
    const t = setInterval(tick, 10 * 60e3)
    return () => clearInterval(t)
  }, [check])

  const close = () => {
    setOpen(false)
    if (data?.unread) markNotificationsSeen().then(load).catch(() => {})
  }
  const toggle = () => { if (open) close(); else { setOpen(true); load() } }

  const todos = data?.todos || [], events = data?.events || []
  const count = (data?.unread || 0) + todos.length

  return (
    <div className="relative">
      <button onClick={toggle} className="btn-icon relative" title="Notifications" aria-label={`Notifications${count ? `: ${count}` : ''}`} aria-expanded={open}>
        <Bell size={17} />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[18px] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[18px] text-white">
            {count > 99 ? '99+' : count}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <>
            <div className="fixed inset-0 z-40" onClick={close} />
            <motion.div
              initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.18, ease }}
              className="absolute right-0 top-full z-50 mt-2 flex max-h-[75vh] w-[23rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-lift"
            >
              <div className="flex items-center justify-between border-b border-line px-4 py-3">
                <p className="font-semibold text-ink">Notifications</p>
                {data?.unread > 0 && (
                  <button onClick={() => markNotificationsSeen().then(load)} className="flex items-center gap-1 text-xs font-semibold text-accent hover:underline">
                    <CheckCheck size={14} /> Mark all read
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto p-2">
                {!data && <p className="px-3 py-6 text-center text-sm text-muted">Loading…</p>}
                {todos.length > 0 && (
                  <>
                    <p className="px-3 pb-1 pt-2 font-label text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">To do</p>
                    {todos.map((t, i) => <Item key={`t${i}`} item={t} onGo={close} />)}
                  </>
                )}
                {events.length > 0 && (
                  <>
                    <p className="px-3 pb-1 pt-3 font-label text-[10px] font-semibold uppercase tracking-[0.2em] text-faint">Recent</p>
                    {events.map((e) => <Item key={e.id} item={e} onGo={close} />)}
                  </>
                )}
                {data && !todos.length && !events.length && <p className="px-3 py-8 text-center text-sm text-muted">All caught up</p>}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-[11px] text-muted">
                <span>{checking ? 'Checking couriers and the website…' : data?.lastCheck ? `Couriers and website checked ${ago(data.lastCheck)}` : 'Not checked yet'}</span>
                <button onClick={() => check(true)} disabled={checking} className="flex items-center gap-1 font-semibold text-accent hover:underline disabled:opacity-50">
                  <RefreshCw size={12} className={checking ? 'animate-spin' : ''} /> Check now
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  )
}
