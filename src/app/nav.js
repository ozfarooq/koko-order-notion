import {
  LayoutDashboard, ClipboardList, Kanban, PlusCircle, Users, Store, FileText, Images, Contact, Shirt,
  Truck, ReceiptText, Settings, Building2, Boxes, HelpCircle, BookOpen, Settings2, BarChart3, Library, Receipt, ShoppingBasket, HandCoins, UserCog, Inbox, Banknote, Target, Cpu, Workflow, Palette, Database, Map, Landmark, Calculator, CalendarCheck, Scale,
  ShoppingBag, Scissors, Wallet, MessageCircle, Tags, Megaphone, Package, Handshake, Coins, PieChart, LifeBuoy,
} from 'lucide-react'

// Screens switched on as each phase ships
// finance: on everywhere (only owners and the Finance Manager role ever see it); VITE_FINANCE=0 switches it off
export const FEATURES = { dashboard: true, customers: true, catalogue: true, inventory: true, finance: import.meta.env.VITE_FINANCE !== '0' }

// Report groups (match the groups in lib/reports.js, and the permissions their reports need)
export const REPORT_GROUPS = [
  { slug: 'sales', name: 'Sales', icon: ShoppingBag, perms: ['dashboard:money'] },
  { slug: 'orders', name: 'Orders and production', icon: Scissors, perms: ['orders:read'] },
  { slug: 'payments', name: 'Payments', icon: Wallet, perms: ['dashboard:money'] },
  { slug: 'finance', name: 'Finance', icon: Landmark, perms: ['finance:read'] },
  { slug: 'resellers', name: 'Resellers', icon: Store, perms: ['fc:money'] },
  { slug: 'customers', name: 'Customers', icon: Users, perms: ['dashboard:money'] },
  { slug: 'inventory', name: 'Inventory', icon: Boxes, perms: ['inventory:read', 'finance:read'] },
]

// Which menu section is open (remembered while working; cleared at sign-in and sign-out, so every session
// starts with the menu folded)
export const NAV_OPEN_KEY = 'koko-nav-open'
export const resetNavOpen = () => { try { localStorage.removeItem(NAV_OPEN_KEY) } catch { /* private mode */ } }

// One navigation model, used by the sidebar, the phone "More" sheet and the command palette.
// Ordered by how often each screen is used: the daily screens stand at the top with no heading, the sections
// below fold open one at a time, and Settings and Help sit at the foot (footer: true). Items marked hidden are
// found by the command palette but not listed in the menu (a reseller's own pages, reached by its tabs).
// Items are filtered by permission; the reseller lines come from the resellers in the database.
export function buildNav({ can, user, resellers = [], messages = 0 }) {
  const sections = []
  const isReseller = user?.role === 'reseller'
  const keep = (items) => items.filter((i) => i.when !== false)

  // A reseller's own login: its store's pages, nothing else
  if (isReseller) {
    const r = resellers[0]
    if (r) sections.push({ title: '', root: true, items: resellerPages(r, { can, isReseller }) })
    return sections
  }

  // Every day: the board of work, no heading to open
  if (can('orders:read')) {
    sections.push({ title: '', root: true, items: keep([
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, when: FEATURES.dashboard },
      { to: '/orders', label: 'Orders', icon: ClipboardList, end: true },
      { to: '/kanban', label: 'Status Board', icon: Kanban },
      { to: '/messages', label: 'Messages', icon: MessageCircle, badge: messages },
      // The blue button above the menu; listed here for the command palette
      { to: '/orders/new', label: 'New Order', icon: PlusCircle, hidden: true, when: can('orders:write') },
    ]) })
  }

  const products = keep([
    { to: '/customers', label: 'Customers', icon: Contact, when: FEATURES.customers && can('customers:read') },
    { to: '/catalogue', label: 'Catalogue', icon: Shirt, end: true, when: FEATURES.catalogue && can('products:read') },
    { to: '/catalogue/prices', label: 'Price list', icon: Tags, when: FEATURES.catalogue && can('products:read') },
    { to: '/inventory', label: 'Inventory', icon: Boxes, when: FEATURES.inventory && can('inventory:read') },
  ])
  if (products.length) sections.push({ title: 'Customers & products', icon: Package, items: products })

  // Getting parcels out and the cash back in
  if (can('orders:read')) {
    sections.push({ title: 'Delivery', icon: Truck, base: '/courier', items: keep([
      { to: '/courier', label: 'Overview', icon: LayoutDashboard, end: true, when: can('dashboard:money') },
      { to: '/courier/bookings', label: 'Bookings', icon: Truck },
      { to: '/courier/payments', label: 'Courier payments', icon: Wallet, when: can('dashboard:money') },
    ]) })
  }

  // One line per reseller (its pieces at the store as the count); its pages are tabs on the reseller's screens
  if (can('fc:read') && resellers.length) {
    sections.push({ title: 'Resellers', icon: Handshake, base: '/resellers', items: keep([
      ...resellers.map((r) => ({ to: `/resellers/${r.id}`, label: r.name, icon: Store, count: r.atStore })),
      ...resellers.flatMap((r) => resellerPages(r, { can }).slice(1).map((i) => ({ ...i, label: `${r.name} · ${i.label}`, hidden: true }))),
      { to: '/resellers/new', label: 'Add reseller', icon: Building2, when: can('resellers:manage') },
    ]) })
  }

  // Marketing: the Meta (Facebook + Instagram) ad accounts, read-only
  if (can('marketing:read')) {
    sections.push({ title: 'Marketing', icon: Megaphone, base: '/marketing', items: keep([
      { to: '/marketing', label: 'Overview', icon: Megaphone, end: true },
      { to: '/marketing/campaigns', label: 'Campaigns', icon: Target },
      { to: '/marketing/settings', label: 'Meta settings', icon: Settings2, when: can('marketing:settings') },
    ]) })
  }

  // Finance, under small headings so sixteen screens stay easy to scan
  if (FEATURES.finance && can('finance:read')) {
    sections.push({ title: 'Finance', icon: Coins, items: [
      { to: '/finance', label: 'Overview', icon: LayoutDashboard, end: true, group: 'Every day' },
      { to: '/finance/inbox', label: 'Inbox', icon: Inbox, group: 'Every day' },
      { to: '/finance/sales', label: 'Sales & receipts', icon: Banknote, group: 'Every day' },
      { to: '/finance/expenses', label: 'Expenses', icon: Receipt, group: 'Every day' },
      { to: '/finance/claims', label: 'Studio claims', icon: ShoppingBasket, group: 'Every day' },
      { to: '/finance/payroll', label: 'Payroll', icon: HandCoins, group: 'People' },
      { to: '/finance/people', label: 'Staff & suppliers', icon: UserCog, group: 'People' },
      { to: '/finance/bank', label: 'Bank reconciliation', icon: Landmark, group: 'Month-end' },
      { to: '/finance/close', label: 'Month-end close', icon: CalendarCheck, group: 'Month-end' },
      { to: '/finance/tax', label: 'Tax', icon: Scale, group: 'Month-end' },
      { to: '/finance/notes', label: 'Notes pack', icon: FileText, group: 'Month-end' },
      { to: '/finance/reports', label: 'Financial statements', icon: BarChart3, group: 'Books' },
      { to: '/finance/ledgers', label: 'Ledgers', icon: Library, group: 'Books' },
      { to: '/finance/journals', label: 'Journals', icon: BookOpen, group: 'Books' },
      { to: '/finance/costing', label: 'Costing & pricing', icon: Calculator, group: 'Setup' },
      { to: '/finance/settings', label: 'Finance settings', icon: Settings2, group: 'Setup' },
    ] })
  }

  // Reports: a group shows when this login may open its reports (the same permissions as lib/reports.js)
  const groups = REPORT_GROUPS.filter((g) => g.perms.some((p) => can(p)))
  if (groups.length) sections.push({ title: 'Reports', icon: PieChart, base: '/reports', items: [
    { to: '/reports', label: 'All reports', icon: BarChart3, end: true },
    ...groups.map((g) => ({ to: `/reports/g/${g.slug}`, label: g.name, icon: g.icon })),
  ] })

  // At the foot of the menu: setting the business up, and help
  if (can('users:manage')) {
    sections.push({ title: 'Settings', icon: Settings, footer: true, items: [
      { to: '/users', label: 'Users', icon: Users },
      { to: '/couriers', label: 'Courier accounts', icon: Truck },
      { to: '/settings/studio', label: 'Studio details', icon: Store },
    ] })
  }
  // Help, then the product documents (docs/*.mdx, owners only)
  const help = keep([
    { to: '/help', label: 'Help', icon: HelpCircle, when: can('orders:read') },
    ...(can('docs:read') ? [
      { to: '/docs/product-requirements', label: 'Product requirements', icon: Target },
      { to: '/docs/technical-requirements', label: 'Technical requirements', icon: Cpu },
      { to: '/docs/app-flow', label: 'App flow', icon: Workflow },
      { to: '/docs/design-brief', label: 'Design & brand', icon: Palette },
      { to: '/docs/database-schema', label: 'Database schema', icon: Database },
      { to: '/docs/implementation-plan', label: 'Implementation plan', icon: Map },
    ] : []),
  ])
  if (help.length) sections.push({ title: 'Help & guides', icon: LifeBuoy, footer: true, items: help })
  return sections
}

// A reseller's pages, in the order of its tabs (src/components/ResellerTabs.jsx)
export function resellerPages(r, { can, isReseller = false }) {
  return [
    { to: `/resellers/${r.id}`, label: isReseller ? r.name : 'Dashboard', icon: LayoutDashboard, end: true },
    { to: `/resellers/${r.id}/stock`, label: isReseller ? 'My Stock' : 'Stock', icon: Store },
    { to: `/resellers/${r.id}/handovers`, label: 'Handovers', icon: Truck },
    { to: `/resellers/${r.id}/statements`, label: 'Statements', icon: ReceiptText, when: can('fc:money') },
    { to: `/resellers/${r.id}/reports/inventory`, label: 'Inventory report', icon: FileText },
    { to: `/resellers/${r.id}/reports/product-sheet`, label: 'Product sheet', icon: Images },
    { to: `/resellers/${r.id}/help`, label: isReseller ? 'Help' : 'Reseller help', icon: HelpCircle },
    { to: `/resellers/${r.id}/settings`, label: 'Settings', icon: Settings, when: can('resellers:manage') },
  ].filter((i) => i.when !== false)
}

// Flat list of every destination (command palette)
export const flattenNav = (sections) =>
  sections.flatMap((s) => (s.items || []).map((i) => ({ ...i, section: s.title })))
