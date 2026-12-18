// The bell at the top right. Two kinds of item:
//   events  something that happened (a payout reached the bank, a parcel was delivered, a new website order);
//           kept in notifications, read or unread per person (users.notifications_seen_at)
//   to-dos  what still needs doing, worked out when the bell is read: messages to send, orders stuck for 15
//           days, website orders not imported, payouts that couldn't post, receipts in the Finance inbox
// Each item says which permission may see it, so money stays with those who see money elsewhere.
// The couriers and the website are asked at sign-in and then at most every 5 hours (runCheck); the events
// themselves are noted wherever the CRM learns of them (lib/shipments.js, lib/courierSettle.js), so a Courier
// page or an order opened in between adds them too.
import { neon } from '@neondatabase/serverless'
import { can } from './auth.js'

let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)

export const STUCK_DAYS = 15
export const CHECK_EVERY_HOURS = 5
const STUCK_STATUSES = ['Payment Pending', 'Out for Delivery']

// Note an event, once (key). Never throws: a missed notification must not stop what caused it.
export async function notify({ kind, title, detail = null, link = null, permission = 'orders:read', key = null }) {
  try {
    await sql`INSERT INTO notifications (kind, title, detail, link, permission, dedupe_key)
      VALUES (${kind}, ${title}, ${detail}, ${link}, ${permission}, ${key}) ON CONFLICT (dedupe_key) DO NOTHING`
  } catch (err) { console.error('[notify]', err.message) }
}

async function getState(key) {
  const [r] = await sql`SELECT value, updated_at FROM app_state WHERE key = ${key}`
  return r ? { ...r.value, updatedAt: r.updated_at } : null
}
const setState = (key, value) => sql`INSERT INTO app_state (key, value, updated_at) VALUES (${key}, ${JSON.stringify(value)}, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`

// ── What the bell shows ────────────────────────────────────────────────
const MESSAGE_STEPS = { confirm: 'order confirmation', tracking: 'tracking message', retry: 'missed-delivery message', thanks: 'thank-you message' }

async function todosFor(user) {
  const todos = []
  if (can(user, 'orders:read')) {
    // Customer messages waiting, by kind
    const { pending } = await import('./customerMessages.js')
    const byStep = {}
    for (const m of await pending()) (byStep[m.step] ||= []).push(m.orderNumber)
    for (const [step, list] of Object.entries(byStep)) {
      todos.push({ kind: 'messages', title: `${list.length} ${MESSAGE_STEPS[step] || 'message'}${list.length === 1 ? '' : 's'} to send`,
        detail: list.slice(0, 4).join(', ') + (list.length > 4 ? '…' : ''), link: '/messages' })
    }
    // Ready and waiting to be collected (or hand-delivered) for more than a week
    const waiting = await sql`SELECT o.id, o.order_number, o.fulfilment, c.name AS customer, ((now() AT TIME ZONE 'Asia/Karachi')::date - o.status_changed_on)::int AS days
      FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.status = 'Ready' AND o.fulfilment <> 'courier' AND o.handed_over_on IS NULL AND o.status_changed_on <= (now() AT TIME ZONE 'Asia/Karachi')::date - 7
      ORDER BY o.status_changed_on LIMIT 25`
    for (const o of waiting) todos.push({ kind: 'stuck', title: `${o.order_number} · ready ${o.days} days, not ${o.fulfilment === 'pickup' ? 'collected' : 'delivered'}`, detail: o.customer, link: `/orders/${o.id}` })
    // Orders that haven't moved for STUCK_DAYS
    const stuck = await sql`SELECT o.id, o.order_number, o.status, c.name AS customer,
        ((now() AT TIME ZONE 'Asia/Karachi')::date - o.status_changed_on)::int AS days
      FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.status = ANY(${STUCK_STATUSES}) AND o.status_changed_on <= (now() AT TIME ZONE 'Asia/Karachi')::date - ${STUCK_DAYS}::int
      ORDER BY o.status_changed_on LIMIT 25`
    for (const o of stuck) todos.push({ kind: 'stuck', title: `${o.order_number} · ${o.status} for ${o.days} days`, detail: o.customer, link: `/orders/${o.id}` })
  }
  if (can(user, 'orders:write')) {
    // Website orders the last check found, less any imported since
    const web = await getState('website_pending')
    if (web?.orders?.length) {
      const have = new Set((await sql`SELECT shopify_order_number FROM orders WHERE shopify_order_number = ANY(${web.orders.map((o) => o.number)})`).map((r) => r.shopify_order_number))
      const left = web.orders.filter((o) => !have.has(o.number))
      if (left.length) todos.push({ kind: 'website', title: `${left.length} website order${left.length === 1 ? '' : 's'} not imported`,
        detail: left.slice(0, 4).map((o) => o.number).join(', ') + (left.length > 4 ? '…' : ''), link: '/orders?import=1' })
    }
  }
  if (can(user, 'finance:read')) {
    for (const x of await sql`SELECT source_id, label, error FROM fin_post_exceptions WHERE source_type = 'courier_payout' ORDER BY last_at DESC`)
      todos.push({ kind: 'payout_problem', title: `${x.label || `Payout ${x.source_id}`} isn't in the books`, detail: x.error, link: '/courier/payments' })
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM fin_intake_items WHERE status IN ('New', 'Ready', 'Needs attention')`
    if (n) todos.push({ kind: 'inbox', title: `${n} receipt${n === 1 ? '' : 's'} in the Finance inbox to review`, link: '/finance/inbox' })
  }
  return todos
}

export async function forUser(user) {
  const [[me], rows, check] = await Promise.all([
    sql`SELECT notifications_seen_at FROM users WHERE id = ${user.id}`,
    sql`SELECT id, kind, title, detail, link, permission, created_at FROM notifications WHERE created_at > now() - interval '30 days' ORDER BY created_at DESC, id DESC LIMIT 300`,
    getState('last_check'),
  ])
  const seen = me?.notifications_seen_at ? new Date(me.notifications_seen_at) : null
  const events = rows.filter((r) => can(user, r.permission)).slice(0, 60)
    .map((r) => ({ id: r.id, kind: r.kind, title: r.title, detail: r.detail, link: r.link, at: r.created_at, unread: !seen || new Date(r.created_at) > seen }))
  const todos = await todosFor(user)
  const lastCheck = check?.at || null
  return {
    events, todos, unread: events.filter((e) => e.unread).length, lastCheck,
    checkDue: !lastCheck || Date.now() - new Date(lastCheck) > CHECK_EVERY_HOURS * 3600e3,
  }
}

export const markSeen = (user) => sql`UPDATE users SET notifications_seen_at = now() WHERE id = ${user.id}`

// ── Asking the couriers and the website ────────────────────────────────
// At sign-in (force) and when the last check is CHECK_EVERY_HOURS old. One at a time: the request that claims
// the check runs it; a forced one still waits 10 minutes after the last (several people signing in).
export async function runCheck({ force = false } = {}) {
  const gap = force ? '10 minutes' : `${CHECK_EVERY_HOURS} hours`
  const claimed = await sql`INSERT INTO app_state (key, value, updated_at) VALUES ('check_lock', '{}'::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET updated_at = now() WHERE app_state.updated_at < now() - ${gap}::interval RETURNING key`
  if (!claimed.length) return { skipped: true }
  const out = {}
  const step = async (name, fn) => { try { out[name] = await fn() } catch (err) { out[name] = { error: err.message } } }
  // Parcel statuses first (deliveries, problems, returns), then payouts (orders Paid when the money arrives)
  await step('statuses', async () => (await import('./shipments.js')).refreshAll())
  await step('payouts', async () => {
    const r = await (await import('./courierManage.js')).findNewPayouts(null)
    return { added: r.added.length, settled: r.settled.length }
  })
  await step('website', checkWebsite)
  await setState('last_check', { at: new Date().toISOString(), summary: out })
  return out
}

// Website orders from the last 14 days not in the CRM yet (cancelled and test checkouts left out)
async function checkWebsite() {
  const shopify = await import('./shopify.js')
  const r = await shopify.pendingWebsiteOrders({ days: 14 })
  const fresh = r.orders.filter((o) => o.suggested)
  for (const o of fresh) {
    await notify({ kind: 'website_order', title: `New website order ${o.shopifyOrderNumber}`, detail: `${o.order?.customer || 'Website customer'} · not imported yet`,
      link: '/orders?import=1', permission: 'orders:write', key: `website:${o.shopifyId}` })
  }
  await setState('website_pending', { at: new Date().toISOString(), orders: fresh.map((o) => ({ number: o.shopifyOrderNumber, customer: o.order?.customer || '' })) })
  return { notImported: fresh.length }
}
