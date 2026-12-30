import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { getMe, login as apiLogin, logout as apiLogout, setUnauthorizedHandler } from '../data/storage'
import { resetNavOpen } from '../app/nav'

const AuthContext = createContext(null)

// The user's role's permissions (Users › Roles): the server enforces them; the UI only hides what can't be used
export const can = (user, permission) =>
  !!user && (user.permissions || []).some((p) => p === '*' || p === permission)

// Where a login lands: the first area its role can open ('/' = nothing, shown as "no access")
const HOMES = [['orders:read', '/dashboard'], ['finance:read', '/finance/reports'], ['marketing:read', '/marketing'],
  ['inventory:read', '/inventory'], ['customers:read', '/customers'], ['products:read', '/catalogue']]
export const homeFor = (user) => {
  if (!user) return '/login'
  if (user.role === 'reseller') return `/resellers/${user.resellerId}`
  return HOMES.find(([p]) => can(user, p))?.[1] || '/'
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined)   // undefined = still checking, null = logged out

  useEffect(() => {
    getMe().then(setUser).catch(() => setUser(null))
    setUnauthorizedHandler(() => setUser(null))
  }, [])

  const login = useCallback(async (username, password) => {
    const u = await apiLogin(username, password)
    resetNavOpen()   // a new session starts with every menu section folded
    setUser(u)
    return u
  }, [])

  const logout = useCallback(async () => {
    try { await apiLogout() } finally {
      resetNavOpen()
      try { sessionStorage.removeItem('koko-bell-checked') } catch { /* private mode */ }   // the next sign-in asks the couriers again
      setUser(null)
    }
  }, [])

  return (
    <AuthContext.Provider value={{ user, login, logout, refresh: async () => { const u = await getMe(); setUser(u); return u }, can: (p) => can(user, p) }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
