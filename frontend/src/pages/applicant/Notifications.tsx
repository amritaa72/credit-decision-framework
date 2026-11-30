/**
 * Applicant Notifications page — lists status/explanation/outcome notifications
 * and lets the applicant mark unread notifications as read.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import type { Notification } from '../../types'

export default function Notifications() {
  const [items, setItems] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    applicantApi.listNotifications(false)
      .then((r) => setItems(r.data))
      .catch(() => setError('Failed to load notifications.'))
      .finally(() => setLoading(false))
  }, [])

  async function markRead(id: string) {
    try {
      await applicantApi.markNotificationRead(id)
      setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
    } catch {
      setError('Could not mark notification as read.')
    }
  }

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-5">
      <Link to="/dashboard" className="text-sm text-indigo-600 hover:underline">
        ← Back to Dashboard
      </Link>
      <h1 className="text-xl font-bold text-gray-800">Notifications</h1>

      {loading && <p className="text-sm text-gray-500">Loading…</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!loading && items.length === 0 && (
        <p className="text-sm text-gray-500">No notifications yet.</p>
      )}

      <div className="space-y-3">
        {items.map((n) => (
          <div
            key={n.id}
            className={`rounded-lg border p-4 shadow-sm ${
              n.read ? 'bg-white border-gray-200' : 'bg-indigo-50 border-indigo-200'
            }`}
          >
            <div className="flex justify-between items-start gap-4">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-gray-800">{n.event_type}</p>
                <p className="text-xs text-gray-600 font-mono">
                  {JSON.stringify(n.payload)}
                </p>
                <p className="text-xs text-gray-400">
                  {new Date(n.created_at).toLocaleString()}
                </p>
                {n.application_id && (
                  <Link
                    to={`/applications/${n.application_id}`}
                    className="inline-block text-xs text-indigo-600 hover:underline"
                  >
                    View Application →
                  </Link>
                )}
              </div>
              {!n.read && (
                <button
                  onClick={() => markRead(n.id)}
                  className="text-xs bg-indigo-600 text-white px-2.5 py-1 rounded hover:bg-indigo-700 shrink-0"
                >
                  Mark Read
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
