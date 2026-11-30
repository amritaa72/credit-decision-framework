/**
 * Officer Queue — HDFC-inspired Credit Underwriting Workbench with version & status filters.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { officerApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import { StatusBadge } from '../../components/StatusBadge'
import { PrototypeDisclaimer } from '../../components/PrototypeDisclaimer'
import { QueueCharts } from '../../components/QueueCharts'
import type { QueueAnalytics } from '../../components/QueueCharts'
import type { ApplicationStatus } from '../../types'

interface QueueItem {
  id: string
  status: ApplicationStatus
  created_at: string
  data_version?: number
  updated_at?: string
  applicant_ref?: string
}

export default function OfficerQueue() {
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [analytics, setAnalytics] = useState<QueueAnalytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [verFilter, setVerFilter] = useState<'all' | 1 | 2 | 3>('all')
  const [search, setSearch] = useState('')

  useEffect(() => {
    Promise.all([officerApi.getQueue(), officerApi.getAnalytics()])
      .then(([qRes, aRes]) => {
        setQueue(qRes.data)
        setAnalytics(aRes.data)
      })
      .catch(() => setError('Failed to load queue.'))
      .finally(() => setLoading(false))
  }, [])

  const v1Count = queue.filter((q) => q.data_version === 1).length
  const v2Count = queue.filter((q) => q.data_version === 2).length
  const v3Count = queue.filter((q) => q.data_version === 3).length

  const filtered = queue.filter((item) => {
    if (verFilter !== 'all' && item.data_version !== verFilter) return false
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      return (
        item.id.toLowerCase().includes(q) ||
        (item.applicant_ref ?? '').toLowerCase().includes(q)
      )
    }
    return true
  })

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />

      <main className="max-w-5xl mx-auto p-6 space-y-5">
        <PrototypeDisclaimer />

        <div className="flex flex-wrap justify-between items-end gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Underwriting Review Queue</h1>
            <p className="text-sm text-slate-500">
              Applications pending human review. Select a case to begin two-step assessment.
            </p>
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID or Applicant #…"
            className="border border-slate-300 bg-white rounded-md px-3 py-1.5 text-sm w-60 focus:outline-none focus:ring-2 focus:ring-[#004C8F]"
          />
        </div>

        {/* Version KPI Filter Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setVerFilter('all')}
            className={`text-left rounded-lg border p-4 shadow-sm transition-colors ${
              verFilter === 'all' ? 'bg-[#004C8F] text-white border-[#004C8F]' : 'bg-white border-slate-200 hover:border-[#004C8F]'
            }`}
          >
            <p className={`text-xs font-medium uppercase ${verFilter === 'all' ? 'text-blue-100' : 'text-slate-500'}`}>
              All Versions
            </p>
            <p className="text-2xl font-bold mt-1">{queue.length}</p>
          </button>
          {([
            { ver: 1 as const, label: 'Version 1', count: v1Count },
            { ver: 2 as const, label: 'Version 2', count: v2Count },
            { ver: 3 as const, label: 'Version 3', count: v3Count },
          ]).map(({ ver, label, count }) => (
            <button
              key={ver}
              type="button"
              onClick={() => setVerFilter(ver)}
              className={`text-left rounded-lg border p-4 shadow-sm transition-colors ${
                verFilter === ver ? 'bg-[#004C8F] text-white border-[#004C8F]' : 'bg-white border-slate-200 hover:border-[#004C8F]'
              }`}
            >
              <p className={`text-xs font-medium uppercase ${verFilter === ver ? 'text-blue-100' : 'text-slate-500'}`}>
                {label}
              </p>
              <p className="text-2xl font-bold mt-1">{count}</p>
            </button>
          ))}
        </div>

        {analytics && <QueueCharts data={analytics} />}

        {loading && <p className="text-slate-500 text-sm">Loading review queue…</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        {!loading && filtered.length === 0 && (
          <div className="bg-white rounded-lg border border-slate-200 text-center py-12 text-slate-400">
            No matching applications in queue.
          </div>
        )}

        <div className="space-y-2.5">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="bg-white rounded-lg border border-slate-200 p-4 flex flex-wrap justify-between items-center gap-4 shadow-sm hover:border-[#004C8F]/60 transition-colors"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-mono text-slate-400">{item.id}</p>
                  {item.data_version !== undefined && (
                    <span className="px-2 py-0.5 rounded bg-blue-50 text-[#004C8F] text-xs font-bold">
                      v{item.data_version}
                    </span>
                  )}
                  {item.applicant_ref && (
                    <span className="text-xs text-slate-600 font-mono bg-slate-100 px-2 py-0.5 rounded">
                      Applicant #{item.applicant_ref}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Created: {new Date(item.created_at).toLocaleString()}
                  {item.updated_at && item.updated_at !== item.created_at && (
                    <span className="ml-2 text-slate-400">
                      · Updated: {new Date(item.updated_at).toLocaleString()}
                    </span>
                  )}
                </p>
                <div className="mt-2">
                  <StatusBadge status={item.status} />
                </div>
              </div>
              <Link
                to={`/officer/applications/${item.id}`}
                className="bg-[#004C8F] text-white px-4 py-2 rounded-md text-xs font-semibold hover:bg-[#00386B] transition-colors"
              >
                Review Case →
              </Link>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
