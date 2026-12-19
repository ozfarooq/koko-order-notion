import { useEffect, useMemo, useState } from 'react'
import { Outlet, NavLink, useNavigate, useLocation, Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import {
  LogOut, KeyRound, Search, Sun, Moon, ChevronsLeft, ChevronsRight, ChevronDown, Menu, ClipboardList, Kanban, Store, X, LayoutDashboard, PlusCircle,
} from 'lucide-react'
import { useAuth, homeFor } from '../auth/AuthContext'
import { getResellers, RESELLERS_CHANGED, getMessagesCount } from '../data/storage'
import { buildNav, flattenNav, NAV_OPEN_KEY } from '../app/nav'
import CommandPalette from '../app/CommandPalette'
import ChangePasswordModal from './ChangePasswordModal'
import NotificationBell from './NotificationBell'
import { useTheme } from '../ui/theme'
import { ease } from '../ui/motion'
import { titleCase } from '../ui/text'

const ROLE_LABELS = { owner: 'Owner', manager: 'Manager', staff: 'Staff', reseller: 'Reseller', finance: 'Finance Manager' }
const COLLAPSE_KEY = 'koko-sidebar-collapsed'
const readCollapsed = () => { try { return localStorage.getItem(COLLAPSE_KEY) === '1' } catch { return false } }

function Logo({ collapsed }) {
  return (
    <Link to="/" className="flex items-center gap-3 px-1">
      <img src="/brand/emblem.png" alt={collapsed ? 'Koko Atelier' : ''} className="h-10 w-auto flex-shrink-0 dark:hidden" />
      <img src="/brand/emblem-white.png" alt="" className="hidden h-10 w-auto flex-shrink-0 opacity-90 dark:block" />
      {!collapsed && <>
        <img src="/brand/wordmark.png" alt="Koko Atelier" className="h-7 w-auto dark:hidden" />
        <img src="/brand/wordmark-white.png" alt="" className="hidden h-7 w-auto opacity-90 dark:block" />
        <span className="rounded border border-line-strong px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.18em] text-muted">CRM</span>
      </>}
    </Link>
  )
}

function SideLink({ item, collapsed, nested }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.end}
      title={collapsed ? titleCase(item.label) : undefined}
      className={({ isActive }) =>
        `group relative flex items-center gap-3 rounded-lg ${nested ? 'py-1.5 pl-3 text-[13px]' : 'py-2 pl-3 text-sm'} pr-3 font-medium transition
         ${isActive ? 'text-[#F4EFF2]' : 'text-[#F4EFF2]/55 hover:bg-white/5 hover:text-[#F4EFF2]'}`
      }
    >
      {({ isActive }) => (
        <>
          {/* The highlight glides from the last page's item to this one */}
          {isActive && (
            <motion.span layoutId="nav-active" transition={{ type: 'spring', stiffness: 420, damping: 36 }}
              className="absolute inset-0 rounded-lg bg-gradient-to-r from-plum-500/45 via-plum-900 to-plum-900 shadow-[0_6px_20px_-8px_rgba(123,45,69,0.8)] ring-1 ring-white/[0.07]">
              <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-gold-400" />
            </motion.span>
          )}
          <Icon size={nested ? 15 : 17} className={`relative ${isActive ? 'text-gold-400' : ''}`} />
          {!collapsed && <span className="relative flex-1 truncate">{titleCase(item.label)}</span>}
          {!collapsed && item.count > 0 && <span className="relative text-[11px] tabular-nums text-[#F4EFF2]/45">{item.count}</span>}
          {item.badge > 0 && (collapsed
            ? <span className="absolute right-1.5 top-1 h-2 w-2 rounded-full bg-gold-400" />
            : <span className="relative rounded-full bg-gold-400/90 px-1.5 text-[10px] font-bold text-plum-950">{item.badge}</span>)}
        </>
      )}
    </NavLink>
  )
}

const OPEN_KEY = NAV_OPEN_KEY
// The one open section, remembered while working (cleared at sign-in, so a session starts folded)
const readOpen = () => { try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) || 'null'); return typeof v === 'string' ? v : null } catch { return null } }
const onPage = (i, pathname) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`))
const inSection = (s, pathname) => (s.base && (pathname === s.base || pathname.startsWith(`${s.base}/`))) || s.items.some((i) => onPage(i, pathname))
// What is waiting inside a section, shown on its heading while it is folded
const waiting = (s) => s.items.reduce((n, i) => n + (!i.hidden && i.badge > 0 ? i.badge : 0), 0)

// One section open at a time: opening one folds the others; the section holding the current page opens by itself
function useOpenSection(sections, pathname) {
  const [open, setOpen] = useState(readOpen)
  useEffect(() => {
    const here = sections.find((s) => !s.root && inSection(s, pathname))
    if (here) setOpen(here.title)
  }, [pathname, sections.length]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem(OPEN_KEY, JSON.stringify(open)) } catch { /* ignore */ } }, [open])
  return [open, (title) => setOpen((o) => (o === title ? null : title))]
}

// The menu's sections. A filter (the search box above the menu) shows only matching items, with their sections open.
function NavSections({ sections, collapsed, pathname, filter = '', open, toggle }) {
  const q = filter.trim().toLowerCase()
  const match = (label) => !q || label.toLowerCase().includes(q)
  const shown = sections.map((s) => ({ ...s, items: s.items.filter((i) => !i.hidden && (match(i.label) || match(s.title))) })).filter((s) => s.items.length)
  if (q && !shown.length) return <p className="px-3 py-4 text-xs text-[#8F8894]">Nothing in the menu matches. Press Enter to search orders and customers.</p>

  return shown.map((s) => {
    const key = s.title || s.items.map((i) => i.to).join()
    if (s.root) return <div key={key} className="space-y-0.5 pt-2">{s.items.map((i) => <SideLink key={i.to} item={i} collapsed={collapsed} />)}</div>
    const isOpen = collapsed || !!q || open === s.title
    const count = waiting(s)
    const body = s.items.map((i, n) => (
      <div key={i.to}>
        {/* Small headings inside a long section (Finance) */}
        {!collapsed && i.group && i.group !== s.items[n - 1]?.group && (
          <p className="px-3 pb-0.5 pt-2.5 text-[10.5px] font-medium text-[#F4EFF2]/40 first:pt-1">{i.group}</p>
        )}
        <SideLink item={i} collapsed={collapsed} />
      </div>
    ))
    return (
      <div key={key} className="space-y-0.5">
        {collapsed ? <div className="mx-3 my-3 h-px bg-white/10" /> : (
          <button onClick={() => toggle(s.title)} aria-expanded={isOpen}
            className={`group flex w-full items-center gap-2 rounded-md px-3 pb-1 pt-4 text-left font-label text-[10px] font-semibold uppercase tracking-[0.22em] transition ${isOpen ? 'text-[#F4EFF2]' : 'text-[#8F8894] hover:text-[#F4EFF2]'}`}>
            <span className="flex-1">{s.title}</span>
            {!isOpen && count > 0 && <span className="rounded-full bg-gold-400/90 px-1.5 py-px font-sans text-[10px] font-bold normal-case tracking-normal text-plum-950">{count}</span>}
            <ChevronDown size={13} className={`transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        )}
        {collapsed ? body : (
          <AnimatePresence initial={false}>
            {isOpen && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22, ease }} className="space-y-0.5 overflow-hidden">
                {body}
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>
    )
  })
}

// The day's main action, above the menu
function NewOrderButton({ collapsed }) {
  return (
    <Link to="/orders/new" title={collapsed ? 'New order' : undefined} aria-label="New order"
      className={`btn-primary mt-3 w-full ${collapsed ? '!px-0' : ''}`}>
      <PlusCircle size={16} />{!collapsed && 'New order'}
    </Link>
  )
}

// The search box above the menu: filters the menu; Enter opens the first match (or the full search)
function MenuSearch({ value, onChange, onEnter, onFull, collapsed }) {
  if (collapsed) return (
    <button onClick={onFull} title="Search (Ctrl K)" className="mt-3 flex w-full items-center justify-center rounded-lg py-2 text-[#F4EFF2]/55 transition hover:bg-white/5 hover:text-[#F4EFF2]"><Search size={17} /></button>
  )
  return (
    <div className="relative mt-3">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#8F8894]" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Find in menu…" aria-label="Find in menu"
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter() } if (e.key === 'Escape') onChange('') }}
        className="h-9 w-full rounded-lg border border-white/10 bg-white/5 pl-8 pr-14 text-sm text-[#F4EFF2] placeholder:text-[#8F8894] focus:border-white/25 focus:outline-none" />
      {value ? <button onClick={() => onChange('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#8F8894] hover:text-white" aria-label="Clear"><X size={13} /></button>
        : <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-white/15 px-1 text-[10px] text-[#8F8894]">Ctrl K</kbd>}
    </div>
  )
}

export default function Layout() {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { user, logout, can } = useAuth()
  const { theme, toggle } = useTheme()
  const [resellers, setResellers] = useState([])
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const [menuFilter, setMenuFilter] = useState('')

  useEffect(() => {
    if (!can('fc:read')) return
    const load = () => getResellers().then(setResellers).catch(() => {})
    load()
    window.addEventListener(RESELLERS_CHANGED, load)
    return () => window.removeEventListener(RESELLERS_CHANGED, load)
  }, [user]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { try { localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0') } catch { /* ignore */ } }, [collapsed])
  useEffect(() => { setMoreOpen(false); setMenuFilter('') }, [pathname])

  // Customer messages waiting to go: the count beside the menu item, refreshed on every page change
  const [messages, setMessages] = useState(0)
  useEffect(() => {
    if (!can('orders:read') || user?.role === 'reseller') return
    const load = () => getMessagesCount().then((r) => setMessages(r.count || 0)).catch(() => {})
    load()
    window.addEventListener('koko:messages', load)
    return () => window.removeEventListener('koko:messages', load)
  }, [user, pathname]) // eslint-disable-line react-hooks/exhaustive-deps
  const sections = useMemo(() => buildNav({ can, user, resellers, messages }), [user, resellers, messages]) // eslint-disable-line react-hooks/exhaustive-deps
  const destinations = useMemo(() => flattenNav(sections), [sections])
  const mainSections = sections.filter((s) => !s.footer), footSections = sections.filter((s) => s.footer)
  const [openSection, toggleSection] = useOpenSection(sections, pathname)
  const canCreate = user?.role !== 'reseller' && can('orders:write')
  const isReseller = user?.role === 'reseller'
  // Enter in the menu search: the first matching screen, or the full search when nothing in the menu matches
  const menuEnter = () => {
    const q = menuFilter.trim().toLowerCase()
    if (!q) return
    const hit = destinations.find((d) => d.label.toLowerCase().includes(q))
    if (hit) navigate(hit.to)
    else { setPaletteOpen(true); setMenuFilter('') }
  }

  // Phone bottom tabs: the most-used destinations for this role
  const tabs = isReseller
    ? [{ to: homeFor(user, resellers), label: 'Dashboard', icon: Store, end: true }, { to: `/resellers/${user.resellerId}/stock`, label: 'My Stock', icon: ClipboardList }]
    : [
        can('orders:read') && { to: '/dashboard', label: 'Home', icon: LayoutDashboard },
        can('orders:read') && { to: '/orders', label: 'Orders', icon: ClipboardList, end: true },
        can('orders:read') && { to: '/kanban', label: 'Board', icon: Kanban },
        can('fc:read') && resellers[0] && { to: `/resellers/${resellers[0].id}/stock`, label: 'Resellers', icon: Store },
      ].filter(Boolean)

  const handleLogout = async () => { await logout(); navigate('/login', { replace: true }) }

  const UserBlock = ({ compact }) => (
    <div className="space-y-0.5">
      {!compact && (
        <div className="px-3 pb-2">
          <p className="truncate text-sm font-semibold text-[#F4EFF2]">{user?.name}</p>
          <p className="font-label text-[10px] uppercase tracking-[0.2em] text-[#8F8894]">{ROLE_LABELS[user?.role]}</p>
        </div>
      )}
      <button onClick={() => setChangingPassword(true)} title="Change password" className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/55 transition hover:bg-white/5 hover:text-white">
        <KeyRound size={16} />{!compact && 'Change password'}
      </button>
      <button onClick={handleLogout} title="Log out" className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/55 transition hover:bg-white/5 hover:text-white">
        <LogOut size={16} />{!compact && 'Log out'}
      </button>
    </div>
  )

  return (
    <div className="flex h-[100dvh] overflow-hidden bg-canvas print:block print:h-auto print:overflow-visible print:bg-white">
      {/* ── Desktop sidebar ── */}
      <motion.aside
        animate={{ width: collapsed ? 76 : 256 }} transition={{ duration: 0.3, ease }}
        className="relative hidden flex-shrink-0 flex-col bg-sidebar text-[#F4EFF2] md:flex print:!hidden"
      >
        <div className={`relative flex h-16 flex-shrink-0 items-center border-b border-line bg-white dark:bg-surface ${collapsed ? 'justify-center px-2' : 'px-4'}`}>
          <Logo collapsed={collapsed} />
        </div>
        <div className="relative px-3">
          <MenuSearch value={menuFilter} onChange={setMenuFilter} onEnter={menuEnter} onFull={() => setPaletteOpen(true)} collapsed={collapsed} />
          {canCreate && <NewOrderButton collapsed={collapsed} />}
        </div>
        <nav className="relative flex flex-1 flex-col overflow-y-auto overflow-x-hidden px-3 pb-3">
          <div className="space-y-1">
            <NavSections sections={mainSections} collapsed={collapsed} pathname={pathname} filter={menuFilter} open={openSection} toggle={toggleSection} />
          </div>
          {/* Settings and help at the foot of the menu */}
          {footSections.length > 0 && (
            <div className="mt-auto space-y-1 pt-4">
              <div className="mx-3 h-px bg-white/10" />
              <NavSections sections={footSections} collapsed={collapsed} pathname={pathname} filter={menuFilter} open={openSection} toggle={toggleSection} />
            </div>
          )}
        </nav>
        <div className="relative border-t border-white/10 px-3 py-3">
          <UserBlock compact={collapsed} />
          <button
            onClick={() => setCollapsed((c) => !c)}
            className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-xs text-white/40 transition hover:bg-white/5 hover:text-white"
            title={collapsed ? 'Expand menu' : 'Collapse menu'}
          >
            {collapsed ? <ChevronsRight size={16} /> : <><ChevronsLeft size={16} /> Collapse</>}
          </button>
        </div>
      </motion.aside>

      {/* ── Main column ── */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Soft wine and champagne glows behind every page */}
        <div aria-hidden className="ambient print:hidden"><span className="a" /><span className="b" /></div>
        {/* Top bar */}
        <header className="relative z-30 flex h-14 flex-shrink-0 items-center gap-2 print:hidden border-b border-line bg-surface/80 px-3 backdrop-blur md:h-16 md:px-6">
          <div className="flex items-center gap-2 md:hidden">
            <img src="/brand/emblem.png" alt="" className="h-9 w-auto dark:hidden" />
            <img src="/brand/emblem-white.png" alt="" className="hidden h-9 w-auto dark:block" />
            <img src="/brand/wordmark.png" alt="Koko Atelier" className="h-6 w-auto dark:invert" />
            <span className="rounded border border-line-strong px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.18em] text-muted">CRM</span>
          </div>
          <button
            onClick={() => setPaletteOpen(true)}
            className="ml-auto flex h-9 items-center gap-2 rounded-lg border border-line bg-subtle/60 px-3 text-sm text-faint transition hover:border-line-strong hover:text-muted md:ml-0 md:w-80"
          >
            <Search size={15} />
            <span className="hidden md:inline">Search orders, customers…</span>
            <kbd className="ml-auto hidden rounded border border-line bg-surface px-1.5 text-[10px] text-faint md:block">Ctrl K</kbd>
          </button>
          <div className="ml-auto hidden items-center gap-3 md:flex">
            {isReseller && <span className="text-sm text-muted">{user?.resellerName}</span>}
          </div>
          {!isReseller && (can('orders:read') || can('finance:read')) && <NotificationBell />}
          <button onClick={toggle} className="btn-icon" title={theme === 'dark' ? 'Light mode' : 'Dark mode'} aria-label="Toggle theme">
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={theme} initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }} transition={{ duration: 0.2 }}>
                {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
              </motion.span>
            </AnimatePresence>
          </button>
        </header>

        <main className="relative z-10 flex-1 overflow-y-auto pb-20 md:pb-0 print:overflow-visible print:pb-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={pathname}
              initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
              transition={{ duration: 0.26, ease }}
              className="h-full"
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* ── Phone bottom tabs ── */}
      <nav data-mobile-tabs className="print:hidden fixed inset-x-0 bottom-0 z-40 flex border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? 'text-accent' : 'text-faint'}`}>
            <t.icon size={20} />{t.label}
          </NavLink>
        ))}
        <button onClick={() => setMoreOpen(true)} className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-faint">
          <Menu size={20} />More
        </button>
      </nav>

      {/* ── Phone "More" sheet: the full menu ── */}
      <AnimatePresence>
        {moreOpen && (
          <motion.div className="fixed inset-0 z-50 bg-plum-950/50 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMoreOpen(false)}>
            <motion.div
              className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-sidebar px-3 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 text-[#F4EFF2]"
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ duration: 0.3, ease }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/20" />
              <div className="-mx-3 mb-2 flex h-16 items-center justify-between border-b border-line bg-white px-4 dark:bg-surface">
                <Logo />
                <button className="rounded-lg p-2 text-[#8F8894]" onClick={() => setMoreOpen(false)}><X size={18} /></button>
              </div>
              <MenuSearch value={menuFilter} onChange={setMenuFilter} onEnter={menuEnter} onFull={() => setPaletteOpen(true)} />
              {canCreate && <NewOrderButton />}
              <NavSections sections={mainSections} pathname={pathname} filter={menuFilter} open={openSection} toggle={toggleSection} />
              {footSections.length > 0 && <div className="mt-4 border-t border-white/10"><NavSections sections={footSections} pathname={pathname} filter={menuFilter} open={openSection} toggle={toggleSection} /></div>}
              <div className="mt-4 border-t border-white/10 pt-3"><UserBlock /></div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <CommandPalette open={paletteOpen} setOpen={setPaletteOpen} destinations={destinations} />
      {changingPassword && <ChangePasswordModal onClose={() => setChangingPassword(false)} />}
    </div>
  )
}
