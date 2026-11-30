/**
 * Officer Queue — lists all applications awaiting human review.
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { officerApi, authApi } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { StatusBadge } from '../../components/StatusBadge'
import { PrototypeDisclaimer } from '../../components/PrototypeDisclaimer'
import type { ApplicationStatus } from '../../types'

interface QueueItem {
  id: string
  status: ApplicationStatus
  created_at: string
}

export default function OfficerQueue() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    officerApi.getQueue()
      .then((r) => setQueue(r.data))
      .catch(() => setError('Failed to load queue.'))
      .finally(() => setLoading(false))
  }, [])

  async function handleLogout() {
    await authApi.logout().catch(() => {})
    logout()
    navigate('/login')
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white border-b px-6 py-3 flex justify-between items-center">
        <span className="font-semibold text-gray-800">CDF — Officer Dashboard</span>
        <button onClick={handleLogout} className="text-sm text-red-600 hover:underline">
          Log Out
        </button>
      </nav>

      <main className="max-w-3xl mx-auto p-6 space-y-4">
        <PrototypeDisclaimer />
        <h1 className="text-xl font-bold text-gray-800">Review Queue</h1>
        <p className="text-sm text-gray-500">
          Applications pending human review. Click to begin two-step assessment.
        </p>

        {loading && <p className="text-gray-500 text-sm">Loading…</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        {!loading && queue.length === 0 && (
          <div className="text-center py-12 text-gray-400">No applications in queue.</div>
        )}

        <div className="space-y-3">
          {queue.map((item) => (
            <div key={item.id} className="bg-white rounded-lg border p-4 flex justify-between items-center shadow-sm">
              <div>
                <p className="text-xs font-mono text-gray-400">{item.id}</p>
                <p className="text-sm text-gray-600 mt-0.5">
                  Submitted: {new Date(item.created_at).toLocaleString()}
                </p>
                <div className="mt-1.5">
                  <StatusBadge status={item.status} />
                </div>
              </div>
              <Link
                to={`/officer/applications/${item.id}`}
                className="bg-indigo-600 text-white px-4 py-2 rounded text-sm hover:bg-indigo-700"
              >
                Review
              </Link>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
