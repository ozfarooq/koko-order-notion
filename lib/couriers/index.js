// Couriers. The companies, their names and settings are in the couriers table (Admin › Couriers); the code
// holds a connector for each courier whose API it speaks (lib/couriers/<code>.js). Every connector gives the
// rest of the CRM the same shape:
//   prepare(order, input, settings) → { draft, problems, pickupOptions }   the booking form, and the courier's limits
//   quote(draft, settings), book(order, draft, ref, settings) → { trackingNumber, bookedWeight, cod, request }
//   label(tracking), labelGone(err), cancel(tracking)
//   track(tracking, { forCustomer }) → { history, info }, statusText(h), stageOf(status)
//   money(tracking) → { charges, paymentStatus, payments }, expectedPayout(collect, charges)
//   payout(id), payoutsFor(trackings) → Map id → status, fromExportRow(row), emptyPayout(id)   (couriers that pay out COD)
// A courier switched on without a connector works by hand: book on its own site, type the tracking number
// on the order. Building its connector (one file, one line below) turns on booking from the CRM.
import { neon } from '@neondatabase/serverless'
import { HttpError } from '../db.js'
import * as trax from './trax.js'

const CONNECTORS = { trax }
let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)

export const STAGES = ['Awaiting pickup', 'In transit', 'Delivery problem', 'Delivered', 'Returned', 'Cancelled', 'Not tracked']

// Stages from any courier's status text, for couriers without a connector (and as a common fallback)
export function stageOf(status) {
  const s = String(status || '').toLowerCase()
  if (!s) return 'Not tracked'
  if (/cancel/.test(s)) return 'Cancelled'
  if (/return|rto|refus/.test(s)) return 'Returned'
  if (/unsuccess|failed|attempt|hold|not deliver|not\s*avail|not\s*respond|reschedul/.test(s)) return 'Delivery problem'
  if (/delivered/.test(s)) return 'Delivered'
  if (/booked/.test(s)) return 'Awaiting pickup'
  return 'In transit'
}

// A courier without a connector: tracking numbers typed in, nothing asked of its API
function manual(row) {
  const no = () => { throw new HttpError(400, `${row.name} isn't connected to the CRM yet: book it on ${row.name}'s own site, then type the tracking number on the order`) }
  return {
    code: row.code, name: row.name, connected: false, configured: () => false,
    prepare: async () => ({ draft: {}, problems: [`${row.name} isn't connected yet: book on ${row.name}'s site and type the tracking number on the order`], pickupOptions: [] }),
    quote: async () => null, book: no, label: no, labelGone: () => false, cancel: async () => null,
    track: async () => ({ history: [], info: null }), statusText: (h) => (h ? h.status : null), stageOf,
    money: async () => ({ charges: null, paymentStatus: null, payments: [], errors: [] }), expectedPayout: () => null,
  }
}

// The couriers table, cached briefly per server instance (it changes only from Admin › Couriers)
let cache = null
async function rows() {
  if (cache && cache.until > Date.now()) return cache.rows
  const r = await sql`SELECT code, name, description, website, enabled, is_default, settings, sort FROM couriers ORDER BY sort, name`
  cache = { rows: r, until: Date.now() + 60e3 }
  return r
}

// One courier: its row and connector together (settings included), for the shipping layer
export async function courier(code) {
  const all = await rows()
  const row = code ? all.find((r) => r.code === String(code).toLowerCase()) : all.find((r) => r.is_default) || all.find((r) => r.enabled)
  if (!row) throw new HttpError(400, code ? `Unknown courier "${code}"` : 'No courier is set up: switch one on in Admin › Couriers')
  const c = CONNECTORS[row.code]
  const settings = row.settings || {}
  if (!c) return { ...manual(row), settings, enabled: row.enabled }
  // The connector with this account's settings applied
  return {
    ...c, name: row.name, settings, enabled: row.enabled, connected: true,
    prepare: (order, input) => c.prepare(order, input, settings),
    quote: (draft) => c.quote(draft, settings),
    book: (order, input, ref) => c.book(order, input, ref, settings),
  }
}

// For the screens: every courier, whether its API is connected and its key set
export async function list() {
  return (await rows()).map((r) => ({
    code: r.code, name: r.name, description: r.description, website: r.website, enabled: r.enabled, isDefault: r.is_default, settings: r.settings || {},
    connector: !!CONNECTORS[r.code], keySet: CONNECTORS[r.code] ? CONNECTORS[r.code].configured() : false,
    payouts: typeof CONNECTORS[r.code]?.payout === 'function',
  }))
}

// Admin › Couriers: switch on or off, make default, the account's settings
export async function update(code, body = {}, user) {
  const all = await rows()
  const row = all.find((r) => r.code === code)
  if (!row) throw new HttpError(404, 'Courier not found')
  const enabled = body.enabled ?? row.enabled
  const isDefault = body.isDefault ?? row.is_default
  if (isDefault && !enabled) throw new HttpError(400, 'Switch the courier on before making it the default')
  const settings = body.settings && typeof body.settings === 'object' ? { ...row.settings, ...body.settings } : row.settings
  if (isDefault) await sql`UPDATE couriers SET is_default = false WHERE is_default AND code <> ${code}`
  await sql`UPDATE couriers SET enabled = ${enabled}, is_default = ${isDefault && enabled}, settings = ${JSON.stringify(settings)}, updated_at = now(), updated_by = ${user?.id ?? null} WHERE code = ${code}`
  cache = null
  return list()
}

// The connectors themselves (Admin › Couriers › Check connection)
export const connectors = () => CONNECTORS
