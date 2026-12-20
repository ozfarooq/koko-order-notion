// Finance API client (owner only). Amounts travel as strings like '1234.50'.
import { api } from './storage'
import { readUpload } from '../utils/fileUpload'

const query = (f) => new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v != null)).toString()
const body = (b) => ({ body: JSON.stringify(b) })

export const getFinanceSettings = () => api('/finance/settings')
export const updateFinanceSettings = (b) => api('/finance/settings', { method: 'PATCH', ...body(b) })

export const getAccounts = () => api('/finance/accounts')
export const createAccount = (b) => api('/finance/accounts', { method: 'POST', ...body(b) })
export const updateAccount = (id, b) => api(`/finance/accounts/${id}`, { method: 'PATCH', ...body(b) })

export const getPeriods = () => api('/finance/periods')
export const setPeriodStatus = (id, status, reason) => api(`/finance/periods/${id}/status`, { method: 'POST', ...body({ status, reason }) })
export const addFiscalYear = () => api('/finance/years', { method: 'POST' })

export const getEntries = (f = {}) => api(`/finance/entries?${query(f)}`)
export const getEntry = (id) => api(`/finance/entries/${id}`)
export const createEntry = (b) => api('/finance/entries', { method: 'POST', ...body(b) })
export const updateDraft = (id, b) => api(`/finance/entries/${id}`, { method: 'PATCH', ...body(b) })
export const deleteDraft = (id) => api(`/finance/entries/${id}`, { method: 'DELETE' })
export const postDraft = (id, overrideReason) => api(`/finance/entries/${id}/post`, { method: 'POST', ...body({ overrideReason }) })
export const reverseEntry = (id, b) => api(`/finance/entries/${id}/reverse`, { method: 'POST', ...body(b) })
export const attachEntryFile = (id, f) => api(`/finance/entries/${id}/files`, { method: 'POST', ...body(f) })

export const uploadFinanceFile = (f) => api('/finance/files', { method: 'POST', ...body(f) })
export const getFinanceFile = (id) => api(`/finance/files/${id}`)
export const getFileStorage = () => api('/finance/files/storage')
export const moveFilesToBlob = () => post('/finance/files/move-to-blob')
export const getOpening = () => api('/finance/opening')
export const postOpening = (b) => api('/finance/opening', { method: 'POST', ...body(b) })

// Reads a chosen file as { name, mime, data: base64 } (large photos shrunk first)
export const readFile = (file) => readUpload(file)

export async function openFinanceFile(id) {
  const tab = window.open('', '_blank')
  const f = await getFinanceFile(id)
  const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: f.mime }))
  if (tab) tab.location.href = url; else window.location.href = url
}

export const TYPE_LABELS = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', cogs: 'Cost of sales', expense: 'Expenses', tax: 'Tax' }
export const ENTRY_LABELS = { JV: 'Journal', OB: 'Opening balances', SI: 'Sale', RC: 'Receipt', EX: 'Expense', PY: 'Payroll', PU: 'Purchase', IN: 'Inventory', BK: 'Bank', TX: 'Tax', CL: 'Closing' }

// ── Reports and ledgers (F1) ───────────────────────────────────────────
export const getLedger = (accountId, f = {}) => api(`/finance/ledger/${accountId}?${query(f)}`)
export const getReport = (name, f = {}) => api(`/finance/reports/${name}?${query(f)}`)

// ── F2a: expenses, claims, staff, payroll, staff payments ──
const post = (path, b = {}) => api(path, { method: 'POST', ...body(b) })
const patch = (path, b) => api(path, { method: 'PATCH', ...body(b) })
export const getFinCollections = () => api('/finance/collections')
export const getSuppliers = () => api('/finance/suppliers')
export const createSupplier = (b) => post('/finance/suppliers', b)
export const updateSupplier = (id, b) => patch(`/finance/suppliers/${id}`, b)
export const getExpenses = (f = {}) => api(`/finance/expenses?${query(f)}`)
export const getExpense = (id) => api(`/finance/expenses/${id}`)
export const createExpense = (b) => post('/finance/expenses', b)
export const updateExpense = (id, b) => patch(`/finance/expenses/${id}`, b)
export const voidExpense = (id, reason) => post(`/finance/expenses/${id}/void`, { reason })
export const payBill = (id, b) => post(`/finance/expenses/${id}/pay`, b)
export const unpayBill = (id, reason) => post(`/finance/expenses/${id}/unpay`, { reason })
export const addExpenseFiles = (id, fileIds) => post(`/finance/expenses/${id}/files`, { fileIds })
export const getRecurring = () => api('/finance/recurring')
export const saveRecurring = (id, b) => (id ? patch(`/finance/recurring/${id}`, b) : post('/finance/recurring', b))
export const generateRecurring = (month) => post('/finance/recurring/generate', { month })
export const getClaims = (f = {}) => api(`/finance/claims?${query(f)}`)
export const getClaim = (id) => api(`/finance/claims/${id}`)
export const createClaim = (b) => post('/finance/claims', b)
export const updateClaim = (id, b) => patch(`/finance/claims/${id}`, b)
export const approveClaim = (id) => post(`/finance/claims/${id}/approve`)
export const unapproveClaim = (id, reason) => post(`/finance/claims/${id}/unapprove`, { reason })
export const rejectClaim = (id, reason) => post(`/finance/claims/${id}/reject`, { reason })
export const getStaff = () => api('/finance/staff')
export const getStaffMember = (id) => api(`/finance/staff/${id}`)
export const getStaffOwed = (id) => api(`/finance/staff/${id}/owed`)
export const createStaff = (b) => post('/finance/staff', b)
export const updateStaff = (id, b) => patch(`/finance/staff/${id}`, b)
export const setStaffSalary = (id, b) => post(`/finance/staff/${id}/salary`, b)
export const getPayrollRuns = () => api('/finance/payroll')
export const getPayrollRun = (id) => api(`/finance/payroll/${id}`)
export const createPayrollRun = (weekEnding) => post('/finance/payroll', { weekEnding })
export const savePayrollRun = (id, b) => patch(`/finance/payroll/${id}`, b)
export const deletePayrollRun = (id) => api(`/finance/payroll/${id}`, { method: 'DELETE' })
export const postPayrollRun = (id) => post(`/finance/payroll/${id}/post`)
export const unpostPayrollRun = (id, reason) => post(`/finance/payroll/${id}/unpost`, { reason })
export const getStaffPayments = (f = {}) => api(`/finance/staff-payments?${query(f)}`)
export const createStaffPayment = (b) => post('/finance/staff-payments', b)
export const voidStaffPayment = (id, reason) => post(`/finance/staff-payments/${id}/void`, { reason })
export const getStatement = (type, id, f = {}) => api(`/finance/statement/${type}/${id}?${query(f)}`)

// Uploads chosen files and returns their ids (receipts, bank screenshots)
export async function uploadFiles(fileList, folder) {
  const ids = []
  for (const f of fileList || []) ids.push((await uploadFinanceFile({ ...(await readFile(f)), folder })).id)
  return ids
}
export const PAID_FROM = { bank: 'Bank Alfalah', cash: 'Studio petty cash', director_omer: 'Omer paid personally', director_usman: 'Usman paid personally', unpaid: 'Not paid yet (owed to supplier)' }

// ── F2b: receipt and screenshot inbox ──
export const getIntake = (group) => api(`/finance/intake?${query({ group })}`)
export const getIntakeItem = (id) => api(`/finance/intake/${id}`)
export const addToIntake = (files) => post('/finance/intake', { files })      // file ids, or { fileId, sourceHash, sourcePath }
export const knownIntakeHashes = (hashes) => post('/finance/intake/known', { hashes })
export const readIntakeItem = (id) => post(`/finance/intake/${id}/read`)
export const saveIntakeItem = (id, b) => patch(`/finance/intake/${id}`, b)
export const approveIntakeItem = (id, b) => post(`/finance/intake/${id}/approve`, b)
export const rejectIntakeItem = (id, reason) => post(`/finance/intake/${id}/reject`, { reason })
export const parkIntakeItem = (id, reason) => post(`/finance/intake/${id}/park`, { reason })
export const reopenIntakeItem = (id) => post(`/finance/intake/${id}/reopen`)
export const approveReadyIntake = () => post('/finance/intake/approve-ready')
export const getIntakeLabels = () => api('/finance/intake-labels')
export const saveIntakeLabel = (id, b) => (id ? patch(`/finance/intake-labels/${id}`, b) : post('/finance/intake-labels', b))
export const INTAKE_KINDS = { staff_payment: 'Staff payment', expense: 'Expense / supplier', owner_funding: 'Funds added by a director', director_payment: 'Paid for a director (not a Koko cost)', customer_receipt: 'Customer payment on an order', custom_income: 'Custom stitching income (no order)', reseller_payment: 'Reseller payment (record on the reseller page)', other: 'Not sure yet' }

// ── F3: sales, receipts, resellers ──
export const getReceivables = () => api('/finance/receivables')
export const getSyncExceptions = () => api('/finance/sync/exceptions')
export const syncBatch = (after) => post('/finance/sync', { after, limit: 12 })
export const retrySync = (type, id) => post('/finance/sync/retry', { type, id })
export const keepAdvance = (orderId, reason) => post(`/finance/orders/${orderId}/keep-advance`, { reason })
export const getFxRates = () => api('/finance/fx-rates')
export const setFxRate = (b) => post('/finance/fx-rates', b)
export const deleteFxRate = (b) => post('/finance/fx-rates/delete', b)

// ── F4: bank reconciliation ──
export const getBankStatements = () => api('/finance/bank/statements')
export const getBankStatement = (id) => api(`/finance/bank/statements/${id}`)
export const previewBankStatement = (b) => post('/finance/bank/preview', b)
export const importBankStatement = (b) => post('/finance/bank/statements', b)
export const deleteBankStatement = (id) => api(`/finance/bank/statements/${id}`, { method: 'DELETE' })
export const autoMatchStatement = (id) => post(`/finance/bank/statements/${id}/auto-match`)
export const reconcileStatement = (id, b) => post(`/finance/bank/statements/${id}/reconcile`, b)
export const matchBankLine = (id, entryId) => post(`/finance/bank/lines/${id}/match`, { entryId })
export const unmatchBankLine = (id) => post(`/finance/bank/lines/${id}/unmatch`)
export const ignoreBankLine = (id, reason) => post(`/finance/bank/lines/${id}/ignore`, { reason })
export const bookBankLine = (id, b) => post(`/finance/bank/lines/${id}/book`, b)
export const getBankRules = () => api('/finance/bank/rules')
export const deleteBankRule = (id) => api(`/finance/bank/rules/${id}`, { method: 'DELETE' })
export const findOrdersForPayment = (q, amount) => api(`/finance/bank/orders?${query({ q, amount })}`)

// Reads a statement file in the browser: PDF text lines (pdf.js) or spreadsheet rows. Nothing leaves the app.
export async function readStatementFile(file) {
  const name = file.name.toLowerCase()
  if (name.endsWith('.pdf') || file.type === 'application/pdf') {
    const pdfjs = await import('pdfjs-dist/build/pdf.min.mjs')
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
    const textLines = []
    for (let p = 1; p <= doc.numPages; p++) {
      const items = (await (await doc.getPage(p)).getTextContent()).items.filter((i) => i.str && i.str.trim())
      // Group pieces of text into visual lines (same height on the page), left to right
      const rows = []
      for (const i of items.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])) {
        const y = i.transform[5]
        const row = rows.find((r) => Math.abs(r.y - y) <= 3)
        if (row) row.items.push(i); else rows.push({ y, items: [i] })
      }
      for (const r of rows.sort((a, b) => b.y - a.y)) textLines.push(r.items.sort((a, b) => a.transform[4] - b.transform[4]).map((i) => i.str.trim()).join(' '))
    }
    return { source: 'pdf', textLines }
  }
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true })
  const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' })   // real dates and numbers
  const h = grid.findIndex((r) => r.some((c) => /^date/i.test(String(c).trim())) && r.some((c) => /balance/i.test(String(c))))
  if (h < 0) throw new Error('No header row with Date and Balance columns was found')
  const head = grid[h].map((c) => String(c).toLowerCase().trim())
  const col = (re) => head.findIndex((c) => re.test(c))
  const ix = { date: col(/^(txn |value |transaction )?date/), description: col(/desc|narration|particular|detail|remarks/), debit: col(/debit|withdraw/), credit: col(/credit|deposit/), balance: col(/balance/) }
  const rows = grid.slice(h + 1).map((r) => Object.fromEntries(Object.entries(ix).map(([k, i]) => [k, i >= 0 ? r[i] : ''])))
  return { source: name.endsWith('.csv') ? 'csv' : 'xlsx', rows }
}

// ── F5a: costing and pricing ──
export const getCostingDesigns = (collectionId) => api(`/finance/costing/designs?${query({ collectionId })}`)
export const getCostingDesign = (productId) => api(`/finance/costing/designs/${productId}`)
export const saveCostCard = (productId, b) => post(`/finance/costing/designs/${productId}/cards`, b)
export const activateCostCard = (cardId) => post(`/finance/costing/cards/${cardId}/activate`)
export const confirmPrice = (productId, b) => post(`/finance/costing/designs/${productId}/price`, b)
export const getFabricLots = (collectionId) => api(`/finance/costing/lots?${query({ collectionId })}`)
export const saveFabricLot = (id, b) => (id ? patch(`/finance/costing/lots/${id}`, b) : post('/finance/costing/lots', b))
export const getLotMoves = (id) => api(`/finance/costing/lots/${id}/moves`)
export const addFabricMove = (id, b) => post(`/finance/costing/lots/${id}/moves`, b)
export const getPricingPolicies = () => api('/finance/costing/policies')
export const savePricingPolicy = (b) => post('/finance/costing/policies', b)
export const deletePricingPolicy = (collectionId) => api(`/finance/costing/policies/${collectionId}`, { method: 'DELETE' })
export const getProfit = (f) => api(`/finance/costing/profit?${query(f)}`)
export const getStockAt = (asOf) => api(`/finance/costing/stock?${query({ asOf })}`)
export const getStockValuations = () => api('/finance/costing/stock/valuations')
export const postStockValuation = (month) => post('/finance/costing/stock/valuations', { month })
export const getVariance = (month) => api(`/finance/costing/variance?${query({ month })}`)

// ── F6: close, fixed assets, provisions, overview, notes ──
export const getFinanceOverview = () => api('/finance/overview')
export const getNotesPack = (f = {}) => api(`/finance/notes?${query(f)}`)
export const getCloseMonths = () => api('/finance/close')
export const getChecklist = (month) => api(`/finance/close/${month}`)
export const tickChecklist = (month, key, done) => post(`/finance/close/${month}/tick`, { key, done })
export const runMonthEnd = (month, jobs) => post(`/finance/close/${month}/run`, { jobs })
export const closeMonth = (month, reason) => post(`/finance/close/${month}/close`, { reason })
export const getRevaluation = (month) => api(`/finance/close/${month}/revaluation`)
export const getAllowance = (month) => api(`/finance/close/${month}/allowance`)
export const setLossRates = (rates) => post('/finance/loss-rates', rates)
export const getYear = (fy) => api(`/finance/years/${fy}`)
export const closeYear = (fy) => post(`/finance/years/${fy}/close`)
export const reopenYear = (fy, reason) => post(`/finance/years/${fy}/reopen`, { reason })
export const getRecurringJournals = () => api('/finance/recurring-journals')
export const saveRecurringJournal = (id, b) => (id ? patch(`/finance/recurring-journals/${id}`, b) : post('/finance/recurring-journals', b))
export const getAssets = (asOf) => api(`/finance/assets?${query({ asOf })}`)
export const getAsset = (id) => api(`/finance/assets/${id}`)
export const getAssetSuggestions = () => api('/finance/assets/suggestions')
export const dismissAssetSuggestion = (expenseId) => post(`/finance/assets/suggestions/${expenseId}/dismiss`)
export const saveAsset = (id, b) => (id ? patch(`/finance/assets/${id}`, b) : post('/finance/assets', b))
export const removeAsset = (id, reason) => post(`/finance/assets/${id}/delete`, { reason })
export const disposeAsset = (id, b) => post(`/finance/assets/${id}/dispose`, b)
export const undoDisposal = (id, reason) => post(`/finance/assets/${id}/undo-disposal`, { reason })
export const getProvisions = () => api('/finance/provisions')
export const saveProvision = (id, b) => (id ? patch(`/finance/provisions/${id}`, b) : post('/finance/provisions', b))
export const addProvisionMove = (id, b) => post(`/finance/provisions/${id}/moves`, b)
export const voidProvisionMove = (id, reason) => post(`/finance/provision-moves/${id}/void`, { reason })
export const ASSET_CATEGORIES = { machinery: ['Machinery and equipment', 120], furniture: ['Furniture and fixtures', 120], computers: ['Computers and phones', 36] }

// ── F7: Pakistan tax ──
export const getTaxSettings = () => api('/finance/tax/settings')
export const updateTaxProfile = (b) => patch('/finance/tax/settings', b)
export const switchTax = (enabled, from) => post('/finance/tax/switch', { enabled, from })
export const getTaxRates = () => api('/finance/tax/rates')
export const addTaxRate = (b) => post('/finance/tax/rates', b)
export const deleteTaxRate = (id) => api(`/finance/tax/rates/${id}`, { method: 'DELETE' })
export const getTaxCodes = () => api('/finance/tax/codes')
export const getWhtSuggestion = (f) => api(`/finance/tax/wht-suggestion?${query(f)}`)
export const getSalesTaxReturn = (month) => api(`/finance/tax/sales-tax/${month}`)
export const bookSalesTaxReturn = (month) => post(`/finance/tax/sales-tax/${month}/book`)
export const getSalesRegister = (month) => api(`/finance/tax/sales-register/${month}`)
export const getPurchaseRegister = (month) => api(`/finance/tax/purchase-register/${month}`)
export const getWhtRegister = (month) => api(`/finance/tax/wht/${month}`)
export const getTaxSuffered = (f = {}) => api(`/finance/tax/suffered?${query(f)}`)
export const addTaxSuffered = (b) => post('/finance/tax/suffered', b)
export const voidTaxSuffered = (id, reason) => post(`/finance/tax/suffered/${id}/void`, { reason })
export const getTaxPayments = () => api('/finance/tax/payments')
export const payTax = (b) => post('/finance/tax/payments', b)
export const voidTaxPayment = (id, reason) => post(`/finance/tax/payments/${id}/void`, { reason })
export const getIncomeTax = (fy) => api(`/finance/tax/income/${fy}`)
export const saveTaxAdjustments = (fy, b) => post(`/finance/tax/income/${fy}/adjustments`, b)
export const bookIncomeTax = (fy) => post(`/finance/tax/income/${fy}/book`)
export const getTaxCalendar = (fy) => api(`/finance/tax/calendar?${query({ fy })}`)
export const generateTaxCalendar = (fy) => post('/finance/tax/calendar/generate', { fy })
export const updateTaxCalendar = (id, b) => patch(`/finance/tax/calendar/${id}`, b)
export const WHT_CODES = { W153G: 'Goods, s153(1)(a)', W153S: 'Services, s153(1)(b)', W155: 'Rent, s155' }

// ── Trax settlements ──
export const getTraxSettlements = () => api('/finance/trax')
export const getTraxSettlement = (id) => api(`/finance/trax/${id}`)
export const previewTrax = (b) => post('/finance/trax/preview', b)
export const importTrax = (b) => post('/finance/trax', b)
export const voidTrax = (id, reason) => post(`/finance/trax/${id}/void`, { reason })
// A saved invoice page (.html), a spreadsheet or text, turned into tab-separated text for the reader
export async function readTraxFile(file) {
  const name = file.name.toLowerCase()
  if (/\.(xlsx|xls|csv)$/.test(name)) {
    const XLSX = await import('xlsx')
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
    return wb.SheetNames.map((n) => XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: '\t', blankrows: false })).join('\n')
  }
  const raw = await file.text()
  if (/\.html?$/.test(name) || /<table/i.test(raw)) {
    const doc = new DOMParser().parseFromString(raw, 'text/html')
    const lines = []
    const printed = doc.body.textContent.match(/Printed at\s*\d{4}-\d{2}-\d{2}[\d: ]*/)
    if (printed) lines.push(printed[0])
    for (const tr of doc.querySelectorAll('tr')) lines.push([...tr.querySelectorAll('th,td')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()).join('\t'))
    return lines.join('\n')
  }
  return raw
}
