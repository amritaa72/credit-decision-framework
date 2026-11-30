/**
 * Applicant Dashboard — lists all applications with status badges and links.
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { applicantApi, authApi } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { StatusBadge } from '../../components/StatusBadge'
import type { Application } from '../../types'

export default function ApplicantDashboard() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [apps, setApps] = useState<Application[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([applicantApi.listApplications(), applicantApi.listNotifications(true)])
      .then(([aRes, nRes]) => {
        setApps(aRes.data)
        setUnread(nRes.data.length)
      })
      .catch(() => setError('Failed to load dashboard.'))
      .finally(() => setLoading(false))
  }, [])

  async function handleLogout() {
    await authApi.logout().catch(() => {})
    logout()
    navigate('/login')
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Nav */}
      <nav className="bg-white border-b px-6 py-3 flex justify-between items-center">
        <span className="font-semibold text-gray-800">Credit Decision Framework</span>
        <div className="flex gap-4 items-center">
          <Link to="/notifications" className="text-sm text-gray-600 hover:underline">
            Notifications {unread > 0 && <span className="text-indigo-600 font-medium">({unread})</span>}
          </Link>
          <button onClick={handleLogout} className="text-sm text-red-600 hover:underline">
            Log Out
          </button>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto p-6">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-xl font-bold text-gray-800">My Applications</h1>
          <Link
            to="/apply"
            className="bg-indigo-600 text-white px-4 py-2 rounded text-sm font-medium hover:bg-indigo-700"
          >
            + New Application
          </Link>
        </div>

        {loading && <p className="text-gray-500 text-sm">Loading…</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        {!loading && apps.length === 0 && (
          <div className="text-center py-12 text-gray-500">
            <p>No applications yet.</p>
            <Link to="/apply" className="mt-2 inline-block text-indigo-600 hover:underline text-sm">
              Submit your first application →
            </Link>
          </div>
        )}

        <div className="space-y-3">
          {apps.map((app) => (
            <div key={app.id} className="bg-white rounded-lg border p-4 flex justify-between items-center shadow-sm">
              <div>
                <p className="text-xs text-gray-400 font-mono">{app.id}</p>
                <p className="text-sm text-gray-600 mt-0.5">
                  Submitted: {new Date(app.created_at).toLocaleString()}
                </p>
                <div className="mt-1.5">
                  <StatusBadge status={app.status} />
                </div>
              </div>
              <div className="flex gap-2">
                <Link
                  to={`/applications/${app.id}`}
                  className="text-sm text-indigo-600 hover:underline"
                >
                  View
                </Link>
                {['RISK_ASSESSED', 'PENDING_HUMAN_REVIEW', 'HUMAN_REVIEW_IN_PROGRESS', 'OUTCOME_RECORDED'].includes(app.status) && (
                  <Link
                    to={`/applications/${app.id}/explanation`}
                    className="text-sm text-purple-600 hover:underline"
                  >
                    Explanation
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
