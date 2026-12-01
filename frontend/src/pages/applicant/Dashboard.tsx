/**
 * Applicant Dashboard — HDFC-inspired credit application overview.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import { StatusBadge } from '../../components/StatusBadge'
import type { Application } from '../../types'

export default function ApplicantDashboard() {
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

  const inReviewCount = apps.filter((a) =>
    ['SUBMITTED', 'VALIDATING', 'RISK_ASSESSED', 'PENDING_HUMAN_REVIEW', 'PENDING_MANUAL_ASSESSMENT', 'HUMAN_REVIEW_IN_PROGRESS'].includes(a.status)
  ).length
  const outcomeCount = apps.filter((a) => a.status === 'OUTCOME_RECORDED').length

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader unreadCount={unread} />

      <main className="max-w-5xl mx-auto p-6 space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">My Credit Applications</h1>
            <p className="text-sm text-slate-500">
              Track application status, manage versioned amendments, and view risk explanations.
            </p>
          </div>
          <Link
            to="/apply"
            className="bg-[#004C8F] text-white px-5 py-2.5 rounded-md text-sm font-semibold hover:bg-[#00386B] shadow-sm transition-colors"
          >
            + New Credit Application
          </Link>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500 uppercase">Total Applications</p>
            <p className="text-2xl font-bold text-[#004C8F] mt-1">{apps.length}</p>
          </div>
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500 uppercase">In Review</p>
            <p className="text-2xl font-bold text-slate-800 mt-1">{inReviewCount}</p>
          </div>
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-sm">
            <p className="text-xs font-medium text-slate-500 uppercase">Completed</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1">{outcomeCount}</p>
          </div>
          <Link to="/notifications" className="bg-white rounded-lg border border-slate-200 p-4 shadow-sm hover:border-[#004C8F] transition-colors">
            <p className="text-xs font-medium text-slate-500 uppercase">Unread Alerts</p>
            <p className="text-2xl font-bold text-[#ED1C24] mt-1">{unread}</p>
          </Link>
        </div>

        {loading && <p className="text-slate-500 text-sm">Loading applications…</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        {!loading && apps.length === 0 && (
          <div className="bg-white rounded-lg border border-slate-200 text-center py-14 px-6 shadow-sm">
            <p className="text-slate-600 font-medium">No credit applications yet.</p>
            <Link to="/apply" className="mt-3 inline-block text-[#004C8F] hover:underline text-sm font-semibold">
              Submit your first application →
            </Link>
          </div>
        )}

        <div className="space-y-3">
          {apps.map((app) => (
            <div
              key={app.id}
              className="bg-white rounded-lg border border-slate-200 p-5 flex flex-wrap justify-between items-center gap-4 shadow-sm hover:border-[#004C8F]/50 transition-colors"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-slate-400">{app.id}</span>
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-[#004C8F] text-xs font-semibold" title="System / policy version">
                    v{app.data_version}
                  </span>
                  {app.loan_history?.has_prior_loan && (
                    <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                      Prior Loan on Record ({app.loan_history.prior_approved_loans_count})
                    </span>
                  )}
                </div>
                <p className="text-sm font-medium text-slate-800">
                  {String(app.data?.NAME_CONTRACT_TYPE ?? 'Credit Application')} · Loan ₹
                  {Number(app.data?.AMT_CREDIT ?? 0).toLocaleString()}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <StatusBadge status={app.status} />
                  {app.model_assessment && (
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                      app.model_assessment.predicted_class === 1
                        ? 'bg-rose-50 text-[#ED1C24] border border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    }`}>
                      AI Risk: {(app.model_assessment.probability * 100).toFixed(1)}%
                    </span>
                  )}
                  {app.outcome && (
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      app.outcome.decision === 'APPROVED'
                        ? 'bg-emerald-600 text-white'
                        : app.outcome.decision === 'DECLINED'
                          ? 'bg-[#ED1C24] text-white'
                          : 'bg-amber-600 text-white'
                    }`}>
                      Decision: {app.outcome.decision}
                    </span>
                  )}
                  <span className="text-xs text-slate-400">
                    Created {new Date(app.created_at).toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="flex gap-3 items-center">
                {['RISK_ASSESSED', 'PENDING_HUMAN_REVIEW', 'HUMAN_REVIEW_IN_PROGRESS', 'OUTCOME_RECORDED'].includes(app.status) && (
                  <Link
                    to={`/applications/${app.id}/explanation`}
                    className="px-3.5 py-1.5 rounded border border-purple-300 text-purple-700 text-xs font-semibold hover:bg-purple-50"
                  >
                    Explanation
                  </Link>
                )}
                <Link
                  to={`/applications/${app.id}`}
                  className="px-4 py-1.5 rounded bg-[#004C8F] text-white text-xs font-semibold hover:bg-[#00386B]"
                >
                  Open →
                </Link>
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
