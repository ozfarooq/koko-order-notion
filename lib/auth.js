// Accounts, sessions and permissions.
// Passwords: scrypt with a per-user salt. Sessions: random token in an httpOnly cookie; only its
// SHA-256 hash is stored. Permissions: fixed per role (see PERMISSIONS).
import { neon } from '@neondatabase/serverless'
import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from 'crypto'
import { promisify } from 'util'

const scrypt = promisify(scryptCb)
let _sql
const sql = (...args) => (_sql ??= neon(process.env.DATABASE_URL))(...args)

export const COOKIE = 'koko_session'
const SESSION_DAYS = 14            // sliding: extended on use
const MAX_FAILED = 5               // wrong passwords before a temporary lock
const LOCK_MINUTES = 15

// ── Roles ──────────────────────────────────────────────────────────────
// Roles live in the roles table (migration 040): the owner creates them in Users › Roles and ticks what each may
// open. A signed-in user carries their role's permissions, read with the user on every request, so a change to a
// role applies at once. Owner ('*') and Reseller (scoped to users.reseller_id in the queries) are fixed.
export const can = (user, permission) =>
  !!user && (user.permissions || []).some((p) => p === '*' || p === permission)

// What a role can be given, by menu area. `needs`: ticking it also ticks these (writing needs reading).
// users:manage and docs:read stay with owners: whoever manages logins could make themselves an owner.
export const PERMISSION_GROUPS = [
  { area: 'Orders & delivery', perms: [
    { key: 'orders:read', label: 'See orders, the status board, messages and courier bookings' },
    { key: 'orders:write', label: 'Create and edit orders, book couriers', needs: ['orders:read'] },
    { key: 'orders:delete', label: 'Delete orders', needs: ['orders:write'] },
    { key: 'dashboard:money', label: 'See revenue, payments and courier payments', needs: ['orders:read'] },
  ] },
  { area: 'Customers', perms: [
    { key: 'customers:read', label: 'See customers' },
    { key: 'customers:write', label: 'Edit customers', needs: ['customers:read'] },
    { key: 'customers:merge', label: 'Merge duplicate customers', needs: ['customers:write'] },
  ] },
  { area: 'Catalogue & inventory', perms: [
    { key: 'products:read', label: 'See the catalogue and price list' },
    { key: 'catalog:write', label: 'Edit products and collections', needs: ['products:read'] },
    { key: 'inventory:read', label: 'See studio inventory' },
    { key: 'inventory:write', label: 'Record stock, samples and batches', needs: ['inventory:read'] },
  ] },
  { area: 'Resellers', perms: [
    { key: 'fc:read', label: 'See reseller stock and handovers' },
    { key: 'fc:write', label: 'Record handovers, sales and returns', needs: ['fc:read'] },
    { key: 'fc:money', label: 'See reseller prices, statements and payouts', needs: ['fc:read'] },
    { key: 'resellers:manage', label: 'Add resellers and change their settings', needs: ['fc:read'] },
  ] },
  { area: 'Marketing', perms: [
    { key: 'marketing:read', label: 'See Marketing: ad results, campaigns and website orders' },
    { key: 'marketing:settings', label: 'Change Meta settings and the ad account connection', needs: ['marketing:read'] },
  ] },
  { area: 'Finance', perms: [
    { key: 'finance:read', label: 'See the finance module: books, reports, expenses, payroll' },
    { key: 'finance:write', label: 'Enter expenses, claims, payroll and draft journals', needs: ['finance:read'] },
    { key: 'finance:post', label: 'Post entries to the books', needs: ['finance:write'] },
    { key: 'finance:close', label: 'Close months', needs: ['finance:post'] },
    { key: 'finance:tax', label: 'Tax settings and returns', needs: ['finance:read'] },
  ] },
]
const GRANTABLE = new Map(PERMISSION_GROUPS.flatMap((g) => g.perms.map((p) => [p.key, p])))
// Fixed roles: their access can't be changed here
const LOCKED = ['owner', 'reseller']
const SYSTEM_ORDER = ['owner', 'manager', 'staff', 'finance', 'reseller']

// The ticked permissions plus what they need, only ones a role may be given, in catalogue order
function permissionSet(list) {
  const out = new Set()
  const add = (k) => { if (!GRANTABLE.has(k) || out.has(k)) return; out.add(k); (GRANTABLE.get(k).needs || []).forEach(add) }
  ;(Array.isArray(list) ? list : []).forEach(add)
  return [...GRANTABLE.keys()].filter((k) => out.has(k))
}

const roleRow = (r) => ({
  key: r.key, name: r.name, description: r.description || '', permissions: r.permissions || [],
  isSystem: r.is_system, locked: LOCKED.includes(r.key), users: r.users ?? 0,
})

export async function listRoles() {
  const rows = await sql`
    SELECT ro.*, (SELECT count(*)::int FROM users u WHERE u.role = ro.key AND u.is_active) AS users
    FROM roles ro ORDER BY ro.is_system DESC, array_position(${SYSTEM_ORDER}::text[], ro.key), ro.created_at, ro.name`
  return { roles: rows.map(roleRow), groups: PERMISSION_GROUPS }
}

async function getRole(key) {
  const [r] = await sql`SELECT ro.*, (SELECT count(*)::int FROM users u WHERE u.role = ro.key AND u.is_active) AS users FROM roles ro WHERE ro.key = ${key}`
  if (!r) throw new AuthError(404, 'Role not found')
  return roleRow(r)
}

async function nameTaken(name, exceptKey = null) {
  const [r] = await sql`SELECT 1 FROM roles WHERE lower(name) = lower(${name}) AND key IS DISTINCT FROM ${exceptKey}`
  return !!r
}

export async function createRole({ name, description, permissions }) {
  const n = String(name || '').trim()
  if (!n) throw new AuthError(400, 'Give the role a name')
  if (await nameTaken(n)) throw new AuthError(400, `There is already a role called "${n}"`)
  const perms = permissionSet(permissions)
  if (!perms.length) throw new AuthError(400, 'Tick at least one thing this role can open')
  // The key is made from the name once and never changes (users.role points at it)
  const base = n.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'role'
  let key = base
  for (let i = 2; (await sql`SELECT 1 FROM roles WHERE key = ${key}`).length; i++) key = `${base}_${i}`
  await sql`INSERT INTO roles (key, name, description, permissions) VALUES (${key}, ${n}, ${description?.trim() || null}, ${perms})`
  return getRole(key)
}

export async function updateRole(key, { name, description, permissions }) {
  const role = await getRole(key)
  if (role.locked) throw new AuthError(400, `${role.name} is a fixed role: its access can't be changed`)
  const n = name === undefined ? role.name : String(name).trim()
  if (!n) throw new AuthError(400, 'Give the role a name')
  if (await nameTaken(n, key)) throw new AuthError(400, `There is already a role called "${n}"`)
  const perms = permissions === undefined ? role.permissions : permissionSet(permissions)
  if (!perms.length) throw new AuthError(400, 'Tick at least one thing this role can open')
  await sql`
    UPDATE roles SET name = ${n}, permissions = ${perms},
      description = CASE WHEN ${description !== undefined} THEN ${description?.trim() || null} ELSE description END
    WHERE key = ${key}`
  return getRole(key)
}

export async function deleteRole(key) {
  const role = await getRole(key)
  if (role.isSystem) throw new AuthError(400, `${role.name} is built in and can't be deleted`)
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM users WHERE role = ${key} AND deleted_at IS NULL`
  if (n) throw new AuthError(400, `${n} login${n === 1 ? ' has' : 's have'} this role (disabled ones too): give them another role first`)
  // Deleted logins keep a role only because users.role must point at one
  await sql`UPDATE users SET role = 'staff' WHERE role = ${key} AND deleted_at IS NOT NULL`
  await sql`DELETE FROM roles WHERE key = ${key}`
  return { deleted: key }
}

// ── Passwords ──────────────────────────────────────────────────────────
export async function hashPassword(password) {
  const salt = randomBytes(16)
  const hash = await scrypt(password, salt, 64)
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`
}

async function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = (stored || '').split('$')
  if (scheme !== 'scrypt') return false
  const expected = Buffer.from(hashHex, 'hex')
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length)
  return timingSafeEqual(actual, expected)
}

// ── Sessions ───────────────────────────────────────────────────────────
const tokenHash = (token) => createHash('sha256').update(token).digest('hex')

export function publicUser(u) {
  return {
    id: u.id, username: u.username, name: u.name, email: u.email || '', phone: u.phone || '',
    role: u.role, roleName: u.role_name || u.role, resellerId: u.reseller_id ?? null, resellerName: u.reseller_name ?? null,
    isActive: u.is_active, lastLoginAt: u.last_login_at ?? null, deleted: !!u.deleted_at,
    mustChangePassword: !!u.must_change_password, tempPasswordExpiresAt: u.temp_password_expires_at ?? null,
    permissions: u.role_permissions || [],
  }
}

// Passwords set or changed from now on: at least 10 characters, not a common one, not the username.
// Existing passwords keep working until they are changed.
const MIN_PASSWORD = 10
const COMMON = ['password', 'passw0rd', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'iloveyou', 'welcome', 'admin', 'letmein', 'abc123',
  'koko', 'kokoatelier', 'atelier', 'pakistan', 'lahore', 'karachi', 'islamabad', 'changeme', 'default', 'secret']
export function passwordProblem(password, username = '') {
  const p = String(password || '')
  if (p.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters`
  const plain = p.toLowerCase().replace(/[^a-z0-9]/g, '')
  const core = plain.replace(/\d+$/, '').replace(/^\d+/, '')
  if (/^(.)\1+$/.test(p) || /^(?:0123456789|1234567890|9876543210)/.test(plain) || /^\d+$/.test(p)) return 'Choose a password that is harder to guess (not only numbers or a sequence)'
  if (COMMON.some((w) => core === w || plain === w)) return 'That password is too common: choose another'
  const u = String(username || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  if (u.length >= 3 && plain.includes(u)) return "The password can't contain the username"
  return null
}
const checkPassword = (password, username) => { const m = passwordProblem(password, username); if (m) throw new AuthError(400, m) }

// Logins from one network address: after this many failed attempts in 15 minutes, that address waits
// (stops password guessing across many usernames; the per-user lock above still applies)
const MAX_FAILED_PER_IP = 20
export const clientIp = (req) => String(req.headers?.['x-forwarded-for'] || req.headers?.['x-real-ip'] || req.socket?.remoteAddress || '').split(',')[0].trim()
export async function tooManyFromIp(ip) {
  if (!ip) return false
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.login_failed' AND at > now() - interval '15 minutes' AND changes->>'ip' = ${ip}`
  return n >= MAX_FAILED_PER_IP
}

export class AuthError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

export async function login(username, password) {
  const [u] = await sql`SELECT * FROM users WHERE lower(username) = lower(${(username || '').trim()})`
  // Same message for unknown user and wrong password, so usernames can't be probed
  const fail = new AuthError(401, 'Incorrect username or password')
  if (!u || !u.is_active) { await verifyPassword(password || '', 'scrypt$00$00'); throw fail }
  if (u.locked_until && new Date(u.locked_until) > new Date())
    throw new AuthError(429, `Too many attempts. Try again after ${new Date(u.locked_until).toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' })}`)

  if (!(await verifyPassword(password || '', u.password_hash))) {
    await sql`
      UPDATE users SET failed_logins = failed_logins + 1,
        locked_until = CASE WHEN failed_logins + 1 >= ${MAX_FAILED} THEN now() + make_interval(mins => ${LOCK_MINUTES}) END
      WHERE id = ${u.id}`
    throw fail
  }
  // A temporary password (new login, or sent again by the owner) only works for TEMP_HOURS
  if (u.must_change_password && u.temp_password_expires_at && new Date(u.temp_password_expires_at) < new Date())
    throw new AuthError(401, 'This temporary password has expired. Ask the owner to email you a new one.')

  const token = randomBytes(32).toString('base64url')
  await sql`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = ${u.id}`
  await sql`
    INSERT INTO sessions (token_hash, user_id, expires_at)
    VALUES (${tokenHash(token)}, ${u.id}, now() + make_interval(days => ${SESSION_DAYS}))`
  await sql`DELETE FROM sessions WHERE expires_at < now()`   // housekeeping
  return { token, user: await getUser(u.id) }
}

export async function logout(token) {
  if (token) await sql`DELETE FROM sessions WHERE token_hash = ${tokenHash(token)}`
}

// Returns the logged-in user for a session token, or null. Extends the session at most hourly.
export async function userFromToken(token) {
  if (!token) return null
  const [row] = await sql`
    SELECT u.*, r.name AS reseller_name, ro.name AS role_name, ro.permissions AS role_permissions, s.last_seen_at
    FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN resellers r ON r.id = u.reseller_id
    LEFT JOIN roles ro ON ro.key = u.role
    WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > now() AND u.is_active`
  if (!row) return null
  if (Date.now() - new Date(row.last_seen_at).getTime() > 3600_000)
    await sql`UPDATE sessions SET last_seen_at = now(), expires_at = now() + make_interval(days => ${SESSION_DAYS})
              WHERE token_hash = ${tokenHash(token)}`
  return publicUser(row)
}

export async function getUser(id) {
  const [u] = await sql`
    SELECT u.*, r.name AS reseller_name, ro.name AS role_name, ro.permissions AS role_permissions
    FROM users u LEFT JOIN resellers r ON r.id = u.reseller_id LEFT JOIN roles ro ON ro.key = u.role WHERE u.id = ${id}`
  if (!u) throw new AuthError(404, 'User not found')
  return publicUser(u)
}

// ── Cookies ────────────────────────────────────────────────────────────
export function readCookie(req, name = COOKIE) {
  const header = req.headers?.cookie || ''
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return decodeURIComponent(v.join('='))
  }
  return null
}

export function sessionCookie(req, token) {
  const secure = (req.headers?.['x-forwarded-proto'] || '').includes('https') ? '; Secure' : ''
  return token
    ? `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`
    : `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`
}

// ── User management (owner) ────────────────────────────────────────────
export async function listUsers() {
  const rows = await sql`
    SELECT u.*, r.name AS reseller_name, ro.name AS role_name, ro.permissions AS role_permissions
    FROM users u LEFT JOIN resellers r ON r.id = u.reseller_id LEFT JOIN roles ro ON ro.key = u.role
    WHERE u.deleted_at IS NULL
    ORDER BY u.is_active DESC, ro.is_system DESC, u.role, u.name`
  return rows.map(publicUser)
}

async function validateUserFields({ role, resellerId }) {
  if (!role || !(await sql`SELECT 1 FROM roles WHERE key = ${role}`).length) throw new AuthError(400, 'Choose a role from Users › Roles')
  if (role === 'reseller' && !resellerId) throw new AuthError(400, 'Choose which reseller this login belongs to')
}

// ── Temporary passwords and reset links (migration 042) ────────────────
// A new login gets a temporary password by email and chooses its own at the first sign-in; until then every
// screen except "choose your password" is refused (lib/router.js). "Forgot password?" emails a one-time link.
export const TEMP_HOURS = 72
export const RESET_MINUTES = 60
const RESETS_PER_HOUR = 3         // reset emails per login per hour; more are silently skipped
const RESETS_PER_IP = 10          // reset requests per network address per 15 minutes

// 12 letters and digits in three groups, without look-alikes (0/O, 1/l/I): "Kx7m-Qp4r-Zt9w"
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function tempPassword() {
  const pick = () => Array.from(randomBytes(4), (b) => ALPHABET[b % ALPHABET.length]).join('')
  return `${pick()}-${pick()}-${pick()}`
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
async function checkEmail(email, exceptId = null) {
  const e = String(email || '').trim()
  if (!e) throw new AuthError(400, 'Email is required: the temporary password and reset links are sent there')
  if (!EMAIL.test(e)) throw new AuthError(400, "That email address doesn't look right")
  const [taken] = await sql`SELECT name FROM users WHERE lower(email) = lower(${e}) AND deleted_at IS NULL AND id IS DISTINCT FROM ${exceptId}`
  if (taken) throw new AuthError(400, `${taken.name} already uses ${e}: each login needs its own email`)
  return e
}

// Sets a fresh temporary password: the login must choose its own at the next sign-in, and is signed out everywhere
export async function issueTempPassword(id) {
  const temp = tempPassword()
  await sql`
    UPDATE users SET password_hash = ${await hashPassword(temp)}, must_change_password = true,
      temp_password_expires_at = now() + make_interval(hours => ${TEMP_HOURS}), failed_logins = 0, locked_until = NULL
    WHERE id = ${id}`
  await sql`DELETE FROM sessions WHERE user_id = ${id}`
  return temp
}

export async function createUser({ username, name, email, phone, role, resellerId }) {
  if (!username?.trim() || !name?.trim()) throw new AuthError(400, 'Username and name are required')
  const mail = await checkEmail(email)
  await validateUserFields({ role, resellerId })
  const [exists] = await sql`SELECT 1 FROM users WHERE lower(username) = lower(${username.trim()})`
  if (exists) throw new AuthError(400, `Username "${username.trim()}" is already taken`)
  // A placeholder hash that no password matches, replaced by the temporary password straight away
  const [u] = await sql`
    INSERT INTO users (username, name, email, phone, role, reseller_id, password_hash)
    VALUES (${username.trim()}, ${name.trim()}, ${mail}, ${phone?.trim() || null}, ${role},
            ${role === 'reseller' ? resellerId : null}, '!pending')
    RETURNING id`
  const temp = await issueTempPassword(u.id)
  return { user: await getUser(u.id), tempPassword: temp }
}

export async function updateUser(id, body, actingUser) {
  const target = await getUser(id)
  if (target.deleted) throw new AuthError(404, 'User not found')
  const role = body.role ?? target.role
  await validateUserFields({ role, resellerId: body.resellerId ?? target.resellerId })
  // Never lock the business out of its own app
  if (target.role === 'owner' && (role !== 'owner' || body.isActive === false)) {
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM users WHERE role = 'owner' AND is_active AND id <> ${id}`
    if (n === 0) throw new AuthError(400, 'There must always be at least one active owner')
  }
  if (Number(id) === actingUser.id && body.isActive === false) throw new AuthError(400, "You can't deactivate your own account")
  const email = body.email === undefined ? undefined : await checkEmail(body.email, Number(id))

  await sql`
    UPDATE users SET
      name        = COALESCE(${body.name?.trim() || null}, name),
      email       = COALESCE(${email ?? null}, email),
      phone       = CASE WHEN ${body.phone !== undefined} THEN ${body.phone?.trim() || null} ELSE phone END,
      role        = ${role},
      reseller_id = ${role === 'reseller' ? (body.resellerId ?? target.resellerId) : null},
      is_active   = COALESCE(${body.isActive ?? null}, is_active),
      failed_logins = CASE WHEN ${body.unlock === true} THEN 0 ELSE failed_logins END,
      locked_until  = CASE WHEN ${body.unlock === true} THEN NULL ELSE locked_until END
    WHERE id = ${id}`
  // Deactivated or demoted users are logged out everywhere
  if (body.isActive === false || body.role !== undefined)
    await sql`DELETE FROM sessions WHERE user_id = ${id} AND ${Number(id) !== actingUser.id}`
  return getUser(id)
}

// Delete a login: it can't sign in again, leaves the Users list and frees its username. The row stays, with the name,
// because orders, payments, stock moves and journals record who made them (migration 041).
export async function deleteUser(id, actingUser) {
  const target = await getUser(id)
  if (target.deleted) throw new AuthError(404, 'User not found')
  if (Number(id) === actingUser.id) throw new AuthError(400, "You can't delete your own account")
  if (target.role === 'owner') {
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM users WHERE role = 'owner' AND is_active AND id <> ${id}`
    if (n === 0) throw new AuthError(400, 'There must always be at least one active owner')
  }
  await sql`
    UPDATE users SET deleted_at = now(), is_active = false, password_hash = '!deleted',
      username = username || '~deleted' || id, email = NULL, phone = NULL
    WHERE id = ${id}`
  await sql`DELETE FROM sessions WHERE user_id = ${id}`
  return { deleted: Number(id), name: target.name }
}

// A new password signs out every other device (this one stays logged in)
export async function changeOwnPassword(user, currentPassword, newPassword, currentToken) {
  const [u] = await sql`SELECT password_hash, username FROM users WHERE id = ${user.id}`
  if (!(await verifyPassword(currentPassword || '', u.password_hash))) throw new AuthError(400, 'Current password is incorrect')
  checkPassword(newPassword, u.username)
  if (newPassword === currentPassword) throw new AuthError(400, 'Choose a password different from the current one')
  await sql`UPDATE users SET password_hash = ${await hashPassword(newPassword)}, must_change_password = false, temp_password_expires_at = NULL WHERE id = ${user.id}`
  await signOutOthers(user, currentToken)
}

// "Forgot password?": by username or email. Returns the login and a one-time token to email, or null when there is
// no such login, it has no email, or it asked too often; the caller answers the same way in every case.
export async function requestPasswordReset(identifier, ip) {
  if (ip) {
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM password_resets WHERE ip = ${ip} AND created_at > now() - interval '15 minutes'`
    if (n >= RESETS_PER_IP) throw new AuthError(429, 'Too many reset requests from this network. Please wait 15 minutes and try again.')
  }
  const id = String(identifier || '').trim()
  if (!id) throw new AuthError(400, 'Enter your username or email')
  const [u] = await sql`
    SELECT id, name, email FROM users
    WHERE (lower(username) = lower(${id}) OR lower(email) = lower(${id})) AND is_active AND deleted_at IS NULL AND email IS NOT NULL
    LIMIT 1`
  if (!u) return null
  const [{ n }] = await sql`SELECT count(*)::int AS n FROM password_resets WHERE user_id = ${u.id} AND created_at > now() - interval '1 hour'`
  if (n >= RESETS_PER_HOUR) return null
  const token = randomBytes(32).toString('base64url')
  await sql`
    INSERT INTO password_resets (user_id, token_hash, expires_at, ip)
    VALUES (${u.id}, ${tokenHash(token)}, now() + make_interval(mins => ${RESET_MINUTES}), ${ip || null})`
  return { user: u, token }
}

// The link from the email: sets the new password, ends every session, and the link and any older ones stop working
export async function resetPassword(token, newPassword) {
  const [r] = await sql`
    SELECT pr.id, u.id AS user_id, u.username FROM password_resets pr JOIN users u ON u.id = pr.user_id
    WHERE pr.token_hash = ${tokenHash(String(token || ''))} AND pr.used_at IS NULL AND pr.expires_at > now()
      AND u.is_active AND u.deleted_at IS NULL`
  if (!r) throw new AuthError(400, 'This link has expired or was already used. Ask for a new one from the sign-in page.')
  checkPassword(newPassword, r.username)
  await sql`
    UPDATE users SET password_hash = ${await hashPassword(newPassword)}, must_change_password = false,
      temp_password_expires_at = NULL, failed_logins = 0, locked_until = NULL
    WHERE id = ${r.user_id}`
  await sql`UPDATE password_resets SET used_at = now() WHERE user_id = ${r.user_id} AND used_at IS NULL`
  await sql`DELETE FROM sessions WHERE user_id = ${r.user_id}`
  return { userId: r.user_id }
}

// "Sign out other devices": every session of this user except the one making the request
export async function signOutOthers(user, currentToken) {
  const rows = await sql`DELETE FROM sessions WHERE user_id = ${user.id} AND token_hash <> ${tokenHash(currentToken || '')} RETURNING 1`
  return { signedOut: rows.length }
}

// ── Audit ──────────────────────────────────────────────────────────────
export async function audit(user, action, entity, entityId, changes) {
  const clean = changes && typeof changes === 'object'
    ? Object.fromEntries(Object.entries(changes).filter(([k]) => !/password/i.test(k)))
    : changes ?? null
  await sql`
    INSERT INTO audit_log (user_id, action, entity, entity_id, changes)
    VALUES (${user?.id ?? null}, ${action}, ${entity ?? null}, ${entityId == null ? null : String(entityId)},
            ${clean == null ? null : JSON.stringify(clean)})`
}
