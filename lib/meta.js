// Marketing › Meta ads (docs/meta-ads-plan.mdx, migration 038). Reads the Meta (Facebook + Instagram) ad accounts through
// the Marketing API and keeps a copy in meta_* tables, so the pages never wait on Meta. Read-only: nothing is ever
// created, changed, paused or paid on Meta from here.
//
// Connecting: a System User access token with ads_read (Business Settings › Users › System users), pasted on
// Marketing › Settings. It is kept encrypted (AES-256-GCM, key from SETTINGS_KEY) and never sent to the browser.
//
// Loading (sync):
//   structure   campaigns, ad sets and ads (names, statuses, budgets, the ad's picture and text)
//   figures     one row per day × ad × platform. Each refresh reads the last 3 days again (Meta keeps revising them),
//               then goes back a month at a time until the history in settings is loaded. A call stops after
//               budgetMs and says { more: true }; the page calls again until it is done.
//   reach       never added up from days (the same person is counted once per day): reach for a period is asked
//               from Meta for that period and kept in meta_reach_cache (6 hours while the period has recent days,
//               a week once it is settled)
import { neon } from '@neondatabase/serverless'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'
import { HttpError } from './basics.js'

let _sql
const db = () => (_sql ??= neon(process.env.DATABASE_URL))
const sql = (...args) => db()(...args)
const query = (text, params) => db().query(text, params)

const API_VERSION = () => process.env.META_API_VERSION || 'v26.0'
const GRAPH = () => (process.env.META_GRAPH_URL || 'https://graph.facebook.com').replace(/\/$/, '')

export const PLATFORMS = { facebook: 'Facebook', instagram: 'Instagram', audience_network: 'Audience Network', messenger: 'Messenger' }
// What a "result" is: the column it is kept in, and the Meta action types it is read from (first one present wins)
export const RESULTS = {
  purchase:    { label: 'Purchases', column: 'purchases', types: ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase'] },
  messages:    { label: 'Messages started', column: 'messages', types: ['onsite_conversion.messaging_conversation_started_7d'] },
  leads:       { label: 'Leads', column: 'leads', types: ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead'] },
  link_clicks: { label: 'Link clicks', column: 'link_clicks', types: [] },
}
export const ATTRIBUTION = { ads_manager: 'Same as Ads Manager', '7d_click': '7-day click', '1d_click': '1-day click' }
export const DEFAULTS = {
  historyMonths: 12, result: 'purchase', attribution: 'ads_manager', platforms: ['facebook', 'instagram'],
  includeArchived: false, showPkr: false, pkrRate: null, viewerRoles: [], costPerOrderChannels: ['Instagram', 'Shopify'], refreshHours: 6,
}
const ORDER_CHANNELS = ['Studio', 'WhatsApp', 'Instagram', 'Shopify', 'Other']
const VIEWER_ROLES = ['manager', 'staff', 'finance']
// Currencies without minor units: Meta's budgets are in the currency's smallest unit (cents, paisa…)
const NO_DECIMALS = new Set(['JPY', 'KRW', 'CLP', 'COP', 'CRC', 'HUF', 'ISK', 'IDR', 'PYG', 'TWD', 'VND'])

// ── The token, encrypted at rest ───────────────────────────────────────
const key = () => createHash('sha256').update(`meta-token:${process.env.SETTINGS_KEY || process.env.SHARE_LINK_SECRET || process.env.DATABASE_URL || ''}`).digest()
export function sealToken(token) {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const enc = Buffer.concat([c.update(token, 'utf8'), c.final()])
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.')
}
export function openToken(sealed) {
  if (!sealed) return null
  try {
    const [v, iv, tag, enc] = sealed.split('.')
    if (v !== 'v1') return null
    const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
    d.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8')
  } catch { return null }   // the key changed (SETTINGS_KEY set or rotated): the token has to be pasted again
}

async function settingsRow() {
  const [r] = await sql`SELECT * FROM meta_settings WHERE id = 1`
  return r || {}
}
export const settingsOf = (row) => ({ ...DEFAULTS, ...(row.settings || {}) })
async function token() {
  const row = await settingsRow()
  if (!row.token_enc) throw new HttpError(400, 'Meta is not connected yet. Paste the access token on Marketing › Settings.')
  const t = openToken(row.token_enc)
  if (!t) throw new HttpError(400, 'The saved Meta token can no longer be read (the server key changed). Paste the token again on Marketing › Settings.')
  return t
}

// ── Talking to Meta ────────────────────────────────────────────────────
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const RATE_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014])
// Meta's error, in words the owner can act on
export function metaProblem(e = {}) {
  const code = Number(e.code)
  if (code === 190) return 'Meta no longer accepts the access token (it was removed, changed or has expired). Make a new one and paste it on Marketing › Settings.'
  if (RATE_CODES.has(code)) return 'Meta asked us to slow down (too many requests on this ad account). Try again in a few minutes.'
  if (code === 10 || code === 200 || (code >= 200 && code < 300)) return `The token isn't allowed to read this (${e.message}). Give the system user "View performance" on the ad account and the ads_read permission.`
  if (code === 100 && /nonexist|does not exist|Unsupported get request/i.test(e.message || '')) return `Meta can't find that ad account, or the token can't see it (${e.message}).`
  return `Meta: ${e.message || 'unknown error'}${e.code ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''})` : ''}`
}
class MetaError extends HttpError {
  constructor(e) { super(502, metaProblem(e)); this.meta = e }
}
const tooMuchData = (err) => err instanceof MetaError && (Number(err.meta?.code) === 1 || Number(err.meta?.error_subcode) === 1504018 || /reduce the amount of data/i.test(err.meta?.message || ''))

async function call(url, accessToken, tries = 3) {
  for (let i = 1; ; i++) {
    let res, body
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
      body = await res.json().catch(() => ({}))
    } catch (err) {
      if (i < tries) { await wait(800 * i); continue }
      throw new HttpError(502, `Couldn't reach Meta (${err.cause?.code || err.message}). Try again in a moment.`)
    }
    if (res.ok && !body.error) return body
    const e = body.error || { message: `HTTP ${res.status}` }
    // Asking for less is the cure for "too much data", not asking again
    const big = Number(e.error_subcode) === 1504018 || /reduce the amount of data/i.test(e.message || '')
    const transient = !big && (e.is_transient || [1, 2].includes(Number(e.code)) || RATE_CODES.has(Number(e.code)) || res.status >= 500)
    if (transient && i < tries) { await wait(RATE_CODES.has(Number(e.code)) ? 3000 * i : 800 * i); continue }
    throw new MetaError(e)
  }
}
const urlFor = (path, params = {}) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v != null) q.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v))
  return `${GRAPH()}/${API_VERSION()}/${path.replace(/^\//, '')}?${q}`
}
export const graph = (path, params, accessToken) => call(urlFor(path, params), accessToken)
// Every page of an edge (Meta pages with paging.next), up to maxPages
async function graphAll(path, params, accessToken, maxPages = 60) {
  const out = []
  let url = urlFor(path, { limit: 500, ...params })
  for (let p = 0; url && p < maxPages; p++) {
    const body = await call(url, accessToken)
    out.push(...(body.data || []))
    url = body.paging?.next || null
  }
  return out
}

// ── Settings ───────────────────────────────────────────────────────────
export async function getSettings() {
  const row = await settingsRow()
  const accounts = await sql`SELECT * FROM meta_accounts ORDER BY sort, name`
  const runs = await sql`SELECT r.*, u.name AS by_name FROM meta_sync_runs r LEFT JOIN users u ON u.id = r.by_user ORDER BY r.id DESC LIMIT 8`
  return {
    connected: !!row.token_enc,
    tokenReadable: row.token_enc ? !!openToken(row.token_enc) : null,
    tokenLast4: row.token_last4 || null,
    tokenSetAt: row.token_set_at || null,
    tokenUser: row.token_user || null,
    keyFromEnv: !!process.env.SETTINGS_KEY,
    apiVersion: API_VERSION(),
    settings: settingsOf(row),
    accounts: accounts.map(accountOut),
    runs: runs.map((r) => ({ id: Number(r.id), startedAt: r.started_at, finishedAt: r.finished_at, by: r.by_name, rows: r.rows, detail: r.detail, error: r.error })),
    options: { results: Object.fromEntries(Object.entries(RESULTS).map(([k, v]) => [k, v.label])), attribution: ATTRIBUTION, platforms: PLATFORMS, channels: ORDER_CHANNELS, roles: VIEWER_ROLES },
  }
}
const accountOut = (a) => ({
  accountId: a.account_id, name: a.name, currency: a.currency, timezone: a.timezone, status: a.status, business: a.business,
  enabled: a.enabled, loadedFrom: day(a.loaded_from), loadedTo: day(a.loaded_to), lastSyncAt: a.last_sync_at, lastError: a.last_error,
})
// A DATE column as YYYY-MM-DD (the driver gives a Date at local midnight)
const pad = (n) => String(n).padStart(2, '0')
const day = (d) => (d ? (d instanceof Date ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : String(d).slice(0, 10)) : null)

// Only known settings, each checked
export function cleanSettings(patch = {}, current = DEFAULTS) {
  const s = { ...current }
  const int = (v, lo, hi) => { const n = Math.round(Number(v)); if (!Number.isFinite(n) || n < lo || n > hi) throw new HttpError(400, `Choose a number from ${lo} to ${hi}`); return n }
  if ('historyMonths' in patch) s.historyMonths = int(patch.historyMonths, 1, 37)
  if ('refreshHours' in patch) s.refreshHours = int(patch.refreshHours, 1, 48)
  if ('result' in patch) { if (!RESULTS[patch.result]) throw new HttpError(400, 'Unknown result type'); s.result = patch.result }
  if ('attribution' in patch) { if (!ATTRIBUTION[patch.attribution]) throw new HttpError(400, 'Unknown attribution window'); s.attribution = patch.attribution }
  if ('platforms' in patch) {
    const p = [...new Set(patch.platforms || [])].filter((x) => PLATFORMS[x])
    if (!p.length) throw new HttpError(400, 'Show at least one platform')
    s.platforms = p
  }
  if ('includeArchived' in patch) s.includeArchived = !!patch.includeArchived
  if ('showPkr' in patch) s.showPkr = !!patch.showPkr
  if ('pkrRate' in patch) {
    const r = patch.pkrRate === '' || patch.pkrRate == null ? null : Number(patch.pkrRate)
    if (r != null && !(r > 0 && r < 100000)) throw new HttpError(400, 'The PKR rate must be a positive number')
    s.pkrRate = r
  }
  if (s.showPkr && !s.pkrRate) throw new HttpError(400, 'Enter the PKR rate to show amounts in PKR')
  if ('viewerRoles' in patch) s.viewerRoles = [...new Set(patch.viewerRoles || [])].filter((r) => VIEWER_ROLES.includes(r))
  if ('costPerOrderChannels' in patch) s.costPerOrderChannels = [...new Set(patch.costPerOrderChannels || [])].filter((c) => ORDER_CHANNELS.includes(c))
  return s
}
export async function saveSettings(patch) {
  const row = await settingsRow()
  const prev = settingsOf(row)
  const next = cleanSettings(patch, prev)
  await sql`UPDATE meta_settings SET settings = ${JSON.stringify(next)}, updated_at = now() WHERE id = 1`
  // Other attribution or archived ads: the figures already loaded were read the old way, so load them again
  if (next.attribution !== prev.attribution || next.includeArchived !== prev.includeArchived) await resetLoaded()
  return getSettings()
}
async function resetLoaded() {
  await sql`UPDATE meta_accounts SET loaded_from = NULL, loaded_to = NULL`
  await sql`DELETE FROM meta_reach_cache`
}

// Paste a token: Meta is asked who it belongs to and which ad accounts it can read, before it is kept
export async function setToken(raw, user) {
  const t = String(raw || '').trim()
  if (!/^[A-Za-z0-9_\-|.]{40,}$/.test(t)) throw new HttpError(400, "That doesn't look like a Meta access token. Copy the whole token (it is long and starts with EAA).")
  const me = await graph('me', { fields: 'id,name' }, t)
  const accounts = await adAccounts(t)
  if (!accounts.length) throw new HttpError(400, `Meta accepted the token (${me.name || me.id}), but it can't see any ad account. In Business Settings, assign the ad account to the system user with "View performance".`)
  await sql`UPDATE meta_settings SET token_enc = ${sealToken(t)}, token_last4 = ${t.slice(-4)}, token_set_at = now(),
    token_set_by = ${user?.id ?? null}, token_user = ${me.name || me.id}, updated_at = now() WHERE id = 1`
  // The first time, with one ad account only: pick it
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM meta_accounts`
  if (!n && accounts.length === 1) await chooseAccounts([accounts[0].accountId], accounts)
  return { ...(await getSettings()), available: accounts }
}
export async function clearToken() {
  await sql`UPDATE meta_settings SET token_enc = NULL, token_last4 = NULL, token_set_at = NULL, token_set_by = NULL, token_user = NULL, updated_at = now() WHERE id = 1`
  return getSettings()
}

const accountIn = (a) => ({
  accountId: String(a.account_id || a.id || '').replace(/^act_/, ''), name: a.name || `Ad account ${a.account_id}`, currency: a.currency || 'USD',
  timezone: a.timezone_name || null, status: a.account_status ?? null, business: a.business?.name || null,
})
async function adAccounts(t) {
  const rows = await graphAll('me/adaccounts', { fields: 'account_id,name,currency,timezone_name,account_status,business{name}' }, t, 10)
  return rows.map(accountIn)
}
export async function availableAccounts() {
  const list = await adAccounts(await token())
  const on = new Set((await sql`SELECT account_id FROM meta_accounts WHERE enabled`).map((r) => r.account_id))
  return list.map((a) => ({ ...a, enabled: on.has(a.accountId) }))
}
// The ad accounts to load: picked ones are switched on (details refreshed from Meta), the rest off (figures kept)
export async function chooseAccounts(ids, known = null) {
  const want = [...new Set((ids || []).map((x) => String(x).replace(/^act_/, '')))]
  if (!want.length) throw new HttpError(400, 'Pick at least one ad account')
  const list = known || await adAccounts(await token())
  const byId = new Map(list.map((a) => [a.accountId, a]))
  const missing = want.filter((id) => !byId.has(id))
  if (missing.length) throw new HttpError(400, `The token can't see ad account ${missing.join(', ')}`)
  await sql`UPDATE meta_accounts SET enabled = false WHERE NOT (account_id = ANY(${want}))`
  for (const [i, id] of want.entries()) {
    const a = byId.get(id)
    await sql`INSERT INTO meta_accounts (account_id, name, currency, timezone, status, business, enabled, sort)
      VALUES (${id}, ${a.name}, ${a.currency}, ${a.timezone}, ${a.status}, ${a.business}, true, ${i})
      ON CONFLICT (account_id) DO UPDATE SET name = EXCLUDED.name, currency = EXCLUDED.currency, timezone = EXCLUDED.timezone,
        status = EXCLUDED.status, business = EXCLUDED.business, enabled = true, sort = EXCLUDED.sort`
  }
  return getSettings()
}

// Test connection: each chosen account as Meta sees it now
export async function testConnection() {
  const t = await token()
  const me = await graph('me', { fields: 'id,name' }, t)
  const accounts = await sql`SELECT account_id FROM meta_accounts WHERE enabled ORDER BY sort`
  const out = []
  for (const { account_id } of accounts) {
    try {
      const a = await graph(`act_${account_id}`, { fields: 'account_id,name,currency,timezone_name,account_status,amount_spent,business{name}' }, t)
      out.push({ ...accountIn(a), ok: true, active: Number(a.account_status) === 1 })
    } catch (err) { out.push({ accountId: account_id, ok: false, error: err.message }) }
  }
  return { tokenUser: me.name || me.id, accounts: out }
}

// ── Loading ────────────────────────────────────────────────────────────
const todayIn = (tz) => new Date().toLocaleDateString('en-CA', { timeZone: tz || 'Asia/Karachi' })
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const monthsBack = (d, n) => { const x = new Date(`${d.slice(0, 7)}-01T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() - n); return x.toISOString().slice(0, 10) }
const minor = (v, currency) => (v == null || v === '' || Number(v) === 0 ? null : Number(v) / (NO_DECIMALS.has(currency) ? 1 : 100))
const ts = (v) => v || null

const STATUSES = {
  campaigns: ['ACTIVE', 'PAUSED', 'IN_PROCESS', 'WITH_ISSUES'],
  adsets: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'IN_PROCESS', 'WITH_ISSUES'],
  ads: ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO'],
}
const statusesFor = (edge, s) => (s.includeArchived ? [...STATUSES[edge], 'ARCHIVED'] : STATUSES[edge])

// Campaigns, ad sets and ads (upserted; ones Meta no longer lists are kept, with the figures they had)
async function loadStructure(acc, t, s) {
  const act = `act_${acc.account_id}`
  const campaigns = await graphAll(`${act}/campaigns`, { fields: 'id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,created_time', effective_status: statusesFor('campaigns', s) }, t)
  const adsets = await graphAll(`${act}/adsets`, { fields: 'id,name,campaign_id,status,effective_status,optimization_goal,daily_budget,lifetime_budget,start_time,end_time', effective_status: statusesFor('adsets', s) }, t)
  const ads = await graphAll(`${act}/ads`, { fields: 'id,name,campaign_id,adset_id,status,effective_status,preview_shareable_link,creative{id,thumbnail_url,image_url,title,body,object_story_spec}', effective_status: statusesFor('ads', s) }, t)
  const cur = acc.currency
  if (campaigns.length) await query(`INSERT INTO meta_campaigns (id, account_id, name, status, effective_status, objective, daily_budget, lifetime_budget, start_time, stop_time, created_time, raw, updated_at)
    SELECT x.id, $2, x.name, x.status, x.effective_status, x.objective, x.daily_budget, x.lifetime_budget, x.start_time, x.stop_time, x.created_time, x.raw, now()
    FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text, status text, effective_status text, objective text, daily_budget numeric, lifetime_budget numeric, start_time timestamptz, stop_time timestamptz, created_time timestamptz, raw jsonb)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = EXCLUDED.status, effective_status = EXCLUDED.effective_status, objective = EXCLUDED.objective,
      daily_budget = EXCLUDED.daily_budget, lifetime_budget = EXCLUDED.lifetime_budget, start_time = EXCLUDED.start_time, stop_time = EXCLUDED.stop_time,
      created_time = EXCLUDED.created_time, raw = EXCLUDED.raw, updated_at = now()`,
  [JSON.stringify(campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, effective_status: c.effective_status, objective: c.objective, daily_budget: minor(c.daily_budget, cur), lifetime_budget: minor(c.lifetime_budget, cur), start_time: ts(c.start_time), stop_time: ts(c.stop_time), created_time: ts(c.created_time), raw: c }))), acc.account_id])
  if (adsets.length) await query(`INSERT INTO meta_adsets (id, account_id, campaign_id, name, status, effective_status, optimization_goal, daily_budget, lifetime_budget, start_time, end_time, raw, updated_at)
    SELECT x.id, $2, x.campaign_id, x.name, x.status, x.effective_status, x.optimization_goal, x.daily_budget, x.lifetime_budget, x.start_time, x.end_time, x.raw, now()
    FROM jsonb_to_recordset($1::jsonb) AS x(id text, campaign_id text, name text, status text, effective_status text, optimization_goal text, daily_budget numeric, lifetime_budget numeric, start_time timestamptz, end_time timestamptz, raw jsonb)
    ON CONFLICT (id) DO UPDATE SET campaign_id = EXCLUDED.campaign_id, name = EXCLUDED.name, status = EXCLUDED.status, effective_status = EXCLUDED.effective_status,
      optimization_goal = EXCLUDED.optimization_goal, daily_budget = EXCLUDED.daily_budget, lifetime_budget = EXCLUDED.lifetime_budget,
      start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, raw = EXCLUDED.raw, updated_at = now()`,
  [JSON.stringify(adsets.map((a) => ({ id: a.id, campaign_id: a.campaign_id, name: a.name, status: a.status, effective_status: a.effective_status, optimization_goal: a.optimization_goal, daily_budget: minor(a.daily_budget, cur), lifetime_budget: minor(a.lifetime_budget, cur), start_time: ts(a.start_time), end_time: ts(a.end_time), raw: a }))), acc.account_id])
  if (ads.length) await query(`INSERT INTO meta_ads (id, account_id, campaign_id, adset_id, name, status, effective_status, creative_id, thumbnail_url, title, body, preview_url, raw, updated_at)
    SELECT x.id, $2, x.campaign_id, x.adset_id, x.name, x.status, x.effective_status, x.creative_id, x.thumbnail_url, x.title, x.body, x.preview_url, x.raw, now()
    FROM jsonb_to_recordset($1::jsonb) AS x(id text, campaign_id text, adset_id text, name text, status text, effective_status text, creative_id text, thumbnail_url text, title text, body text, preview_url text, raw jsonb)
    ON CONFLICT (id) DO UPDATE SET campaign_id = EXCLUDED.campaign_id, adset_id = EXCLUDED.adset_id, name = EXCLUDED.name, status = EXCLUDED.status,
      effective_status = EXCLUDED.effective_status, creative_id = EXCLUDED.creative_id, thumbnail_url = EXCLUDED.thumbnail_url, title = EXCLUDED.title,
      body = EXCLUDED.body, preview_url = EXCLUDED.preview_url, raw = EXCLUDED.raw, updated_at = now()`,
  [JSON.stringify(ads.map(adRow)), acc.account_id])
  return campaigns.length + adsets.length + ads.length
}
export function adRow(a) {
  const c = a.creative || {}, spec = c.object_story_spec || {}
  const link = spec.link_data || {}, video = spec.video_data || {}
  return {
    id: a.id, campaign_id: a.campaign_id, adset_id: a.adset_id, name: a.name, status: a.status, effective_status: a.effective_status,
    creative_id: c.id || null, thumbnail_url: c.image_url || link.picture || c.thumbnail_url || video.image_url || null,
    title: c.title || link.name || video.title || null, body: c.body || link.message || video.message || null,
    preview_url: a.preview_shareable_link || null, raw: a,
  }
}

// One insights row from Meta into our columns. Actions come as [{action_type, value, 7d_click…}]
export function insightRow(r, attribution = 'ads_manager') {
  const pick = (list) => {
    const m = {}
    for (const a of list || []) {
      const v = attribution === 'ads_manager' ? a.value : (a[attribution] ?? 0)
      m[a.action_type] = Number(v) || 0
    }
    return m
  }
  const actions = pick(r.actions), values = pick(r.action_values)
  const first = (m, types) => { for (const t of types) if (m[t] != null) return m[t]; return 0 }
  return {
    date: r.date_start, ad_id: r.ad_id, platform: r.publisher_platform || 'unknown', campaign_id: r.campaign_id || null, adset_id: r.adset_id || null,
    spend: Number(r.spend) || 0, impressions: Number(r.impressions) || 0, reach: Number(r.reach) || 0, clicks: Number(r.clicks) || 0,
    link_clicks: Number(r.inline_link_clicks) || actions.link_click || 0,
    purchases: first(actions, RESULTS.purchase.types), purchase_value: first(values, RESULTS.purchase.types),
    messages: first(actions, RESULTS.messages.types), leads: first(actions, RESULTS.leads.types),
    actions, action_values: values,
    campaign_name: r.campaign_name, adset_name: r.adset_name, ad_name: r.ad_name,
  }
}
const attributionParams = (s) => (s.attribution === 'ads_manager' ? { use_unified_attribution_setting: true } : { action_attribution_windows: [s.attribution] })

// Figures for one account and date range, replacing what was there. Meta refuses very large answers: the range is halved
async function loadRange(acc, from, to, t, s) {
  let rows
  try {
    rows = await graphAll(`act_${acc.account_id}/insights`, {
      level: 'ad', time_increment: 1, breakdowns: 'publisher_platform', time_range: { since: from, until: to },
      fields: 'date_start,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values',
      ...attributionParams(s),
    }, t, 200)
  } catch (err) {
    if (tooMuchData(err) && from < to) {
      const days = Math.round((new Date(to) - new Date(from)) / 864e5)
      const mid = addDays(from, Math.floor(days / 2))
      return (await loadRange(acc, from, mid, t, s)) + (await loadRange(acc, addDays(mid, 1), to, t, s))
    }
    throw err
  }
  const out = rows.map((r) => insightRow(r, s.attribution))
  // Objects Meta no longer lists (archived, deleted) still get their names, from the figures
  const stub = (k, idKey, nameKey, extra) => [...new Map(out.filter((r) => r[idKey]).map((r) => [r[idKey], { id: r[idKey], name: r[nameKey] || r[idKey], ...extra(r) }])).values()]
  const queries = [
    db().query(`DELETE FROM meta_insights_daily WHERE account_id = $1 AND date BETWEEN $2 AND $3`, [acc.account_id, from, to]),
  ]
  if (out.length) {
    queries.push(db().query(`INSERT INTO meta_campaigns (id, account_id, name) SELECT x.id, $2, x.name FROM jsonb_to_recordset($1::jsonb) AS x(id text, name text) ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(stub('c', 'campaign_id', 'campaign_name', () => ({}))), acc.account_id]))
    queries.push(db().query(`INSERT INTO meta_adsets (id, account_id, campaign_id, name) SELECT x.id, $2, x.campaign_id, x.name FROM jsonb_to_recordset($1::jsonb) AS x(id text, campaign_id text, name text) ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(stub('s', 'adset_id', 'adset_name', (r) => ({ campaign_id: r.campaign_id }))), acc.account_id]))
    queries.push(db().query(`INSERT INTO meta_ads (id, account_id, campaign_id, adset_id, name) SELECT x.id, $2, x.campaign_id, x.adset_id, x.name FROM jsonb_to_recordset($1::jsonb) AS x(id text, campaign_id text, adset_id text, name text) ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify(stub('a', 'ad_id', 'ad_name', (r) => ({ campaign_id: r.campaign_id, adset_id: r.adset_id }))), acc.account_id]))
    queries.push(db().query(`INSERT INTO meta_insights_daily (account_id, date, ad_id, platform, campaign_id, adset_id, spend, impressions, reach, clicks, link_clicks, purchases, purchase_value, messages, leads, actions, action_values)
      SELECT $2, x.date, x.ad_id, x.platform, x.campaign_id, x.adset_id, x.spend, x.impressions, x.reach, x.clicks, x.link_clicks, x.purchases, x.purchase_value, x.messages, x.leads, x.actions, x.action_values
      FROM jsonb_to_recordset($1::jsonb) AS x(date date, ad_id text, platform text, campaign_id text, adset_id text, spend numeric, impressions bigint, reach bigint, clicks bigint, link_clicks bigint, purchases numeric, purchase_value numeric, messages numeric, leads numeric, actions jsonb, action_values jsonb)
      ON CONFLICT (ad_id, date, platform) DO UPDATE SET spend = EXCLUDED.spend, impressions = EXCLUDED.impressions, reach = EXCLUDED.reach, clicks = EXCLUDED.clicks,
        link_clicks = EXCLUDED.link_clicks, purchases = EXCLUDED.purchases, purchase_value = EXCLUDED.purchase_value, messages = EXCLUDED.messages, leads = EXCLUDED.leads,
        actions = EXCLUDED.actions, action_values = EXCLUDED.action_values, campaign_id = EXCLUDED.campaign_id, adset_id = EXCLUDED.adset_id`,
    [JSON.stringify(out.map(({ campaign_name, adset_name, ad_name, ...r }) => r)), acc.account_id]))
  }
  await db().transaction(queries)
  return out.length
}

// Refresh: structure (first call only), the last 3 days, then older months until the history is loaded or time is up
export async function sync({ user = null, budgetMs = 30000, continuing = false, now = Date.now } = {}) {
  const started = now()
  const t = await token()
  const s = settingsOf(await settingsRow())
  const accounts = await sql`SELECT * FROM meta_accounts WHERE enabled ORDER BY sort`
  if (!accounts.length) throw new HttpError(400, 'Pick the ad account to load on Marketing › Settings')
  const [run] = await sql`INSERT INTO meta_sync_runs (by_user, detail) VALUES (${user?.id ?? null}, ${continuing ? 'continued' : 'refresh'}) RETURNING id`
  let rows = 0, more = false
  const progress = []
  try {
    for (const acc of accounts) {
      try {
        const today = todayIn(acc.timezone)
        const target = monthsBack(today, s.historyMonths)
        if (!continuing) rows += await loadStructure(acc, t, s)
        let from = day(acc.loaded_from), to = day(acc.loaded_to)
        if (!continuing || !to) {
          // The last 3 days again (Meta revises them), and any days since the last refresh
          let since = to ? addDays(to, -2) : addDays(today, -2)
          if (since < target) since = target
          rows += await loadRange(acc, since, today, t, s)
          to = today
          if (!from || from > since) from = since
          await sql`UPDATE meta_accounts SET loaded_from = ${from}, loaded_to = ${to} WHERE account_id = ${acc.account_id}`
          await sql`DELETE FROM meta_reach_cache WHERE key LIKE ${`${acc.account_id}|%`} AND value->>'to' >= ${addDays(today, -3)}`
        }
        // Older months, a month at a time, while there is time
        while (from > target && now() - started < budgetMs) {
          const chunkTo = addDays(from, -1)
          const chunkFrom = monthsBack(chunkTo, 0) < target ? target : monthsBack(chunkTo, 0)
          rows += await loadRange(acc, chunkFrom, chunkTo, t, s)
          from = chunkFrom
          await sql`UPDATE meta_accounts SET loaded_from = ${from} WHERE account_id = ${acc.account_id}`
        }
        if (from > target) more = true
        await sql`UPDATE meta_accounts SET last_sync_at = now(), last_error = NULL WHERE account_id = ${acc.account_id}`
        progress.push({ accountId: acc.account_id, name: acc.name, loadedFrom: from, loadedTo: to, target, done: from <= target })
      } catch (err) {
        await sql`UPDATE meta_accounts SET last_error = ${err.message} WHERE account_id = ${acc.account_id}`
        throw err
      }
    }
    // Where the website's orders came from (Shopify); a Shopify problem doesn't stop the Meta figures
    let shopNote = ''
    if (!continuing) {
      try { shopNote = `, ${await syncShopifySources()} website orders checked` } catch (err) { shopNote = `, website orders not read (${err.message})` }
    }
    await sql`UPDATE meta_sync_runs SET finished_at = now(), rows = ${rows}, detail = ${`${continuing ? 'continued' : 'refresh'}${more ? ', more to load' : ''}${shopNote}`} WHERE id = ${run.id}`
  } catch (err) {
    await sql`UPDATE meta_sync_runs SET finished_at = now(), rows = ${rows}, error = ${err.message} WHERE id = ${run.id}`
    throw err
  }
  return { more, rows, accounts: progress }
}

// ── Reach (asked from Meta for the period, cached) ─────────────────────
const RANGE_LEVEL = { account: 'account_id', campaign: 'campaign_id', adset: 'adset_id', ad: 'ad_id' }
async function reachFor(acc, { level, from, to, campaignId = null, platforms }) {
  const key = `${acc.account_id}|${level}|${from}|${to}|${campaignId || ''}|${platforms.join(',')}`
  const settled = to < addDays(todayIn(acc.timezone), -3)
  const [hit] = await sql`SELECT value, fetched_at FROM meta_reach_cache WHERE key = ${key}`
  if (hit && Date.now() - new Date(hit.fetched_at).getTime() < (settled ? 7 * 864e5 : 6 * 3600e3)) return hit.value
  const t = await token()
  const filtering = []
  if (campaignId) filtering.push({ field: 'campaign.id', operator: 'EQUAL', value: campaignId })
  const all = Object.keys(PLATFORMS).every((p) => platforms.includes(p))
  const base = { level, time_range: { since: from, until: to }, fields: `${RANGE_LEVEL[level]},reach,frequency,impressions` }
  // Totals for the platforms shown (a person seen on both is counted once), then each platform
  const totals = await graphAll(`act_${acc.account_id}/insights`, { ...base, filtering: all ? (filtering.length ? filtering : undefined) : [...filtering, { field: 'publisher_platform', operator: 'IN', value: platforms }] }, t, 20)
  const split = await graphAll(`act_${acc.account_id}/insights`, { ...base, breakdowns: 'publisher_platform', filtering: filtering.length ? filtering : undefined }, t, 20)
  const value = { to, objects: {} }
  const obj = (id) => (value.objects[id || 'account'] ??= { reach: null, frequency: null, platforms: {} })
  for (const r of totals) Object.assign(obj(level === 'account' ? 'account' : r[RANGE_LEVEL[level]]), { reach: Number(r.reach) || 0, frequency: Number(r.frequency) || null })
  for (const r of split) obj(level === 'account' ? 'account' : r[RANGE_LEVEL[level]]).platforms[r.publisher_platform] = { reach: Number(r.reach) || 0, frequency: Number(r.frequency) || null }
  await sql`INSERT INTO meta_reach_cache (key, value, fetched_at) VALUES (${key}, ${JSON.stringify(value)}, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, fetched_at = now()`
  return value
}
// Reach must never stop a page: without Meta, it shows as not available
async function reachSafe(acc, opts) {
  try { return { value: await reachFor(acc, opts), error: null } } catch (err) { return { value: null, error: err.message } }
}

// ── Figures for the pages ──────────────────────────────────────────────
const ISO = /^\d{4}-\d{2}-\d{2}$/
function range(q, acc) {
  const today = todayIn(acc?.timezone)
  const to = ISO.test(q.to || '') ? q.to : today
  const from = ISO.test(q.from || '') ? q.from : addDays(to, -29)
  if (from > to) throw new HttpError(400, 'The start date is after the end date')
  return { from, to }
}
async function pickAccount(id) {
  const rows = await sql`SELECT * FROM meta_accounts WHERE enabled ORDER BY sort`
  if (!rows.length) return { acc: null, accounts: [] }
  const acc = rows.find((a) => a.account_id === String(id || '').replace(/^act_/, '')) || rows[0]
  return { acc, accounts: rows.map(accountOut) }
}
const platformList = (q, s) => (q.platform && PLATFORMS[q.platform] ? [q.platform] : s.platforms)

const METRICS = `COALESCE(SUM(spend),0)::float AS spend, COALESCE(SUM(impressions),0)::float AS impressions, COALESCE(SUM(clicks),0)::float AS clicks,
  COALESCE(SUM(link_clicks),0)::float AS link_clicks, COALESCE(SUM(purchases),0)::float AS purchases, COALESCE(SUM(purchase_value),0)::float AS purchase_value,
  COALESCE(SUM(messages),0)::float AS messages, COALESCE(SUM(leads),0)::float AS leads`
// Ratios from the sums, and the "result" the settings chose
export function metricsOut(r = {}, s = DEFAULTS, reach = null) {
  const spend = Number(r.spend) || 0, impressions = Number(r.impressions) || 0, clicks = Number(r.clicks) || 0, link = Number(r.link_clicks) || 0
  const results = Number(r[RESULTS[s.result].column]) || 0
  const div = (a, b) => (b ? a / b : null)
  return {
    spend, impressions, clicks, linkClicks: link, results, purchases: Number(r.purchases) || 0, purchaseValue: Number(r.purchase_value) || 0,
    messages: Number(r.messages) || 0, leads: Number(r.leads) || 0,
    ctr: div(clicks * 100, impressions), cpc: div(spend, clicks), cpm: div(spend * 1000, impressions), costPerResult: div(spend, results),
    roas: div(Number(r.purchase_value) || 0, spend),
    reach: reach?.reach ?? null, frequency: reach?.frequency ?? (reach?.reach ? impressions / reach.reach : null),
  }
}
const freshness = (acc, s) => ({
  lastSyncAt: acc.last_sync_at, loadedFrom: day(acc.loaded_from), loadedTo: day(acc.loaded_to), lastError: acc.last_error,
  historyTarget: monthsBack(todayIn(acc.timezone), s.historyMonths),
  stale: !acc.last_sync_at || Date.now() - new Date(acc.last_sync_at).getTime() > s.refreshHours * 3600e3,
})
const display = (acc, s) => ({ currency: acc.currency, showPkr: s.showPkr && acc.currency !== 'PKR' && !!s.pkrRate, pkrRate: s.pkrRate, result: s.result, resultLabel: RESULTS[s.result].label, attribution: ATTRIBUTION[s.attribution], platforms: s.platforms })

export async function overview(q = {}) {
  const s = settingsOf(await settingsRow())
  const { acc, accounts } = await pickAccount(q.account)
  if (!acc) return { connected: false, accounts: [] }
  const { from, to } = range(q, acc)
  const platforms = platformList(q, s)
  const days = Math.round((new Date(to) - new Date(from)) / 864e5) + 1
  const prevTo = addDays(from, -1), prevFrom = addDays(from, -days)
  const P = [acc.account_id, from, to, platforms]
  const [totals] = await query(`SELECT ${METRICS} FROM meta_insights_daily WHERE account_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4)`, P)
  const [prev] = await query(`SELECT ${METRICS} FROM meta_insights_daily WHERE account_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4)`, [acc.account_id, prevFrom, prevTo, platforms])
  const byPlatform = await query(`SELECT platform, ${METRICS} FROM meta_insights_daily WHERE account_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY platform ORDER BY spend DESC`, P)
  const camps = await query(`SELECT i.campaign_id AS id, c.name, c.effective_status, c.objective, ${METRICS.replace(/SUM\(/g, 'SUM(i.')}
    FROM meta_insights_daily i LEFT JOIN meta_campaigns c ON c.id = i.campaign_id
    WHERE i.account_id = $1 AND i.date BETWEEN $2 AND $3 AND i.platform = ANY($4) GROUP BY i.campaign_id, c.name, c.effective_status, c.objective ORDER BY spend DESC`, P)
  const daily = await query(`SELECT to_char(date, 'YYYY-MM-DD') AS date, campaign_id, SUM(spend)::float AS spend, SUM(${RESULTS[s.result].column})::float AS results
    FROM meta_insights_daily WHERE account_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY date, campaign_id`, P)
  // Spend per day: the 5 biggest campaigns, the rest as "Other"
  const top = camps.slice(0, 5).map((c) => c.id)
  const series = []
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const row = { date: d, results: 0 }
    for (const id of top) row[id] = 0
    row.other = 0
    series.push(row)
  }
  const at = new Map(series.map((r) => [r.date, r]))
  for (const r of daily) { const row = at.get(r.date); if (!row) continue; row[top.includes(r.campaign_id) ? r.campaign_id : 'other'] += r.spend; row.results += r.results || 0 }
  // Orders the CRM recorded from the ad channels in the same days
  const [orders] = s.costPerOrderChannels.length
    ? await sql`SELECT count(*)::int AS n, COALESCE(SUM(amount_pkr), 0)::float AS amount FROM orders
        WHERE order_date BETWEEN ${from} AND ${to} AND channel = ANY(${s.costPerOrderChannels}) AND status NOT IN ('Cancelled', 'Returned')`
    : [{ n: 0, amount: 0 }]
  const reach = await reachSafe(acc, { level: 'account', from, to, platforms })
  const acctReach = reach.value?.objects?.account
  const fromAds = await adOrders(acc, from, to)
  const byCampaignOrders = countBy(fromAds, 'campaignId')
  return {
    connected: true, account: accountOut(acc), accounts, from, to, platform: q.platform || null, display: display(acc, s), freshness: freshness(acc, s),
    totals: metricsOut(totals, s, acctReach), previous: { from: prevFrom, to: prevTo, ...metricsOut(prev, s) },
    byPlatform: byPlatform.map((p) => ({ platform: p.platform, label: PLATFORMS[p.platform] || p.platform, ...metricsOut(p, s, acctReach?.platforms?.[p.platform]) })),
    reachError: reach.error,
    campaigns: camps.slice(0, 8).map((c) => ({ id: c.id, name: c.name || c.id, status: c.effective_status, objective: c.objective, ...metricsOut(c, s), shopOrders: byCampaignOrders.get(c.id)?.orders || 0, shopRevenue: byCampaignOrders.get(c.id)?.revenue || 0 })),
    adOrders: { ...orderSummary(fromAds, Number(totals.spend) || 0, s, acc.currency), list: fromAds },
    series, seriesKeys: [...top.map((id) => ({ key: id, name: camps.find((c) => c.id === id)?.name || id })), ...(camps.length > 5 ? [{ key: 'other', name: 'Other campaigns' }] : [])],
    orders: { count: orders.n, amount: orders.amount, channels: s.costPerOrderChannels, costPerOrder: orders.n ? (Number(totals.spend) || 0) / orders.n : null },
  }
}

const STATUS_FILTER = { active: ['ACTIVE'], paused: ['PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED'], issues: ['WITH_ISSUES', 'DISAPPROVED', 'PENDING_BILLING_INFO'] }
export async function campaigns(q = {}) {
  const s = settingsOf(await settingsRow())
  const { acc, accounts } = await pickAccount(q.account)
  if (!acc) return { connected: false, accounts: [] }
  const { from, to } = range(q, acc)
  const platforms = platformList(q, s)
  const rows = await query(`SELECT c.*, m.* FROM meta_campaigns c
    LEFT JOIN (SELECT campaign_id, ${METRICS} FROM meta_insights_daily WHERE account_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY campaign_id) m ON m.campaign_id = c.id
    WHERE c.account_id = $1 AND (m.campaign_id IS NOT NULL OR c.effective_status = 'ACTIVE') ORDER BY COALESCE(m.spend, 0) DESC, c.name`, [acc.account_id, from, to, platforms])
  const counts = await sql`SELECT campaign_id, count(*)::int AS adsets FROM meta_adsets WHERE account_id = ${acc.account_id} GROUP BY campaign_id`
  const adsetCount = new Map(counts.map((r) => [r.campaign_id, r.adsets]))
  const reach = await reachSafe(acc, { level: 'campaign', from, to, platforms })
  const want = STATUS_FILTER[q.status]
  const shop = countBy(await adOrders(acc, from, to), 'campaignId')
  const list = rows.filter((c) => !want || want.includes(c.effective_status)).map((c) => ({
    ...structureOut(c), objective: c.objective, adsets: adsetCount.get(c.id) || 0,
    ...metricsOut(c, s, reach.value?.objects?.[c.id]),
    shopOrders: shop.get(c.id)?.orders || 0, shopRevenue: shop.get(c.id)?.revenue || 0,
  }))
  return { connected: true, account: accountOut(acc), accounts, from, to, platform: q.platform || null, display: display(acc, s), freshness: freshness(acc, s), reachError: reach.error, campaigns: list }
}
const structureOut = (r) => ({
  id: r.id, name: r.name, status: r.status, effectiveStatus: r.effective_status, dailyBudget: r.daily_budget == null ? null : Number(r.daily_budget),
  lifetimeBudget: r.lifetime_budget == null ? null : Number(r.lifetime_budget), start: r.start_time, stop: r.stop_time ?? r.end_time ?? null,
})

export async function campaign(id, q = {}) {
  const s = settingsOf(await settingsRow())
  const [c] = await sql`SELECT * FROM meta_campaigns WHERE id = ${String(id)}`
  if (!c) throw new HttpError(404, 'Campaign not found')
  const [acc] = await sql`SELECT * FROM meta_accounts WHERE account_id = ${c.account_id}`
  const { from, to } = range(q, acc)
  const platforms = platformList(q, s)
  const P = [c.id, from, to, platforms]
  const [totals] = await query(`SELECT ${METRICS} FROM meta_insights_daily WHERE campaign_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4)`, P)
  const byPlatform = await query(`SELECT platform, ${METRICS} FROM meta_insights_daily WHERE campaign_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY platform ORDER BY spend DESC`, P)
  const adsets = await query(`SELECT a.*, m.* FROM meta_adsets a
    LEFT JOIN (SELECT adset_id, ${METRICS} FROM meta_insights_daily WHERE campaign_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY adset_id) m ON m.adset_id = a.id
    WHERE a.campaign_id = $1 ORDER BY COALESCE(m.spend, 0) DESC, a.name`, P)
  const ads = await query(`SELECT a.*, m.* FROM meta_ads a
    LEFT JOIN (SELECT ad_id, ${METRICS} FROM meta_insights_daily WHERE campaign_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY ad_id) m ON m.ad_id = a.id
    WHERE a.campaign_id = $1 ORDER BY COALESCE(m.spend, 0) DESC, a.name`, P)
  const daily = await query(`SELECT to_char(date, 'YYYY-MM-DD') AS date, ${METRICS} FROM meta_insights_daily WHERE campaign_id = $1 AND date BETWEEN $2 AND $3 AND platform = ANY($4) GROUP BY date ORDER BY date`, P)
  const reachC = await reachSafe(acc, { level: 'campaign', from, to, campaignId: c.id, platforms })
  const reachS = await reachSafe(acc, { level: 'adset', from, to, campaignId: c.id, platforms })
  const reachA = await reachSafe(acc, { level: 'ad', from, to, campaignId: c.id, platforms })
  const cReach = reachC.value?.objects?.[c.id]
  const fromAds = await adOrders(acc, from, to, c.id)
  const byAdset = countBy(fromAds, 'adsetId'), byAd = countBy(fromAds, 'adId')
  const series = []
  const at = new Map(daily.map((d) => [d.date, d]))
  for (let d = from; d <= to; d = addDays(d, 1)) { const r = at.get(d); series.push({ date: d, spend: Number(r?.spend) || 0, results: Number(r?.[RESULTS[s.result].column]) || 0 }) }
  return {
    account: accountOut(acc), from, to, platform: q.platform || null, display: display(acc, s), freshness: freshness(acc, s),
    reachError: reachC.error || reachS.error || reachA.error,
    campaign: { ...structureOut(c), objective: c.objective, ...metricsOut(totals, s, cReach) },
    byPlatform: byPlatform.map((p) => ({ platform: p.platform, label: PLATFORMS[p.platform] || p.platform, ...metricsOut(p, s, cReach?.platforms?.[p.platform]) })),
    adsets: adsets.map((a) => ({ ...structureOut(a), optimizationGoal: a.optimization_goal, ...metricsOut(a, s, reachS.value?.objects?.[a.id]), shopOrders: byAdset.get(a.id)?.orders || 0, shopRevenue: byAdset.get(a.id)?.revenue || 0 })),
    ads: ads.map((a) => ({
      id: a.id, name: a.name, adsetId: a.adset_id, status: a.status, effectiveStatus: a.effective_status,
      thumbnail: a.thumbnail_url, title: a.title, body: a.body, previewUrl: a.preview_url,
      ...metricsOut(a, s, reachA.value?.objects?.[a.id]), shopOrders: byAd.get(a.id)?.orders || 0, shopRevenue: byAd.get(a.id)?.revenue || 0,
    })),
    adOrders: { ...orderSummary(fromAds, Number(totals.spend) || 0, s, acc.currency), list: fromAds },
    series,
    adsManagerUrl: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${acc.account_id}&selected_campaign_ids=${c.id}`,
  }
}

// ── Pixel check (Meta settings) ─────────────────────────────────────────
// Which pixel each active ad set optimises for, and what each pixel received in the last 7 days, event by event:
// a pixel with add-to-carts and no Purchase is why Meta reports no purchases while Shopify has ad orders
export function sumPixelStats(body) {
  const counts = {}
  for (const bucket of body?.data || []) for (const e of bucket.data || []) counts[e.value] = (counts[e.value] || 0) + (Number(e.count) || 0)
  return counts
}
export async function pixelCheck({ days = 7 } = {}) {
  const t = await token()
  const accounts = await sql`SELECT account_id, name FROM meta_accounts WHERE enabled ORDER BY sort`
  const since = Math.floor(Date.now() / 1000) - days * 86400
  const out = []
  for (const a of accounts) {
    const acc = { accountId: a.account_id, name: a.name, pixels: [], error: null }
    let pixels = [], adsets = []
    try { pixels = await graphAll(`act_${a.account_id}/adspixels`, { fields: 'id,name,last_fired_time,is_unavailable' }, t, 5) } catch (err) { acc.error = err.message }
    try { adsets = await graphAll(`act_${a.account_id}/adsets`, { fields: 'id,name,promoted_object', effective_status: ['ACTIVE'] }, t, 5) } catch (err) { acc.error ??= err.message }
    const used = new Map()
    for (const s of adsets) {
      const p = s.promoted_object?.pixel_id
      if (!p) continue
      if (!used.has(p)) used.set(p, [])
      used.get(p).push({ adset: s.name, event: s.promoted_object.custom_event_type || null })
    }
    const ids = [...new Set([...pixels.map((p) => p.id), ...used.keys()])]
    for (const id of ids) {
      const p = pixels.find((x) => x.id === id) || { id }
      const row = { id, name: p.name || null, lastFired: p.last_fired_time || null, unavailable: !!p.is_unavailable, usedBy: used.get(id) || [], events: null, error: null }
      try { row.events = sumPixelStats(await graph(`${id}/stats`, { aggregation: 'event', start_time: since }, t)) } catch (err) { row.error = err.message }
      acc.pixels.push(row)
    }
    out.push(acc)
  }
  return { days, accounts: out }
}

// ── Website orders from the ads (Shopify, migration 039) ───────────────
// Meta adds the ad's IDs to every link (utm_campaign = campaign, utm_term = ad set, utm_content = ad) and Shopify keeps
// them on the order's visits. That matches a sale to its ad even when the pixel sends Meta no Purchase.
const SHOPIFY_ORDERS = `query($q: String, $after: String) { orders(first: 100, after: $after, query: $q, sortKey: CREATED_AT) {
  pageInfo { hasNextPage endCursor }
  nodes { id name createdAt cancelledAt displayFinancialStatus totalPriceSet { shopMoney { amount currencyCode } }
    lineItems(first: 10) { nodes { name quantity } }
    customerJourneySummary { daysToConversion
      firstVisit { source referrerUrl landingPage utmParameters { source medium campaign content term } }
      lastVisit { source referrerUrl landingPage utmParameters { source medium campaign content term } } } } } }`
const metaId = (v) => (/^\d{6,}$/.test(String(v || '').trim()) ? String(v).trim() : null)
export function orderSource(o) {
  const j = o.customerJourneySummary || {}
  const visit = (v) => {
    const u = v?.utmParameters || {}
    let p = {}
    try { const q = new URL(v?.landingPage || '', 'https://shop.invalid').searchParams; p = { source: q.get('utm_source'), medium: q.get('utm_medium'), campaign: q.get('utm_campaign'), content: q.get('utm_content'), term: q.get('utm_term') } } catch { /* no landing page */ }
    const g = (k) => u[k] || p[k] || null
    return { source: g('source') || v?.source || null, medium: g('medium'), campaign: metaId(g('campaign')), adset: metaId(g('term')), ad: metaId(g('content')), referrer: v?.referrerUrl || null }
  }
  const l = visit(j.lastVisit), f = visit(j.firstVisit)
  return {
    shopify_order_id: o.id, name: o.name, created_at: o.createdAt, cancelled: !!o.cancelledAt, financial_status: o.displayFinancialStatus || null,
    total: Number(o.totalPriceSet?.shopMoney?.amount) || 0, currency: o.totalPriceSet?.shopMoney?.currencyCode || null,
    last_source: l.source, last_medium: l.medium, last_campaign: l.campaign, last_adset: l.adset, last_ad: l.ad, last_referrer: l.referrer,
    first_source: f.source, first_medium: f.medium, first_campaign: f.campaign, first_adset: f.adset, first_ad: f.ad,
    days_to_order: j.daysToConversion ?? null,
    // What was bought ("Neel - M"), kept with the visits
    raw: { ...j, lineItems: (o.lineItems?.nodes || []).map((i) => ({ name: i.name, quantity: i.quantity })) },
  }
}
// The last 60 days, every refresh (all Shopify allows; a few hundred orders at most): cancellations and payments change
export async function syncShopifySources({ gql = null } = {}) {
  const run = gql || (await import('./shopify.js')).gql
  const since = new Date(Date.now() - 60 * 864e5).toISOString()
  const rows = []
  let after = null
  for (let page = 0; page < 30; page++) {
    const r = await run(SHOPIFY_ORDERS, { q: `created_at:>=${since}`, after })
    rows.push(...(r.orders?.nodes || []).map(orderSource))
    if (!r.orders?.pageInfo?.hasNextPage) break
    after = r.orders.pageInfo.endCursor
  }
  if (rows.length) await query(`INSERT INTO shopify_order_sources (shopify_order_id, name, created_at, cancelled, financial_status, total, currency,
      last_source, last_medium, last_campaign, last_adset, last_ad, last_referrer, first_source, first_medium, first_campaign, first_adset, first_ad, days_to_order, raw, updated_at)
    SELECT x.shopify_order_id, x.name, x.created_at, x.cancelled, x.financial_status, x.total, x.currency, x.last_source, x.last_medium, x.last_campaign, x.last_adset, x.last_ad,
      x.last_referrer, x.first_source, x.first_medium, x.first_campaign, x.first_adset, x.first_ad, x.days_to_order, x.raw, now()
    FROM jsonb_to_recordset($1::jsonb) AS x(shopify_order_id text, name text, created_at timestamptz, cancelled boolean, financial_status text, total numeric, currency text,
      last_source text, last_medium text, last_campaign text, last_adset text, last_ad text, last_referrer text, first_source text, first_medium text, first_campaign text,
      first_adset text, first_ad text, days_to_order int, raw jsonb)
    ON CONFLICT (shopify_order_id) DO UPDATE SET name = EXCLUDED.name, cancelled = EXCLUDED.cancelled, financial_status = EXCLUDED.financial_status, total = EXCLUDED.total,
      currency = EXCLUDED.currency, last_source = EXCLUDED.last_source, last_medium = EXCLUDED.last_medium, last_campaign = EXCLUDED.last_campaign, last_adset = EXCLUDED.last_adset,
      last_ad = EXCLUDED.last_ad, last_referrer = EXCLUDED.last_referrer, first_source = EXCLUDED.first_source, first_medium = EXCLUDED.first_medium,
      first_campaign = EXCLUDED.first_campaign, first_adset = EXCLUDED.first_adset, first_ad = EXCLUDED.first_ad, days_to_order = EXCLUDED.days_to_order, raw = EXCLUDED.raw, updated_at = now()`,
  [JSON.stringify(rows)])
  return rows.length
}

// Orders (not cancelled) whose visits carry one of this account's campaigns: the last visit's ad first (last click),
// else the first visit's (the buyer first came from an ad, then came back another way)
async function adOrders(acc, from, to, campaignId = null) {
  const rows = await query(`SELECT o.name, o.shopify_order_id, o.created_at, o.financial_status, o.total::float AS total, o.currency, o.days_to_order,
      o.raw->'lineItems' AS items, o.last_ad, o.first_ad, o.last_campaign, o.first_campaign, crm.id AS crm_id, crm.order_number AS crm_number,
      CASE WHEN lc.id IS NOT NULL THEN 'last' ELSE 'first' END AS touch,
      COALESCE(lc.id, fc.id) AS campaign_id, COALESCE(lc.name, fc.name) AS campaign_name,
      CASE WHEN lc.id IS NOT NULL THEN o.last_adset ELSE o.first_adset END AS adset_id,
      CASE WHEN lc.id IS NOT NULL THEN o.last_ad ELSE o.first_ad END AS ad_id
    FROM shopify_order_sources o
    LEFT JOIN meta_campaigns lc ON lc.id = o.last_campaign AND lc.account_id = $1
    LEFT JOIN meta_campaigns fc ON fc.id = o.first_campaign AND fc.account_id = $1
    LEFT JOIN orders crm ON crm.shopify_order_id::text = regexp_replace(o.shopify_order_id, '^.*/', '')
    WHERE (lc.id IS NOT NULL OR fc.id IS NOT NULL) AND NOT o.cancelled
      AND (o.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN $2::date AND $3::date
      AND ($4::text IS NULL OR COALESCE(lc.id, fc.id) = $4)
    ORDER BY o.created_at DESC`, [acc.account_id, from, to, campaignId])
  const ids = (k) => [...new Set(rows.map((r) => r[k]).filter(Boolean))]
  const names = new Map()
  if (rows.length) {
    const adIds = [...new Set(rows.flatMap((r) => [r.last_ad, r.first_ad]).filter(Boolean))]
    for (const r of await sql`SELECT id, name FROM meta_ads WHERE id = ANY(${adIds})`) names.set(r.id, r.name)
    for (const r of await sql`SELECT id, name FROM meta_adsets WHERE id = ANY(${ids('adset_id')})`) names.set(r.id, r.name)
  }
  const shop = process.env.SHOPIFY_SHOP
  return rows.map((r) => {
    const shopifyId = String(r.shopify_order_id || '').replace(/^.*\//, '')
    // The buyer's first visit, when it was another ad than the click that ended in the order
    const firstAd = r.touch === 'last' && r.first_ad && r.first_ad !== r.last_ad ? { adId: r.first_ad, adName: names.get(r.first_ad) || null, other: r.first_campaign !== r.last_campaign } : null
    return {
      name: r.name, createdAt: r.created_at, status: r.financial_status, total: r.total, currency: r.currency || 'PKR', daysToOrder: r.days_to_order, touch: r.touch,
      campaignId: r.campaign_id, campaignName: r.campaign_name, adsetId: r.adset_id, adsetName: names.get(r.adset_id) || null, adId: r.ad_id, adName: names.get(r.ad_id) || null,
      firstAd, items: Array.isArray(r.items) ? r.items : [],
      crmOrderId: r.crm_id || null, crmOrderNumber: r.crm_number || null,
      shopifyUrl: shop && shopifyId ? `https://${shop}/admin/orders/${shopifyId}` : null,
    }
  })
}
// Count, sales and return on the spend. Sales are in the shop's currency; spend in the ad account's: ROAS needs the PKR rate
export function orderSummary(list, spend, s, accountCurrency) {
  const revenue = list.reduce((a, o) => a + o.total, 0)
  const currency = list[0]?.currency || 'PKR'
  const spendInShop = accountCurrency === currency ? spend : (s.pkrRate && currency === 'PKR' ? spend * s.pkrRate : null)
  return {
    count: list.length, lastClick: list.filter((o) => o.touch === 'last').length, firstVisit: list.filter((o) => o.touch === 'first').length,
    revenue, currency, costPerOrder: list.length ? spend / list.length : null, roas: spendInShop ? revenue / spendInShop : null,
  }
}
const countBy = (list, key) => { const m = new Map(); for (const o of list) { const k = o[key]; if (!k) continue; const x = m.get(k) || { orders: 0, revenue: 0 }; x.orders++; x.revenue += o.total; m.set(k, x) } return m }

// Who besides owners may open Marketing (Settings › Who can see Marketing); read by lib/auth.js
export async function viewerRoles() {
  try { const [r] = await sql`SELECT settings->'viewerRoles' AS roles FROM meta_settings WHERE id = 1`; return Array.isArray(r?.roles) ? r.roles : [] } catch { return [] }
}
