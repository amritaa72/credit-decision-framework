/**
 * App — top-level router for the Credit Decision Framework frontend.
 *
 * Routes:
 *  /login               — public
 *  /dashboard           — applicant
 *  /apply               — applicant
 *  /applications/:id    — applicant (status view)
 *  /applications/:id/explanation — applicant
 *  /officer             — officer queue
 *  /officer/applications/:id — officer two-step review
 */
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ProtectedRoute } from './components/ProtectedRoute'

import Login from './pages/Login'
import ApplicantDashboard from './pages/applicant/Dashboard'
import Apply from './pages/applicant/Apply'
import ApplicationStatus from './pages/applicant/ApplicationStatus'
import ExplanationPage from './pages/applicant/Explanation'
import Notifications from './pages/applicant/Notifications'
import OfficerQueue from './pages/officer/Queue'
import ApplicationReview from './pages/officer/ApplicationReview'
import Governance from './pages/admin/Governance'
import AuditExplorer from './pages/AuditExplorer'
import ModelRegistry from './pages/ModelRegistry'
import Monitoring from './pages/Monitoring'
import Policies from './pages/Policies'
import Privacy from './pages/Privacy'

function RootRedirect() {
  const { auth } = useAuth()
  if (!auth) return <Navigate to="/login" replace />
  if (auth.role === 'officer') return <Navigate to="/officer" replace />
  if (auth.role === 'admin') return <Navigate to="/admin" replace />
  return <Navigate to="/dashboard" replace />
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/login" element={<Login />} />

            {/* Applicant routes */}
            <Route
              path="/dashboard"
              element={<ProtectedRoute requiredRole="applicant"><ApplicantDashboard /></ProtectedRoute>}
            />
            <Route
              path="/apply"
              element={<ProtectedRoute requiredRole="applicant"><Apply /></ProtectedRoute>}
            />
            <Route
              path="/notifications"
              element={<ProtectedRoute requiredRole="applicant"><Notifications /></ProtectedRoute>}
            />
            <Route
              path="/applications/:id"
              element={<ProtectedRoute requiredRole="applicant"><ApplicationStatus /></ProtectedRoute>}
            />
            <Route
              path="/applications/:id/explanation"
              element={<ProtectedRoute requiredRole="applicant"><ExplanationPage /></ProtectedRoute>}
            />

            {/* Officer routes */}
            <Route
              path="/officer"
              element={<ProtectedRoute requiredRole="officer"><OfficerQueue /></ProtectedRoute>}
            />
            <Route
              path="/officer/applications/:id"
              element={<ProtectedRoute requiredRole="officer"><ApplicationReview /></ProtectedRoute>}
            />

            {/* Admin / Higher Authority routes */}
            <Route
              path="/admin"
              element={<ProtectedRoute requiredRole="admin"><Governance /></ProtectedRoute>}
            />
            <Route
              path="/models"
              element={<ProtectedRoute requiredRole="admin"><ModelRegistry /></ProtectedRoute>}
            />
            <Route
              path="/audit"
              element={<ProtectedRoute requiredRole="admin"><AuditExplorer /></ProtectedRoute>}
            />

            {/* Shared / Role-Controlled Governance & Privacy routes */}
            <Route
              path="/privacy"
              element={<ProtectedRoute allowedRoles={['applicant', 'officer', 'admin']}><Privacy /></ProtectedRoute>}
            />
            <Route
              path="/monitoring"
              element={<ProtectedRoute allowedRoles={['officer', 'admin']}><Monitoring /></ProtectedRoute>}
            />
            <Route
              path="/policies"
              element={<ProtectedRoute allowedRoles={['officer', 'admin']}><Policies /></ProtectedRoute>}
            />

            {/* Catch-all */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ErrorBoundary>
  )
}
