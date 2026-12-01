/**
 * AuthContext — provides current user identity to all components.
 * Token stored in sessionStorage only (cleared on tab close).
 */
import { createContext, useContext, useState, useCallback } from 'react'
import type { ReactNode } from 'react'
import type { AuthState, Role } from '../types'

interface AuthCtx {
  auth: AuthState | null
  login: (token: string, role: Role, userId: string, expiresAt: string) => void
  logout: () => void
}

const AuthContext = createContext<AuthCtx>({
  auth: null,
  login: () => {},
  logout: () => {},
})

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState | null>(() => {
    const token = sessionStorage.getItem('cdf_token')
    const role = sessionStorage.getItem('cdf_role') as Role | null
    const userId = sessionStorage.getItem('cdf_user_id')
    const expiresAt = sessionStorage.getItem('cdf_expires_at')
    if (token && role && userId && expiresAt) {
      if (new Date(expiresAt) > new Date()) return { token, role, userId, expiresAt }
    }
    return null
  })

  const login = useCallback((token: string, role: Role, userId: string, expiresAt: string) => {
    sessionStorage.setItem('cdf_token', token)
    sessionStorage.setItem('cdf_role', role)
    sessionStorage.setItem('cdf_user_id', userId)
    sessionStorage.setItem('cdf_expires_at', expiresAt)
    setAuth({ token, role, userId, expiresAt })
  }, [])

  const logout = useCallback(() => {
    sessionStorage.clear()
    setAuth(null)
  }, [])

  return <AuthContext.Provider value={{ auth, login, logout }}>{children}</AuthContext.Provider>
}

export function useAuth() {
  return useContext(AuthContext)
}
