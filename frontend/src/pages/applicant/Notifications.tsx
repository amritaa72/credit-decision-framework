/**
 * Applicant Notifications page — dark-navy notification inbox.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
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
    <AppShell
      title="Notifications"
      subtitle={`${unreadCount} unread status, correction, and governance update(s)`}
      unreadCount={unreadCount}
    >
      <div className="max-w-3xl space-y-5">
        <Link to="/dashboard" className="text-xs font-semibold text-[#3B5BFD] hover:underline">
          ← Back to My Applications
        </Link>

        {loading && <p className="text-sm text-[#B2B5CA]">Loading…</p>}
        {error && <p className="text-sm text-rose-300">{error}</p>}
        {!loading && items.length === 0 && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-8 text-center text-sm text-[#646BA2]">
            No notifications yet.
          </div>
        )}

        <div className="space-y-3">
          {items.map((n) => (
            <div
              key={n.id}
              className={`rounded-2xl border p-4 ${
                n.read
                  ? 'bg-[#0B102B] border-[#1B268E]/40'
                  : 'bg-[#131C58]/60 border-[#0D17E7]'
              }`}
            >
              <div className="flex justify-between items-start gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {!n.read && <span className="w-2 h-2 rounded-full bg-[#3B5BFD]" />}
                    <p className="text-sm font-semibold text-[#F5F6FC]">{n.event_type}</p>
                  </div>
                  <p className="text-xs text-[#B2B5CA] font-mono break-all">
                    {JSON.stringify(n.payload)}
                  </p>
                  <p className="text-xs text-[#646BA2]">
                    {new Date(n.created_at).toLocaleString()}
                  </p>
                  {n.application_id && (
                    <Link
                      to={`/applications/${n.application_id}`}
                      className="inline-block text-xs font-semibold text-[#3B5BFD] hover:underline pt-1"
                    >
                      View Application →
                    </Link>
                  )}
                </div>
                {!n.read && (
                  <button
                    onClick={() => markRead(n.id)}
                    className="text-xs bg-[#0D17E7] text-white px-3 py-1.5 rounded-xl font-semibold hover:opacity-90 shrink-0"
                  >
                    Mark Read
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  )
}
