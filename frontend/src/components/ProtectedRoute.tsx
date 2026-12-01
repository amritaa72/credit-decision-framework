/**
 * ProtectedRoute — redirects unauthenticated users to /login.
 * Optionally enforces a required role; wrong role renders a 403 message.
 */
import { Navigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import type { Role } from '../types'
import type { ReactNode } from 'react'

interface Props {
  children: ReactNode
  requiredRole?: Role
  allowedRoles?: Role[]
}

export function ProtectedRoute({ children, requiredRole, allowedRoles }: Props) {
  const { auth } = useAuth()
  if (!auth) return <Navigate to="/login" replace />
  const allowed = allowedRoles ?? (requiredRole ? [requiredRole] : null)
  if (allowed && !allowed.includes(auth.role)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-red-600">Access Denied</h1>
          <p className="mt-2 text-gray-600">
            This page requires one of: <code>{allowed.join(', ')}</code>.
          </p>
        </div>
      </div>
    )
  }
  return <>{children}</>
}
