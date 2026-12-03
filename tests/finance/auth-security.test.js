// Sign-in protections (security phase 1): password rules, the per-network limit on failed sign-ins, and
// signing out other devices. Runs ONLY on koko_finance_dev. Run: npm run test:finance
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

const devUrl = process.env.FINANCE_DEV_DATABASE_URL
if (!devUrl || new URL(devUrl).pathname !== '/koko_finance_dev') throw new Error('FINANCE_DEV_DATABASE_URL must point at koko_finance_dev')
process.env.DATABASE_URL = devUrl

const { neon } = await import('@neondatabase/serverless')
const auth = await import('../../lib/auth.js')
const { handleApi } = await import('../../lib/router.js')
const sql = neon(devUrl)
const RUN = Date.now().toString(36)
const IP = `203.0.113.${Math.floor(Math.random() * 200) + 1}`   // documentation range, never a real client
let user

// Calls the API the way Vercel does, from a given network address
const call = (method, url, body, { ip = IP, cookie } = {}) => new Promise((done) => {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip, host: 'localhost', ...(cookie ? { cookie } : {}) }
  const res = { h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v }, status(c) { this.code = c; return this }, json(d) { done({ code: this.code, body: d, cookie: this.h['set-cookie'] }) }, end() { done({ code: this.code, cookie: this.h['set-cookie'] }) } }
  handleApi({ method, url, headers, body: body ? JSON.stringify(body) : undefined }, res)
})
const cookieOf = (r) => String(r.cookie || '').split(';')[0]

before(async () => {
  user = await auth.createUser({ username: `sectest_${RUN}`, name: 'TEST Security', role: 'staff', password: 'Linen-Lantern-42' })
})
after(async () => {
  await sql`DELETE FROM sessions WHERE user_id = ${user.id}`
  await sql`DELETE FROM audit_log WHERE changes->>'ip' = ${IP} OR (entity = 'user' AND entity_id = ${String(user.id)})`
  await sql`DELETE FROM users WHERE id = ${user.id}`
})

test('new passwords: 10+ characters, not common, not the username', async () => {
  assert.match(auth.passwordProblem('short1!'), /at least 10/)
  assert.match(auth.passwordProblem('Password123'), /too common/)
  assert.match(auth.passwordProblem('kokoatelier2026'), /too common/)
  assert.match(auth.passwordProblem('1234567890'), /harder to guess/)
  assert.match(auth.passwordProblem(`sectest_${RUN}xyz`, `sectest_${RUN}`), /username/)
  assert.equal(auth.passwordProblem('Silk-Saffron-Thread-7'), null)
  await assert.rejects(auth.createUser({ username: `sectest2_${RUN}`, name: 'x', role: 'staff', password: 'abcd' }), /at least 10/)
})

test('changing your password signs out your other devices, not this one', async () => {
  const a = await call('POST', '/api/auth/login', { username: user.username, password: 'Linen-Lantern-42' })
  const b = await call('POST', '/api/auth/login', { username: user.username, password: 'Linen-Lantern-42' })
  assert.equal(a.code, 200); assert.equal(b.code, 200)
  const r = await call('POST', '/api/auth/password', { currentPassword: 'Linen-Lantern-42', newPassword: 'Velvet-Harbour-58' }, { cookie: cookieOf(a) })
  assert.equal(r.code, 200)
  assert.equal((await call('GET', '/api/auth/me', null, { cookie: cookieOf(a) })).code, 200, 'this device stays signed in')
  assert.equal((await call('GET', '/api/auth/me', null, { cookie: cookieOf(b) })).code, 401, 'the other device is signed out')
  const c = await call('POST', '/api/auth/login', { username: user.username, password: 'Velvet-Harbour-58' })
  const out = await call('POST', '/api/auth/sign-out-others', {}, { cookie: cookieOf(a) })
  assert.equal(out.body.signedOut, 1)
  assert.equal((await call('GET', '/api/auth/me', null, { cookie: cookieOf(c) })).code, 401)
  assert.equal((await call('GET', '/api/auth/me', null, { cookie: cookieOf(a) })).code, 200)
})

test('20 failed sign-ins from one network: that network waits 15 minutes; others are not affected', async () => {
  // Spread over made-up usernames, as a password-guessing run would be (no account gets locked)
  for (let i = 0; i < 20; i++) assert.equal((await call('POST', '/api/auth/login', { username: `nobody_${RUN}_${i}`, password: 'Wrong-Guess-0001' })).code, 401)
  const blocked = await call('POST', '/api/auth/login', { username: user.username, password: 'Velvet-Harbour-58' })
  assert.equal(blocked.code, 429)
  assert.match(blocked.body.error, /this network/)
  const elsewhere = await call('POST', '/api/auth/login', { username: user.username, password: 'Velvet-Harbour-58' }, { ip: '198.51.100.7' })
  assert.equal(elsewhere.code, 200, 'a different network signs in normally')
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.login_failed' AND changes->>'ip' = ${IP}`
  assert.equal(n, 20)
})
