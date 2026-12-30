import { lazy, Suspense, useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { Toaster } from 'sonner'
import Layout from './components/Layout'
import ResellerTabs from './components/ResellerTabs'
import Login from './pages/Login'
import { AuthProvider, useAuth, homeFor } from './auth/AuthContext'
import { FEATURES } from './app/nav'
import { getResellers } from './data/storage'
import { MotionProvider } from './ui/motion'
import { useTheme } from './ui/theme'
import { DialogHost } from './ui/dialog'

// Each page loads on demand, so the first visit only downloads what it needs
const Dashboard       = lazy(() => import('./pages/Dashboard'))
const Orders          = lazy(() => import('./pages/Orders'))
const Kanban          = lazy(() => import('./pages/Kanban'))
const OrderForm       = lazy(() => import('./pages/OrderForm'))
const OrderDetail     = lazy(() => import('./pages/OrderDetail'))
const BoardReadOnly   = lazy(() => import('./pages/BoardReadOnly'))
const TrackOrder      = lazy(() => import('./pages/TrackOrder'))
const Users           = lazy(() => import('./pages/Users'))
const StudioDetails   = lazy(() => import('./pages/StudioDetails'))
const Customers       = lazy(() => import('./pages/customers/Customers'))
const CustomerProfile = lazy(() => import('./pages/customers/CustomerProfile'))
const Catalogue       = lazy(() => import('./pages/catalogue/Catalogue'))
const ProductPage     = lazy(() => import('./pages/catalogue/ProductPage'))
const PriceList       = lazy(() => import('./pages/catalogue/PriceList'))
const ResellerHome    = lazy(() => import('./pages/resellers/ResellerDashboard'))
const ResellerStock   = lazy(() => import('./pages/resellers/ResellerStock'))
const InventoryReport = lazy(() => import('./pages/resellers/InventoryReport'))
const ProductSheet    = lazy(() => import('./pages/resellers/ProductSheet'))
const Handovers       = lazy(() => import('./pages/resellers/Handovers'))
const Statements      = lazy(() => import('./pages/resellers/Statements'))
const ResellerSettings = lazy(() => import('./pages/resellers/ResellerSettings'))
const ResellerHelp    = lazy(() => import('./pages/resellers/ResellerHelp'))
const Help            = lazy(() => import('./pages/Help'))
const ReportsHome     = lazy(() => import('./pages/reports/ReportsHome'))
const ReportView      = lazy(() => import('./pages/reports/ReportView'))
const Journals        = lazy(() => import('./pages/finance/Journals'))
const JournalEditor   = lazy(() => import('./pages/finance/JournalEditor'))
const EntryView       = lazy(() => import('./pages/finance/EntryView'))
const FinanceSettings = lazy(() => import('./pages/finance/FinanceSettings'))
const FinanceReports  = lazy(() => import('./pages/finance/Reports'))
const CourierOverview = lazy(() => import('./pages/courier/CourierOverview'))
const CouriersSettings = lazy(() => import('./pages/courier/CouriersSettings'))
const MessagesQueue   = lazy(() => import('./pages/orders/MessagesQueue'))
const CourierBookings = lazy(() => import('./pages/courier/CourierBookings'))
const CourierPayments = lazy(() => import('./pages/courier/CourierPayments'))
const Ledgers         = lazy(() => import('./pages/finance/Ledgers'))
const Expenses        = lazy(() => import('./pages/finance/Expenses'))
const Claims          = lazy(() => import('./pages/finance/Claims'))
const Payroll         = lazy(() => import('./pages/finance/Payroll'))
const PayrollWeek     = lazy(() => import('./pages/finance/Payroll').then((m) => ({ default: m.PayrollWeek })))
const People          = lazy(() => import('./pages/finance/People'))
const FinanceInbox    = lazy(() => import('./pages/finance/Inbox'))
const FinanceSales    = lazy(() => import('./pages/finance/Sales'))
const DocPage         = lazy(() => import('./pages/docs/DocPage'))
const MarketingOverview = lazy(() => import('./pages/marketing/Overview'))
const MarketingCampaigns = lazy(() => import('./pages/marketing/Campaigns'))
const MarketingCampaign = lazy(() => import('./pages/marketing/CampaignDetail'))
const MarketingSettings = lazy(() => import('./pages/marketing/MarketingSettings'))
const FinanceBank     = lazy(() => import('./pages/finance/Bank'))
const BankStatement   = lazy(() => import('./pages/finance/Bank').then((m) => ({ default: m.BankStatement })))
const FinanceCosting  = lazy(() => import('./pages/finance/Costing'))
const CostDesign      = lazy(() => import('./pages/finance/Costing').then((m) => ({ default: m.CostDesign })))
const FinanceOverview = lazy(() => import('./pages/finance/Overview'))
const FinanceClose    = lazy(() => import('./pages/finance/Close'))
const FinanceNotes    = lazy(() => import('./pages/finance/Notes'))
const FinanceTax      = lazy(() => import('./pages/finance/Tax'))
const Inventory       = lazy(() => import('./pages/inventory/Inventory'))

function Spinner({ full }) {
  return (
    <div className={`flex items-center justify-center ${full ? 'h-[100dvh] bg-canvas' : 'h-64'}`}>
      <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-plum-200 border-t-plum-600" />
    </div>
  )
}

function ProtectedRoute({ children }) {
  const { user } = useAuth()
  const location = useLocation()
  if (user === undefined) return <Spinner full />
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (user.mustChangePassword) return <Navigate to="/login" replace />   // chooses their own password there first
  return children
}

// Pages a role can't use send the user to their own home page instead
function Require({ permission, children }) {
  const { user, can } = useAuth()
  return can(permission) ? children : <Navigate to={homeFor(user)} replace />
}

// Reseller logins only ever see their own reseller: any other id is swapped for theirs
function ResellerScope({ children }) {
  const { user } = useAuth()
  const { resellerId } = useParams()
  const { pathname } = useLocation()
  if (user?.role === 'reseller' && String(user.resellerId) !== String(resellerId))
    return <Navigate to={pathname.replace(/^\/resellers\/[^/]+/, `/resellers/${user.resellerId}`)} replace />
  // Staff move between the reseller's pages with tabs (the menu has one line per reseller)
  return <><ResellerTabs />{children}</>
}

function Home() {
  const { user } = useAuth()
  const to = homeFor(user)
  if (to === '/') return (
    <div className="mx-auto max-w-md p-8 text-center">
      <p className="text-lg font-semibold text-ink">Nothing to open yet</p>
      <p className="mt-1 text-sm text-muted">Your role doesn't include any screens. Ask the owner to add access in Users › Roles.</p>
    </div>
  )
  return <Navigate to={to} replace />
}

// Old Fashion Collage links → the same page for the first reseller
function LegacyReseller({ to }) {
  const [target, setTarget] = useState(null)
  useEffect(() => { getResellers().then((r) => setTarget(r[0] ? `/resellers/${r[0].id}${to}` : '/')).catch(() => setTarget('/')) }, [to])
  return target ? <Navigate to={target} replace /> : <Spinner />
}

function ThemedToaster() {
  const { theme } = useTheme()
  return <Toaster theme={theme} position="top-center" richColors closeButton toastOptions={{ className: 'font-sans' }} />
}

// The customers' tracking site (track.kokoatelier.com): only the tracking page, no login or CRM at all.
// Anything else there goes to the shop.
const TRACKING_SITE = /^track\./i.test(window.location.hostname)
function ToShop() {
  useEffect(() => { window.location.replace('https://kokoatelier.com') }, [])
  return <Spinner full />
}
function TrackingSite() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Spinner full />}>
        <Routes>
          <Route path="/:token" element={<TrackOrder />} />
          <Route path="/t/:token" element={<TrackOrder />} />
          <Route path="*" element={<ToShop />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

export default function App() {
  if (TRACKING_SITE) return <MotionProvider><TrackingSite /></MotionProvider>
  return (
    <MotionProvider>
      <AuthProvider>
        <BrowserRouter>
          <ThemedToaster />
          <DialogHost />
          <Suspense fallback={<Spinner full />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/reset-password" element={<Login />} />
              <Route path="/board" element={<BoardReadOnly />} />
              <Route path="/t/:token" element={<TrackOrder />} />
              <Route element={<ProtectedRoute><Layout /></ProtectedRoute>}>
                <Route index element={<Home />} />
                <Route path="/dashboard" element={<Require permission="orders:read"><Dashboard /></Require>} />
                <Route path="/orders" element={<Require permission="orders:read"><Orders /></Require>} />
                <Route path="/kanban" element={<Require permission="orders:read"><Kanban /></Require>} />
                <Route path="/orders/new" element={<Require permission="orders:write"><OrderForm /></Require>} />
                <Route path="/orders/:id" element={<Require permission="orders:read"><OrderDetail /></Require>} />
                <Route path="/orders/:id/edit" element={<Require permission="orders:write"><OrderForm /></Require>} />

                <Route path="/customers" element={<Require permission="customers:read"><Customers /></Require>} />
                <Route path="/customers/:id" element={<Require permission="customers:read"><CustomerProfile /></Require>} />
                <Route path="/catalogue" element={<Require permission="products:read"><Catalogue /></Require>} />
                <Route path="/catalogue/collections/:collectionId" element={<Require permission="products:read"><Catalogue /></Require>} />
                <Route path="/catalogue/products/:id" element={<Require permission="products:read"><ProductPage /></Require>} />
                <Route path="/catalogue/prices" element={<Require permission="products:read"><PriceList /></Require>} />
                <Route path="/inventory" element={<Require permission="inventory:read"><Inventory /></Require>} />
                <Route path="/help" element={<Require permission="orders:read"><Help /></Require>} />
                {FEATURES.finance && <>
                  <Route path="/finance" element={<Require permission="finance:read"><FinanceOverview /></Require>} />
                  <Route path="/finance/close" element={<Require permission="finance:read"><FinanceClose /></Require>} />
                  <Route path="/finance/tax" element={<Require permission="finance:read"><FinanceTax /></Require>} />
                  <Route path="/finance/notes" element={<Require permission="finance:read"><FinanceNotes /></Require>} />
                  <Route path="/finance/reports" element={<Require permission="finance:read"><FinanceReports /></Require>} />
                  <Route path="/finance/ledgers" element={<Require permission="finance:read"><Ledgers /></Require>} />
                  <Route path="/finance/journals" element={<Require permission="finance:read"><Journals /></Require>} />
                  <Route path="/finance/journals/new" element={<Require permission="finance:write"><JournalEditor /></Require>} />
                  <Route path="/finance/journals/:id" element={<Require permission="finance:read"><EntryView /></Require>} />
                  <Route path="/finance/journals/:id/edit" element={<Require permission="finance:write"><JournalEditor /></Require>} />
                  <Route path="/finance/settings" element={<Require permission="finance:read"><FinanceSettings /></Require>} />
                  <Route path="/finance/expenses" element={<Require permission="finance:read"><Expenses /></Require>} />
                  <Route path="/finance/claims" element={<Require permission="finance:read"><Claims /></Require>} />
                  <Route path="/finance/payroll" element={<Require permission="finance:read"><Payroll /></Require>} />
                  <Route path="/finance/payroll/:id" element={<Require permission="finance:read"><PayrollWeek /></Require>} />
                  <Route path="/finance/people" element={<Require permission="finance:read"><People /></Require>} />
                  <Route path="/finance/inbox" element={<Require permission="finance:read"><FinanceInbox /></Require>} />
                  <Route path="/finance/sales" element={<Require permission="finance:read"><FinanceSales /></Require>} />
                  <Route path="/finance/bank" element={<Require permission="finance:read"><FinanceBank /></Require>} />
                  <Route path="/finance/bank/:id" element={<Require permission="finance:read"><BankStatement /></Require>} />
                  <Route path="/finance/costing" element={<Require permission="finance:read"><FinanceCosting /></Require>} />
                  <Route path="/finance/costing/:productId" element={<Require permission="finance:read"><CostDesign /></Require>} />
                </>}

                <Route path="/resellers/:resellerId" element={<Require permission="fc:read"><ResellerScope><ResellerHome /></ResellerScope></Require>} />
                <Route path="/resellers/:resellerId/stock" element={<Require permission="fc:read"><ResellerScope><ResellerStock /></ResellerScope></Require>} />
                <Route path="/resellers/:resellerId/reports/inventory" element={<Require permission="fc:read"><ResellerScope><InventoryReport /></ResellerScope></Require>} />
                <Route path="/resellers/:resellerId/handovers" element={<Require permission="fc:read"><ResellerScope><Handovers /></ResellerScope></Require>} />
                <Route path="/resellers/:resellerId/statements" element={<Require permission="fc:money"><ResellerScope><Statements /></ResellerScope></Require>} />
                <Route path="/resellers/:resellerId/help" element={<Require permission="fc:read"><ResellerScope><ResellerHelp /></ResellerScope></Require>} />
                <Route path="/resellers/:resellerId/settings" element={<Require permission="resellers:manage"><ResellerScope><ResellerSettings /></ResellerScope></Require>} />
                <Route path="/resellers/new" element={<Require permission="resellers:manage"><ResellerSettings /></Require>} />
                <Route path="/resellers/:resellerId/reports/product-sheet" element={<Require permission="fc:read"><ResellerScope><ProductSheet /></ResellerScope></Require>} />

                <Route path="/fashion-collage" element={<LegacyReseller to="/stock" />} />
                <Route path="/reports/fc-inventory" element={<LegacyReseller to="/reports/inventory" />} />
                <Route path="/reports/fc-photos" element={<LegacyReseller to="/reports/product-sheet" />} />
                <Route path="/marketing" element={<Require permission="marketing:read"><MarketingOverview /></Require>} />
                <Route path="/marketing/campaigns" element={<Require permission="marketing:read"><MarketingCampaigns /></Require>} />
                <Route path="/marketing/campaigns/:id" element={<Require permission="marketing:read"><MarketingCampaign /></Require>} />
                <Route path="/marketing/settings" element={<Require permission="marketing:settings"><MarketingSettings /></Require>} />
                <Route path="/messages" element={<Require permission="orders:read"><MessagesQueue /></Require>} />
                <Route path="/courier" element={<Require permission="dashboard:money"><CourierOverview /></Require>} />
                <Route path="/courier/bookings" element={<Require permission="orders:read"><CourierBookings /></Require>} />
                <Route path="/courier/payments" element={<Require permission="dashboard:money"><CourierPayments /></Require>} />
                <Route path="/couriers" element={<Require permission="users:manage"><CouriersSettings /></Require>} />
                {/* The first Courier screens were under /trax */}
                <Route path="/trax" element={<Navigate to="/courier" replace />} />
                <Route path="/trax/bookings" element={<Navigate to="/courier/bookings" replace />} />
                <Route path="/trax/payments" element={<Navigate to="/courier/payments" replace />} />
                <Route path="/reports" element={<ReportsHome />} />
                <Route path="/reports/g/:group" element={<ReportsHome />} />
                <Route path="/reports/:id" element={<ReportView />} />

                <Route path="/docs/:slug" element={<Require permission="docs:read"><DocPage /></Require>} />
                <Route path="/users" element={<Require permission="users:manage"><Users /></Require>} />
                <Route path="/settings/studio" element={<Require permission="users:manage"><StudioDetails /></Require>} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </AuthProvider>
    </MotionProvider>
  )
}
