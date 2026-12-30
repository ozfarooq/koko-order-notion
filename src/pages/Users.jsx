import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Users as UsersIcon, UserPlus, RefreshCw, Pencil, X, Save, ShieldCheck, Plus, Lock, Trash2, KeyRound, Copy, Mail } from 'lucide-react'
import { getUsers, addUser, updateUser, deleteUser, sendTempPassword, getResellers, getRoles, addRole, updateRole, deleteRole } from '../data/storage'
import { useAuth } from '../auth/AuthContext'
import { toast } from 'sonner'
import { PageHeader, Portal, Modal, Field, Segmented } from '../ui/kit'
import { confirmDialog } from '../ui/dialog'

const fmtWhen = (d) => (d ? new Date(d).toLocaleString('en-PK', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Never')

const EMPTY = { name: '', username: '', email: '', phone: '', role: 'staff', resellerId: '' }

// After a temporary password is made: emailed (say where), or shown once to pass on when email didn't go
function Issued({ issued, onDone }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(`Username: ${issued.username}\nTemporary password: ${issued.tempPassword}`); toast.success('Copied') }
    catch { toast.error('Copy failed: select the text instead') }
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-ink"><KeyRound size={18} className="text-accent" /><h2 className="text-lg font-bold">Sign-in details for {issued.name}</h2></div>
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">The email didn't go ({issued.reason}). Pass these on yourself; they are shown only now.</p>
      <div className="rounded-xl border border-line bg-subtle px-4 py-3 text-sm">
        <p className="text-muted">Username: <b className="select-all text-ink">{issued.username}</b></p>
        <p className="mt-1 text-muted">Temporary password: <b className="select-all font-mono text-base text-ink">{issued.tempPassword}</b></p>
      </div>
      <p className="text-xs text-faint">It works for 72 hours. At the first sign-in they choose their own password.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={copy}><Copy size={14} />Copy</button>
        <button type="button" className="btn-primary" onClick={onDone}>Done</button>
      </div>
    </div>
  )
}

function UserModal({ user, me, roles, resellers, onClose, onSaved, onDeleted }) {
  const isNew = !user
  const [form, setForm] = useState(isNew ? EMPTY : { ...EMPTY, ...user, resellerId: user.resellerId || '' })
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [issued, setIssued] = useState(null)
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  // The server emails the temporary password; when it couldn't, show it here once
  const afterTemp = (saved) => {
    const { invite, ...u } = saved
    onSaved(u)
    if (invite?.emailed) { toast.success(`Temporary password emailed to ${invite.to}`); onClose() }
    else setIssued({ name: u.name, username: u.username, tempPassword: invite?.tempPassword, reason: invite?.reason || 'email failed' })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const payload = {
      name: form.name, email: form.email, phone: form.phone, role: form.role,
      resellerId: form.role === 'reseller' ? Number(form.resellerId) || null : null,
    }
    try {
      if (isNew) afterTemp(await addUser({ ...payload, username: form.username }))
      else { onSaved(await updateUser(user.id, payload)); toast.success('User saved'); onClose() }
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }
  const newTemp = async () => {
    if (!await confirmDialog(`Email ${user.name} a new temporary password?\nTheir current password stops working and they are signed out everywhere. At the next sign-in they choose their own.`, { confirmLabel: 'Send' })) return
    setError(null)
    try { afterTemp(await sendTempPassword(user.id)) } catch (err) { setError(err.message) }
  }
  const remove = async () => {
    if (!await confirmDialog(`Delete ${user.name}?
They can't sign in again and leave this list; the username is freed. Orders and changes they made keep their name. To stop them for a while instead, use Disable.`)) return
    try { await deleteUser(user.id); onDeleted(user.id); toast.success(`${user.name} deleted`); onClose() }
    catch (err) { setError(err.message) }
  }

  return (
    <Portal><div className="fixed inset-0 z-50 flex justify-center overflow-y-auto overscroll-contain bg-black/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]" onMouseDown={issued ? undefined : onClose}>
      {issued ? (
        <div className="card m-auto w-full max-w-lg p-6" onMouseDown={(e) => e.stopPropagation()}><Issued issued={issued} onDone={onClose} /></div>
      ) : (
      <form className="card m-auto w-full max-w-lg p-6 space-y-4" onMouseDown={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink">{isNew ? 'Add User' : `Edit ${user.name}`}</h2>
          <button type="button" className="flex h-8 w-8 items-center justify-center rounded-lg text-faint hover:bg-subtle2" onClick={onClose}><X size={16} /></button>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <label className="label">Full name</label>
            <input className="input" value={form.name} onChange={set('name')} required />
          </div>
          <div>
            <label className="label">Username</label>
            <input className="input" value={form.username} onChange={set('username')} disabled={!isNew} required autoComplete="off" />
          </div>
          <div>
            <label className="label">Phone</label>
            <input className="input" value={form.phone} onChange={set('phone')} />
          </div>
          <div className="col-span-2">
            <label className="label">Email</label>
            <input className="input" type="email" value={form.email} onChange={set('email')} required autoComplete="off" />
            <p className="mt-1 text-[11px] text-faint">
              {isNew ? 'A temporary password is emailed here. At the first sign-in they choose their own.' : 'Password reset links are sent here.'}
            </p>
          </div>
          <div className="col-span-2">
            <label className="label">Role</label>
            <select className="input" value={form.role} onChange={set('role')}>
              {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
            </select>
            <p className="mt-1 text-[11px] text-faint">{roles.find((r) => r.key === form.role)?.description} · change what a role can open on the Roles tab</p>
          </div>
          {form.role === 'reseller' && (
            <div className="col-span-2">
              <label className="label">Reseller</label>
              <select className="input" value={form.resellerId} onChange={set('resellerId')} required>
                <option value="">Choose…</option>
                {resellers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <p className="mt-1 text-[11px] text-faint">This login will only see this reseller's stock.</p>
            </div>
          )}
          {!isNew && user.id !== me?.id && (
            <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2.5">
              <p className="text-xs text-muted">{user.mustChangePassword ? 'Waiting for their first sign-in with the temporary password.' : 'Forgotten password? They can use "Forgot password?" on the sign-in page, or:'}</p>
              <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={newTemp}><Mail size={13} />Email a new temporary password</button>
            </div>
          )}
        </div>

        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

        <div className="flex justify-end gap-2">
          {!isNew && user.id !== me?.id && <button type="button" className="btn-secondary mr-auto text-rose-600" onClick={remove}><Trash2 size={14} />Delete user</button>}
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}><Save size={14} />{saving ? 'Saving…' : isNew ? 'Add and email' : 'Save'}</button>
        </div>
      </form>
      )}
    </div></Portal>
  )
}

// What a role's ticks add up to, in words: "Marketing (2) · Orders & delivery (1)"
const summary = (role, groups) => {
  if (role.permissions.includes('*')) return 'Everything'
  return groups.map((g) => [g.area, g.perms.filter((p) => role.permissions.includes(p.key)).length])
    .filter(([, n]) => n).map(([a, n]) => `${a} (${n})`).join(' · ') || 'Nothing'
}

// Create or edit a role: name, a line about it, and a tick for each thing it may open, grouped by menu area.
// Ticking an action also ticks what it needs (e.g. Edit orders → See orders); the server does the same.
function RoleModal({ role, groups, onClose, onSaved, onDeleted }) {
  const isNew = !role
  const locked = role?.locked
  const [form, setForm] = useState({ name: role?.name || '', description: role?.description || '', permissions: role?.permissions || [] })
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const all = groups.flatMap((g) => g.perms)
  const byKey = Object.fromEntries(all.map((p) => [p.key, p]))
  const has = (k) => form.permissions.includes('*') || form.permissions.includes(k)

  const toggle = (k) => setForm((f) => {
    const on = new Set(f.permissions)
    if (on.has(k)) {
      // Unticking also unticks what depends on it
      const drop = (key) => { on.delete(key); all.filter((p) => p.needs?.includes(key)).forEach((p) => drop(p.key)) }
      drop(k)
    } else {
      const add = (key) => { on.add(key); (byKey[key]?.needs || []).forEach(add) }
      add(k)
    }
    return { ...f, permissions: [...on] }
  })
  const toggleArea = (g) => {
    const allOn = g.perms.every((p) => has(p.key))
    setForm((f) => {
      const on = new Set(f.permissions)
      if (allOn) g.perms.forEach((p) => on.delete(p.key))
      else g.perms.forEach((p) => { on.add(p.key); (p.needs || []).forEach((n) => on.add(n)) })
      return { ...f, permissions: [...on] }
    })
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const saved = isNew ? await addRole(form) : await updateRole(role.key, form)
      onSaved(saved)
      toast.success(isNew ? `${saved.name} role created` : 'Role saved')
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }
  const remove = async () => {
    if (!await confirmDialog(`Delete the ${role.name} role?`)) return
    try { await deleteRole(role.key); onDeleted(role.key); toast.success('Role deleted'); onClose() }
    catch (err) { setError(err.message) }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={isNew ? 'New role' : role.name}
      subtitle={locked ? 'A fixed role: its access can’t be changed' : 'Tick what logins with this role can open. Changes apply on their next click.'}
      footer={<>
        {!isNew && !role.isSystem && <button className="btn-secondary mr-auto text-rose-600" onClick={remove}><Trash2 size={14} />Delete role</button>}
        <button className="btn-secondary" onClick={onClose}>{locked ? 'Close' : 'Cancel'}</button>
        {!locked && <button className="btn-primary" disabled={saving} onClick={save}><Save size={14} />{saving ? 'Saving…' : isNew ? 'Create role' : 'Save'}</button>}
      </>}
    >
      <div className="space-y-5 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Role name"><input className="input" value={form.name} disabled={locked} placeholder="e.g. Marketing" onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus={isNew} /></Field>
          <Field label="What it's for"><input className="input" value={form.description} disabled={locked} placeholder="e.g. Ad results only" onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        </div>
        {form.permissions.includes('*') ? (
          <p className="rounded-lg bg-subtle px-3 py-2 text-sm text-ink-soft">Owners can open everything, including users, roles, settings and the product documents.</p>
        ) : (
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {groups.map((g) => (
              <div key={g.area}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="label mb-0">{g.area}</p>
                  {!locked && <button type="button" className="text-[11px] font-semibold text-accent hover:underline" onClick={() => toggleArea(g)}>{g.perms.every((p) => has(p.key)) ? 'None' : 'All'}</button>}
                </div>
                <div className="space-y-1">
                  {g.perms.map((p) => (
                    <label key={p.key} className={`flex items-start gap-2 rounded-md px-1.5 py-1 text-sm ${locked ? 'text-muted' : 'cursor-pointer text-ink-soft hover:bg-subtle'}`}>
                      <input type="checkbox" className="mt-0.5 h-4 w-4 flex-shrink-0 accent-plum-600" checked={has(p.key)} disabled={locked} onChange={() => toggle(p.key)} />
                      <span>{p.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {!locked && <p className="text-[11px] text-faint">Users, roles, courier accounts, studio details and the product documents stay with owners.</p>}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
      </div>
    </Modal>
  )
}

function RolesTab({ roles, groups, onEdit }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[640px]">
        <thead>
          <tr className="bg-subtle/80">
            {['Role', 'Can open', 'Active logins', ''].map((h) => (
              <th key={h} className="px-4 py-2 text-left text-[10px] font-bold uppercase tracking-wide text-faint">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {roles.map((r) => (
            <tr key={r.key} className="cursor-pointer border-b border-line hover:bg-subtle/60" onClick={() => onEdit(r)}>
              <td className="px-4 py-3">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-ink">{r.name}{r.locked && <Lock size={12} className="text-faint" aria-label="Fixed" />}</p>
                {r.description && <p className="text-xs text-faint">{r.description}</p>}
              </td>
              <td className="px-4 py-3 text-xs text-muted">{summary(r, groups)}</td>
              <td className="px-4 py-3 text-sm tabular-nums text-ink-soft">{r.users}</td>
              <td className="px-4 py-3 text-right">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-plum-50 hover:text-accent" title={r.locked ? 'View' : 'Edit'}><Pencil size={14} /></span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Users() {
  const { user: me } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'roles' ? 'roles' : 'users'
  const [users, setUsers] = useState([])
  const [roles, setRoles] = useState([])
  const [groups, setGroups] = useState([])
  const [resellers, setResellers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [editing, setEditing] = useState(undefined)       // undefined = closed, null = new, object = edit
  const [editingRole, setEditingRole] = useState(undefined)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [u, r, ro] = await Promise.all([getUsers(), getResellers(), getRoles()])
      setUsers(u)
      setResellers(r)
      setRoles(ro.roles)
      setGroups(ro.groups)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const saved = (u) => setUsers((prev) => (prev.some((x) => x.id === u.id) ? prev.map((x) => (x.id === u.id ? u : x)) : [...prev, u]))
  // A user's role changed: the role counts change too
  const userSaved = (u) => { saved(u); getRoles().then((ro) => setRoles(ro.roles)).catch(() => {}) }
  const roleSaved = (r) => {
    setRoles((prev) => (prev.some((x) => x.key === r.key) ? prev.map((x) => (x.key === r.key ? r : x)) : [...prev, r]))
    setUsers((prev) => prev.map((u) => (u.role === r.key ? { ...u, roleName: r.name } : u)))
  }

  const toggleActive = async (u) => {
    try { const s = await updateUser(u.id, { isActive: !u.isActive }); userSaved(s); toast.success(`${s.name} ${s.isActive ? 'enabled' : 'disabled'}`) }
    catch (err) { toast.error(err.message) }
  }
  const unlock = async (u) => {
    try { saved(await updateUser(u.id, { unlock: true })); toast.success(`${u.name} unlocked`) }
    catch (err) { toast.error(err.message) }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        eyebrow="Admin" title="Users" icon={UsersIcon}
        subtitle="Staff and reseller logins, and the roles that decide what each can open · every change is recorded"
        actions={<>
          <button className="btn-secondary" onClick={load} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} />Refresh</button>
          {tab === 'roles'
            ? <button className="btn-primary" onClick={() => setEditingRole(null)}><Plus size={16} />New role</button>
            : <button className="btn-primary" onClick={() => setEditing(null)}><UserPlus size={16} />Add user</button>}
        </>}
      />

      <Segmented
        options={[{ value: 'users', label: `Users · ${users.length}` }, { value: 'roles', label: `Roles · ${roles.length}` }]}
        value={tab} onChange={(v) => setParams(v === 'roles' ? { tab: 'roles' } : {}, { replace: true })}
      />

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {tab === 'roles' ? (
        <>
          <p className="flex items-start gap-2 text-sm text-muted">
            <ShieldCheck size={16} className="mt-0.5 flex-shrink-0 text-accent" />
            A role is a set of things a login can open. Create one (for example Marketing, with only Marketing ticked), then give it to a user on the Users tab.
          </p>
          <RolesTab roles={roles} groups={groups} onEdit={setEditingRole} />
        </>
      ) : (
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead>
            <tr className="bg-subtle/80">
              {['Name', 'Username', 'Role', 'Contact', 'Last login', 'Status', ''].map((h) => (
                <th key={h} className="px-4 py-2 text-left text-[10px] font-bold uppercase tracking-wide text-faint">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id} className={`border-b border-line ${u.isActive ? '' : 'opacity-50'}`}>
                <td className="px-4 py-3 text-sm font-semibold text-ink">{u.name}{u.id === me?.id && <span className="ml-2 text-xs font-normal text-faint">(you)</span>}</td>
                <td className="px-4 py-3 tabular-nums font-medium text-sm text-ink-soft">{u.username}</td>
                <td className="px-4 py-3 text-sm text-ink-soft">
                  {u.roleName}
                  {u.resellerName && <p className="text-xs text-faint">{u.resellerName}</p>}
                </td>
                <td className="px-4 py-3 text-xs text-muted">{u.email}<p>{u.phone}</p></td>
                <td className="px-4 py-3 text-xs text-muted">{fmtWhen(u.lastLoginAt)}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${!u.isActive ? 'bg-subtle2 text-muted' : u.mustChangePassword ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'}`}
                    title={u.isActive && u.mustChangePassword ? 'Has a temporary password and hasn\'t chosen their own yet' : undefined}>
                    {!u.isActive ? 'Disabled' : u.mustChangePassword ? 'Invited' : 'Active'}
                  </span>
                  {u.isActive && !u.email && <p className="mt-1 text-[11px] text-amber-700">No email: add one</p>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-1">
                    <button className="btn-secondary px-2 py-1 text-xs" onClick={() => unlock(u)} title="Clear a lock after wrong passwords">Unlock</button>
                    {u.id !== me?.id && (
                      <button className="btn-secondary px-2 py-1 text-xs" onClick={() => toggleActive(u)}>{u.isActive ? 'Disable' : 'Enable'}</button>
                    )}
                    <button className="flex h-7 w-7 items-center justify-center rounded-lg text-faint hover:bg-plum-50 hover:text-accent" onClick={() => setEditing(u)} title="Edit">
                      <Pencil size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {editing !== undefined && (
        <UserModal user={editing} me={me} roles={roles} resellers={resellers} onClose={() => setEditing(undefined)} onSaved={userSaved}
          onDeleted={(id) => { setUsers((prev) => prev.filter((u) => u.id !== id)); getRoles().then((ro) => setRoles(ro.roles)).catch(() => {}) }} />
      )}
      {editingRole !== undefined && (
        <RoleModal role={editingRole} groups={groups} onClose={() => setEditingRole(undefined)} onSaved={roleSaved}
          onDeleted={(key) => setRoles((prev) => prev.filter((r) => r.key !== key))} />
      )}
    </div>
  )
}
