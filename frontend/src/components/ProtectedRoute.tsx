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
}

export function ProtectedRoute({ children, requiredRole }: Props) {
  const { auth } = useAuth()
  if (!auth) return <Navigate to="/login" replace />
  if (requiredRole && auth.role !== requiredRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-red-600">Access Denied</h1>
          <p className="mt-2 text-gray-600">
            This page requires the <code>{requiredRole}</code> role.
          </p>
        </div>
      </div>
    )
  }
  return <>{children}</>
}
