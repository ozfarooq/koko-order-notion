// Marketing › Meta ads with the database (lib/meta.js, migration 038): connect, load, backfill and the pages' figures.
// Meta is never called: fetch is replaced by a fake Graph API at graph.test with one made-up ad account.
// Runs ONLY on koko_finance_dev, and leaves the meta_* tables empty. Run: npm run test:finance
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

const devUrl = process.env.FINANCE_DEV_DATABASE_URL
if (!devUrl || new URL(devUrl).pathname !== '/koko_finance_dev') throw new Error('FINANCE_DEV_DATABASE_URL must point at koko_finance_dev')
process.env.DATABASE_URL = devUrl
process.env.META_GRAPH_URL = 'https://graph.test'
process.env.SETTINGS_KEY = 'test-settings-key'

const { neon } = await import('@neondatabase/serverless')
const meta = await import('../../lib/meta.js')
const sql = neon(devUrl)

const TOKEN = 'EAAtest' + 'k'.repeat(80)
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const OLD_DAY = addDays(TODAY, -20)          // the archived ad ran only on this day

// ── Fake Graph ──
const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
const calls = []
let refusedBig = 0
const days = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out }
function insights(p) {
  const range = JSON.parse(p.time_range)
  if (p.level === 'ad' && p.time_increment) {
    // Meta refuses more than 40 days at once: the loader has to halve the range
    if (days(range.since, range.until).length > 40) { refusedBig++; return { error: { code: 1, message: 'Please reduce the amount of data you\'re asking for, then retry your request' } } }
    const rows = []
    for (const d of days(range.since, range.until)) {
      rows.push({ date_start: d, campaign_id: 'C1', campaign_name: 'Winter edit', adset_id: 'S1', adset_name: 'Lahore women', ad_id: 'A1', ad_name: 'Velvet reel', publisher_platform: 'facebook',
        spend: '10.00', impressions: '1000', reach: '600', clicks: '20', inline_link_clicks: '12', actions: [{ action_type: 'link_click', value: '12' }] })
      rows.push({ date_start: d, campaign_id: 'C1', campaign_name: 'Winter edit', adset_id: 'S1', adset_name: 'Lahore women', ad_id: 'A1', ad_name: 'Velvet reel', publisher_platform: 'instagram',
        spend: '5.00', impressions: '800', reach: '500', clicks: '30', inline_link_clicks: '18', actions: [{ action_type: 'omni_purchase', value: '1' }, { action_type: 'purchase', value: '1' }],
        action_values: [{ action_type: 'omni_purchase', value: '40' }] })
      if (d === OLD_DAY) rows.push({ date_start: d, campaign_id: 'C9', campaign_name: 'Old sale', adset_id: 'S9', adset_name: 'Old set', ad_id: 'A9', ad_name: 'Old ad', publisher_platform: 'instagram', spend: '7.00', impressions: '100', reach: '90', clicks: '1' })
    }
    return rows
  }
  // Reach for the period: the total is less than the platforms added up (people on both count once)
  const idKey = { account: 'account_id', campaign: 'campaign_id', adset: 'adset_id', ad: 'ad_id' }[p.level]
  const id = { account: '111', campaign: 'C1', adset: 'S1', ad: 'A1' }[p.level]
  if (p.breakdowns) return [{ [idKey]: id, publisher_platform: 'facebook', reach: '500', frequency: '2' }, { [idKey]: id, publisher_platform: 'instagram', reach: '400', frequency: '2' }]
  return [{ [idKey]: id, reach: '777', frequency: '2.5' }]
}
const realFetch = globalThis.fetch
before(async () => {
  await clean()
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url)
    if (u.host !== 'graph.test') return realFetch(url, init)
    const p = Object.fromEntries(u.searchParams)
    calls.push({ path: u.pathname.replace(/^\/v[\d.]+/, ''), p, auth: init.headers?.Authorization })
    if (init.headers?.Authorization !== `Bearer ${TOKEN}`) return json({ error: { code: 190, message: 'Invalid OAuth access token' } }, 400)
    const path = u.pathname.replace(/^\/v[\d.]+/, '')
    let data
    if (path === '/me') return json({ id: '9', name: 'Test System User' })
    if (path === '/me/adaccounts') data = [{ account_id: '111', name: 'Test Ads', currency: 'USD', timezone_name: 'Asia/Karachi', account_status: 1 }]
    else if (path === '/act_111') return json({ account_id: '111', name: 'Test Ads', currency: 'USD', timezone_name: 'Asia/Karachi', account_status: 1 })
    else if (path === '/act_111/campaigns') data = [{ id: 'C1', name: 'Winter edit', status: 'ACTIVE', effective_status: 'ACTIVE', objective: 'OUTCOME_SALES', daily_budget: '1500' }]
    else if (path === '/act_111/adsets') data = [{ id: 'S1', name: 'Lahore women', campaign_id: 'C1', status: 'ACTIVE', effective_status: 'ACTIVE', optimization_goal: 'OFFSITE_CONVERSIONS' }]
    else if (path === '/act_111/ads') data = [{ id: 'A1', name: 'Velvet reel', campaign_id: 'C1', adset_id: 'S1', status: 'ACTIVE', effective_status: 'ACTIVE', creative: { id: 'CR1', thumbnail_url: 'https://img.test/a1.jpg', body: 'Hand-finished velvet' } }]
    else if (path === '/act_111/insights') { data = insights(p); if (data.error) return json(data, 400) }
    else return json({ error: { code: 100, message: `Unsupported get request ${path}` } }, 400)
    // Pages of 25, as Meta pages with paging.next
    const at = Number(p.after || 0), page = data.slice(at, at + 25)
    const next = at + 25 < data.length ? `https://graph.test/v26.0${path}?${new URLSearchParams({ ...p, after: String(at + 25) })}` : undefined
    return json({ data: page, paging: next ? { next } : {} })
  }
})
async function clean() {
  await sql`DELETE FROM meta_insights_daily`; await sql`DELETE FROM meta_ads`; await sql`DELETE FROM meta_adsets`; await sql`DELETE FROM meta_campaigns`
  await sql`DELETE FROM meta_reach_cache`; await sql`DELETE FROM meta_sync_runs`; await sql`DELETE FROM meta_accounts`; await sql`DELETE FROM shopify_order_sources`
  await sql`UPDATE meta_settings SET token_enc = NULL, token_last4 = NULL, token_set_at = NULL, token_set_by = NULL, token_user = NULL, settings = '{}' WHERE id = 1`
}
after(async () => { globalThis.fetch = realFetch; await clean() })

test('connecting: a wrong token is refused by Meta; the right one is kept encrypted and the only ad account is picked', async () => {
  await assert.rejects(meta.setToken('EAAwrong' + 'x'.repeat(60)), /no longer accepts the access token/)
  await assert.rejects(meta.setToken('hello'), /doesn't look like a Meta access token/)
  const r = await meta.setToken(TOKEN)
  assert.equal(r.tokenUser, 'Test System User'); assert.equal(r.tokenLast4, 'kkkk'); assert.equal(r.tokenReadable, true)
  assert.deepEqual(r.accounts.map((a) => [a.accountId, a.enabled, a.currency]), [['111', true, 'USD']])
  const [row] = await sql`SELECT token_enc FROM meta_settings`
  assert.ok(!row.token_enc.includes('EAA'), 'not stored in plain text')
  assert.ok(!JSON.stringify(r).includes(TOKEN), 'never sent back')
  const t = await meta.testConnection()
  assert.equal(t.accounts[0].ok, true)
})

test('the first refresh loads the structure and recent days; then history in halves when Meta asks for less, with archived ads named', async () => {
  await meta.saveSettings({ historyMonths: 2 })
  const first = await meta.sync({ budgetMs: 0 })
  assert.equal(first.more, true, 'history still to load')
  const [acc] = await sql`SELECT to_char(loaded_from, 'YYYY-MM-DD') AS f, to_char(loaded_to, 'YYYY-MM-DD') AS t FROM meta_accounts`
  assert.deepEqual([acc.f, acc.t], [addDays(TODAY, -2), TODAY])
  const [c1] = await sql`SELECT daily_budget::float AS b, effective_status FROM meta_campaigns WHERE id = 'C1'`
  assert.deepEqual([c1.b, c1.effective_status], [15, 'ACTIVE'], 'budget from minor units')
  let r = first, rounds = 0
  while (r.more && rounds++ < 10) r = await meta.sync({ continuing: true, budgetMs: 60000 })
  assert.equal(r.more, false)
  assert.equal(r.accounts[0].loadedFrom, r.accounts[0].target)
  const [old] = await sql`SELECT name FROM meta_campaigns WHERE id = 'C9'`
  assert.equal(old.name, 'Old sale', 'an archived campaign gets its name from the figures')
  // Every day loaded exactly once per ad and platform
  const [{ n, d }] = await sql`SELECT count(*)::int AS n, count(DISTINCT date)::int AS d FROM meta_insights_daily WHERE ad_id = 'A1'`
  assert.equal(n, d * 2)
  assert.ok(calls.some((c) => c.p.after), 'pages followed')
  // A second refresh rereads only the last days
  calls.length = 0
  await meta.sync({ budgetMs: 60000 })
  const ranges = calls.filter((c) => c.path === '/act_111/insights' && c.p.time_increment).map((c) => JSON.parse(c.p.time_range))
  assert.deepEqual(ranges.map((x) => x.until), [TODAY]); assert.equal(ranges[0].since, addDays(TODAY, -2))
})

test("the overview: sums by platform, Meta's reach for the period (not added up), the chosen result, the period before", async () => {
  const from = addDays(TODAY, -29)
  const o = await meta.overview({ from, to: TODAY })
  assert.equal(o.connected, true); assert.equal(o.display.currency, 'USD')
  assert.equal(o.totals.spend, 30 * 15 + 7, '30 days × (10 + 5), and the old ad')
  assert.equal(o.totals.reach, 777, 'reach from Meta, not the 30 days or the two platforms added up')
  assert.equal(o.totals.results, 30, 'one purchase a day on Instagram (omni_purchase, not counted twice)')
  assert.equal(o.totals.purchaseValue, 1200)
  const ig = o.byPlatform.find((p) => p.platform === 'instagram')
  assert.deepEqual([ig.spend, ig.reach], [30 * 5 + 7, 400])
  assert.equal(o.series.length, 30)
  assert.equal(o.series.find((s) => s.date === OLD_DAY).C9, 7, 'one of the five biggest campaigns: its own bar, not "Other"')
  assert.equal(o.campaigns[0].id, 'C1')
  assert.ok(o.previous.spend > 0, 'the 30 days before are loaded too (2 months of history)')
  const fb = await meta.overview({ from, to: TODAY, platform: 'facebook' })
  assert.equal(fb.totals.spend, 300); assert.equal(fb.totals.results, 0)
  // Results as link clicks instead: the same rows, no reload
  await meta.saveSettings({ result: 'link_clicks' })
  assert.equal((await meta.overview({ from, to: TODAY })).totals.results, 30 * 30)
  await meta.saveSettings({ result: 'purchase' })
})

test('campaigns and one campaign: figures per campaign, ad set and ad, with the picture and the Ads Manager link', async () => {
  const from = addDays(TODAY, -6)
  const list = await meta.campaigns({ from, to: TODAY })
  assert.deepEqual(list.campaigns.map((c) => c.id), ['C1'], 'the archived campaign did not run this week')
  assert.equal(list.campaigns[0].spend, 105); assert.equal(list.campaigns[0].reach, 777)
  assert.deepEqual((await meta.campaigns({ from, to: TODAY, status: 'paused' })).campaigns, [])
  const c = await meta.campaign('C1', { from, to: TODAY })
  assert.equal(c.campaign.spend, 105); assert.equal(c.campaign.results, 7); assert.equal(c.campaign.costPerResult, 15)
  assert.equal(c.adsets[0].reach, 777); assert.equal(c.ads[0].thumbnail, 'https://img.test/a1.jpg'); assert.equal(c.ads[0].body, 'Hand-finished velvet')
  assert.equal(c.series.length, 7)
  assert.match(c.adsManagerUrl, /act=111&selected_campaign_ids=C1/)
  await assert.rejects(meta.campaign('NOPE', {}), /Campaign not found/)
})

test('settings: the attribution window reloads the figures; Marketing can be opened by roles the owner picks', async () => {
  await meta.saveSettings({ attribution: '7d_click', viewerRoles: ['manager'] })
  const [acc] = await sql`SELECT loaded_from, loaded_to FROM meta_accounts`
  assert.deepEqual([acc.loaded_from, acc.loaded_to], [null, null], 'loaded again on the next refresh')
  assert.deepEqual(await meta.viewerRoles(), ['manager'])
  await meta.sync({ budgetMs: 0 })
  const run = calls.filter((c) => c.path === '/act_111/insights' && c.p.time_increment).at(-1)
  assert.equal(run.p.action_attribution_windows, '["7d_click"]')
})

test("website orders: matched to the ad from Shopify's visit (last click, else first visit), cancelled ones left out", async () => {
  const CAMP = '120000000000001', SET = '120000000000002', AD = '120000000000003'
  await sql`INSERT INTO meta_campaigns (id, account_id, name, effective_status) VALUES (${CAMP}, '111', 'Eid sale', 'ACTIVE')`
  await sql`INSERT INTO meta_adsets (id, account_id, campaign_id, name) VALUES (${SET}, '111', ${CAMP}, 'Broad')`
  await sql`INSERT INTO meta_ads (id, account_id, campaign_id, adset_id, name) VALUES (${AD}, '111', ${CAMP}, ${SET}, 'Velvet video')`
  const paid = { source: 'ig', medium: 'paid', campaign: CAMP, content: AD, term: SET }
  const at = (d) => `${addDays(TODAY, -d)}T10:00:00Z`
  const order = (id, name, d, total, journey, cancelled = false) => ({ id: `gid://shopify/Order/${id}`, name, createdAt: at(d), cancelledAt: cancelled ? at(d) : null,
    displayFinancialStatus: 'PAID', totalPriceSet: { shopMoney: { amount: String(total), currencyCode: 'PKR' } }, customerJourneySummary: journey,
    lineItems: { nodes: [{ name: `Piece ${id} - M`, quantity: 1 }] } })
  const orders = [
    order(1, 'T-1', 2, 14500, { daysToConversion: 1, lastVisit: { source: 'Instagram', utmParameters: paid }, firstVisit: { source: 'Instagram', utmParameters: paid } }),
    order(2, 'T-2', 3, 12000, { lastVisit: { source: 'Instagram', utmParameters: { source: 'ig', medium: 'social', content: 'link_in_bio' } }, firstVisit: { source: 'Instagram', landingPage: `/products/x?utm_source=ig&utm_medium=paid&utm_campaign=${CAMP}&utm_content=${AD}&utm_term=${SET}` } }),
    order(3, 'T-3', 4, 30500, { lastVisit: { source: 'Instagram', utmParameters: paid } }, true),
    order(4, 'T-4', 5, 16000, { lastVisit: { source: 'direct' } }),
  ]
  const asked = []
  const gql = async (q, v) => { asked.push(v); return v.after ? { orders: { nodes: orders.slice(2), pageInfo: { hasNextPage: false } } } : { orders: { nodes: orders.slice(0, 2), pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }
  assert.equal(await meta.syncShopifySources({ gql }), 4)
  assert.match(asked[0].q, /^created_at:>=/); assert.equal(asked[1].after, 'c1')
  const [t2] = await sql`SELECT last_campaign, first_campaign, first_ad, first_adset FROM shopify_order_sources WHERE name = 'T-2'`
  assert.deepEqual([t2.last_campaign, t2.first_campaign, t2.first_ad, t2.first_adset], [null, CAMP, AD, SET], 'the IDs read from the landing page when Shopify has no UTM fields')

  await meta.saveSettings({ attribution: 'ads_manager', pkrRate: 75 })
  const o = await meta.overview({ from: addDays(TODAY, -6), to: TODAY })
  assert.equal(o.adOrders.count, 2, 'the cancelled and the direct order are not counted')
  assert.deepEqual([o.adOrders.lastClick, o.adOrders.firstVisit, o.adOrders.revenue], [1, 1, 26500])
  assert.equal(o.adOrders.list[0].adName, 'Velvet video'); assert.equal(o.adOrders.list[0].campaignName, 'Eid sale')
  assert.deepEqual(o.adOrders.list[0].items, [{ name: 'Piece 1 - M', quantity: 1 }], 'what was bought, which can be another piece than the ad shows')
  assert.equal(o.adOrders.list[0].crmOrderId, null, 'not in the CRM')
  if (process.env.SHOPIFY_SHOP) assert.equal(o.adOrders.list[0].shopifyUrl, `https://${process.env.SHOPIFY_SHOP}/admin/orders/1`)
  assert.equal(o.adOrders.roas, 26500 / (o.totals.spend * 75), 'sales against spend at the PKR rate')
  const c = await meta.campaign(CAMP, { from: addDays(TODAY, -6), to: TODAY })
  assert.equal(c.adOrders.count, 2); assert.equal(c.ads.find((a) => a.id === AD).shopOrders, 2); assert.equal(c.adsets[0].shopOrders, 2)
  const list = await meta.campaigns({ from: addDays(TODAY, -6), to: TODAY })
  assert.equal(list.campaigns.find((x) => x.id === CAMP).shopOrders, 2)
})
