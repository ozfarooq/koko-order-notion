// Marketing › Meta ads (lib/meta.js): the parts that need no database. Meta is never called: fetch is replaced by a fake
// Graph API at graph.test. Names and figures are made up. Run: npm run test:finance
import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.META_GRAPH_URL = 'https://graph.test'
process.env.SETTINGS_KEY = 'test-settings-key'
const meta = await import('../../lib/meta.js')

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
function fakeGraph(handler) {
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url)
    calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), auth: init.headers?.Authorization })
    return handler(u, calls.length)
  }
  return { calls, restore: () => { globalThis.fetch = real } }
}

test('the token is sealed with the server key and only opens with it', () => {
  const t = 'EAAtest' + 'x'.repeat(60)
  const sealed = meta.sealToken(t)
  assert.ok(!sealed.includes(t) && !sealed.includes('EAA'), 'the token is not in the sealed text')
  assert.equal(meta.openToken(sealed), t)
  assert.notEqual(meta.sealToken(t), sealed, 'a fresh IV every time')
  process.env.SETTINGS_KEY = 'another-key'
  assert.equal(meta.openToken(sealed), null, 'another key cannot open it')
  process.env.SETTINGS_KEY = 'test-settings-key'
  assert.equal(meta.openToken(sealed.slice(0, -2) + 'AA'), null, 'a changed token is refused')
})

test('an insights row: actions picked out per result type, by the attribution window', () => {
  const raw = {
    date_start: '2031-03-04', ad_id: '9', campaign_id: '1', adset_id: '5', publisher_platform: 'instagram',
    spend: '12.34', impressions: '1000', reach: '800', clicks: '40', inline_link_clicks: '25',
    actions: [
      { action_type: 'omni_purchase', value: '3', '7d_click': '2' },
      { action_type: 'purchase', value: '9' },
      { action_type: 'onsite_conversion.messaging_conversation_started_7d', value: '6', '7d_click': '6' },
      { action_type: 'lead', value: '1' },
    ],
    action_values: [{ action_type: 'omni_purchase', value: '150.5', '7d_click': '100' }],
  }
  const r = meta.insightRow(raw)
  assert.deepEqual([r.platform, r.spend, r.impressions, r.reach, r.clicks, r.link_clicks], ['instagram', 12.34, 1000, 800, 40, 25])
  assert.equal(r.purchases, 3, 'omni_purchase wins over purchase (no double count)')
  assert.equal(r.purchase_value, 150.5)
  assert.equal(r.messages, 6); assert.equal(r.leads, 1)
  const c = meta.insightRow(raw, '7d_click')
  assert.equal(c.purchases, 2); assert.equal(c.purchase_value, 100)
  assert.equal(c.leads, 0, 'no figure for that window counts as 0')
})

test('figures: ratios from sums, the chosen result, frequency from reach', () => {
  const m = meta.metricsOut({ spend: 200, impressions: 10000, clicks: 150, link_clicks: 90, purchases: 4, purchase_value: 600, messages: 20 }, { ...meta.DEFAULTS, result: 'messages' }, { reach: 4000 })
  assert.equal(m.results, 20); assert.equal(m.costPerResult, 10)
  assert.equal(m.ctr, 1.5); assert.equal(m.cpm, 20); assert.ok(Math.abs(m.cpc - 1.3333) < 0.001)
  assert.equal(m.roas, 3); assert.equal(m.reach, 4000); assert.equal(m.frequency, 2.5)
  const z = meta.metricsOut({}, meta.DEFAULTS)
  assert.equal(z.ctr, null); assert.equal(z.costPerResult, null); assert.equal(z.reach, null)
})

test('settings are checked: only known values, PKR needs a rate', () => {
  const s = meta.cleanSettings({ historyMonths: '24', result: 'messages', platforms: ['instagram', 'tiktok'], viewerRoles: ['manager', 'reseller'], costPerOrderChannels: ['Instagram', 'Phone'] })
  assert.equal(s.historyMonths, 24); assert.equal(s.result, 'messages')
  assert.deepEqual(s.platforms, ['instagram']); assert.deepEqual(s.viewerRoles, ['manager']); assert.deepEqual(s.costPerOrderChannels, ['Instagram'])
  assert.throws(() => meta.cleanSettings({ historyMonths: 40 }), /1 to 37/)
  assert.throws(() => meta.cleanSettings({ platforms: [] }), /at least one platform/)
  assert.throws(() => meta.cleanSettings({ result: 'likes' }), /Unknown result/)
  assert.throws(() => meta.cleanSettings({ showPkr: true }), /PKR rate/)
  assert.equal(meta.cleanSettings({ showPkr: true, pkrRate: '280.5' }).pkrRate, 280.5)
})

test("an ad's picture and text come from its creative", () => {
  const a = meta.adRow({ id: '1', name: 'Eid edit', creative: { id: 'c', thumbnail_url: 'https://t/small.jpg', object_story_spec: { link_data: { picture: 'https://t/big.jpg', name: 'Shop Eid', message: 'Hand-finished' } } } })
  assert.deepEqual([a.thumbnail_url, a.title, a.body, a.creative_id], ['https://t/big.jpg', 'Shop Eid', 'Hand-finished', 'c'])
  assert.equal(meta.adRow({ id: '2', name: 'x' }).thumbnail_url, null)
})

test("Meta's errors in words the owner can act on", () => {
  assert.match(meta.metaProblem({ code: 190, message: 'Error validating access token' }), /no longer accepts the access token/)
  assert.match(meta.metaProblem({ code: 17, message: 'User request limit reached' }), /slow down/)
  assert.match(meta.metaProblem({ code: 200, message: 'Requires ads_read' }), /View performance/)
  assert.match(meta.metaProblem({ code: 999, message: 'Odd' }), /Meta: Odd \(code 999\)/)
})

test('Graph calls: the token goes in the header, pages are followed, a dropped answer is retried', async () => {
  const g = fakeGraph((u, n) => {
    if (n === 1) return json({ error: { code: 2, message: 'Service temporarily unavailable', is_transient: true } }, 500)
    if (!u.searchParams.get('after')) return json({ data: [{ id: 'a' }, { id: 'b' }], paging: { next: 'https://graph.test/v26.0/act_1/campaigns?after=X&limit=500' } })
    return json({ data: [{ id: 'c' }] })
  })
  try {
    const r = await meta.graph('me', { fields: 'id,name' }, 'tok')
    assert.deepEqual(r.data.map((x) => x.id), ['a', 'b'])
    assert.ok(g.calls.every((c) => c.auth === 'Bearer tok' && !c.params.access_token), 'never in the address')
    assert.equal(g.calls[0].path, '/v26.0/me')
  } finally { g.restore() }
})

test('Graph errors are not retried when asking again cannot help', async () => {
  const g = fakeGraph(() => json({ error: { code: 190, message: 'Session has expired' } }, 400))
  try {
    await assert.rejects(meta.graph('me', {}, 'tok'), /no longer accepts the access token/)
    assert.equal(g.calls.length, 1)
  } finally { g.restore() }
})

test("pixel stats: Meta's hourly buckets added up per event", () => {
  const c = meta.sumPixelStats({ data: [
    { start_time: '2031-03-01T10:00:00+0000', aggregation: 'event', data: [{ value: 'PageView', count: 120 }, { value: 'AddToCart', count: 4 }] },
    { start_time: '2031-03-01T11:00:00+0000', aggregation: 'event', data: [{ value: 'PageView', count: 80 }, { value: 'InitiateCheckout', count: 1 }] },
  ] })
  assert.deepEqual(c, { PageView: 200, AddToCart: 4, InitiateCheckout: 1 })
  assert.deepEqual(meta.sumPixelStats({}), {})
})
