import { NavLink, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useAuth } from '../auth/AuthContext'
import { resellerPages } from '../app/nav'

// A reseller's pages as tabs above each of its screens: the menu lists one line per reseller, and these tabs
// move between its dashboard, stock, handovers, statements, reports, help and settings. Staff only; a reseller's
// own login has its pages in the menu.
export default function ResellerTabs() {
  const { resellerId } = useParams()
  const { user, can } = useAuth()
  if (!resellerId || user?.role === 'reseller') return null
  const pages = resellerPages({ id: resellerId }, { can })
  return (
    <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 lg:px-8 print:hidden">
      <nav aria-label="Reseller pages" className="no-scrollbar flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1 shadow-sm">
        {pages.map((p) => (
          <NavLink key={p.to} to={p.to} end={p.end}
            className={({ isActive }) => `relative flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${isActive ? 'text-white' : 'text-muted hover:bg-subtle hover:text-ink'}`}>
            {({ isActive }) => (
              <>
                {isActive && <motion.span layoutId="reseller-tab" className="absolute inset-0 rounded-lg bg-plum-500 shadow-sm" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                <p.icon size={13} className="relative" />
                <span className="relative">{p.label.replace(/^Reseller help$/, 'Help')}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
