/**
 * Applicant Notifications page — HDFC-styled notification inbox.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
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

  const unreadCount = items.filter((i) => !i.read).length

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader unreadCount={unreadCount} />
      <main className="max-w-3xl mx-auto p-6 space-y-5">
        <Link to="/dashboard" className="text-sm font-medium text-[#004C8F] hover:underline">
          ← Back to Dashboard
        </Link>
        <div className="flex justify-between items-center">
          <h1 className="text-2xl font-bold text-slate-900">Notifications</h1>
          <span className="text-xs font-medium text-slate-500">{unreadCount} unread</span>
        </div>

        {loading && <p className="text-sm text-slate-500">Loading…</p>}
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!loading && items.length === 0 && (
          <div className="bg-white rounded-lg border border-slate-200 p-8 text-center text-sm text-slate-500">
            No notifications yet.
          </div>
        )}

        <div className="space-y-3">
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-lg border p-4 shadow-sm ${
                n.read ? 'bg-white border-slate-200' : 'bg-blue-50/70 border-[#004C8F]/30'
              }`}
            >
              <div className="flex justify-between items-start gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {!n.read && <span className="w-2 h-2 rounded-full bg-[#ED1C24]" />}
                    <p className="text-sm font-semibold text-slate-900">{n.event_type}</p>
                  </div>
                  <p className="text-xs text-slate-600 font-mono">
                    {JSON.stringify(n.payload)}
                  </p>
                  <p className="text-xs text-slate-400">
                    {new Date(n.created_at).toLocaleString()}
                  </p>
                  {n.application_id && (
                    <Link
                      to={`/applications/${n.application_id}`}
                      className="inline-block text-xs font-semibold text-[#004C8F] hover:underline"
                    >
                      View Application →
                    </Link>
                  )}
                </div>
                {!n.read && (
                  <button
                    onClick={() => markRead(n.id)}
                    className="text-xs bg-[#004C8F] text-white px-3 py-1.5 rounded font-semibold hover:bg-[#00386B] shrink-0"
                  >
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
