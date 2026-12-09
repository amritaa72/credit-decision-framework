/**
 * Applicant Dashboard — NeuroBank dark-navy credit application overview.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bell, CheckCircle2, Clock, FileText, Plus } from 'lucide-react'
import { applicantApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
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
    <AppShell
      title="My Credit Applications"
      subtitle="Track decision lifecycle, read AI explanations, request corrections, or submit a new loan"
      unreadCount={unread}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 flex-1">
            <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
              <div className="flex justify-between items-center text-[11px] font-semibold text-[#646BA2] uppercase">
                <span>Total Applications</span>
                <FileText size={14} className="text-[#3B5BFD]" />
              </div>
              <p className="text-2xl font-bold text-[#F5F6FC] mt-1">{apps.length}</p>
            </div>
            <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
              <div className="flex justify-between items-center text-[11px] font-semibold text-[#646BA2] uppercase">
                <span>In Review</span>
                <Clock size={14} className="text-amber-400" />
              </div>
              <p className="text-2xl font-bold text-[#F5F6FC] mt-1">{inReviewCount}</p>
            </div>
            <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
              <div className="flex justify-between items-center text-[11px] font-semibold text-[#646BA2] uppercase">
                <span>Completed</span>
                <CheckCircle2 size={14} className="text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-emerald-300 mt-1">{outcomeCount}</p>
            </div>
            <Link
              to="/notifications"
              className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4 hover:border-[#0D17E7] transition-colors"
            >
              <div className="flex justify-between items-center text-[11px] font-semibold text-[#646BA2] uppercase">
                <span>Unread Alerts</span>
                <Bell size={14} className="text-rose-400" />
              </div>
              <p className="text-2xl font-bold text-rose-300 mt-1">{unread}</p>
            </Link>
          </div>
          <Link
            to="/apply"
            className="inline-flex items-center gap-2 bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-5 py-3 rounded-xl text-sm font-semibold hover:opacity-95 shadow-lg shadow-[#0D17E7]/25 shrink-0"
          >
            <Plus size={16} /> New Credit Application
          </Link>
        </div>

        {loading && <p className="text-[#B2B5CA] text-sm">Loading applications…</p>}
        {error && <p className="text-rose-300 text-sm">{error}</p>}

        {!loading && apps.length === 0 && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 text-center py-14 px-6">
            <p className="text-[#B2B5CA] font-medium">No credit applications yet.</p>
            <Link to="/apply" className="mt-3 inline-block text-[#3B5BFD] hover:underline text-sm font-semibold">
              Submit your first application →
            </Link>
          </div>
        )}

        <div className="space-y-3">
          {apps.map((app) => (
            <div
              key={app.id}
              className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 flex flex-wrap justify-between items-center gap-4 hover:border-[#3B5BFD] transition-colors"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-mono text-[#646BA2]">{app.id}</span>
                  <span
                    className="px-2 py-0.5 rounded-full bg-[#131C58] border border-[#1B268E] text-[#B2B5CA] text-[11px] font-semibold"
                    title="System / policy version"
                  >
                    Policy v{app.data_version}
                  </span>
                  {app.loan_history?.has_prior_loan && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-700/50 text-[11px] font-semibold">
                      Prior Loan on Record ({app.loan_history.prior_approved_loans_count})
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-[#F5F6FC]">
                  {String(app.data?.NAME_CONTRACT_TYPE ?? 'Credit Application')} · Loan ₹
                  {Number(app.data?.AMT_CREDIT ?? 0).toLocaleString()}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <StatusBadge status={app.status} />
                  {app.model_assessment && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        app.model_assessment.predicted_class === 1
                          ? 'bg-rose-950/70 text-rose-300 border border-rose-700/60'
                          : 'bg-emerald-950/70 text-emerald-300 border border-emerald-700/60'
                      }`}
                    >
                      AI Risk: {(app.model_assessment.probability * 100).toFixed(1)}%
                    </span>
                  )}
                  {app.outcome && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        app.outcome.decision === 'APPROVED'
                          ? 'bg-emerald-600 text-white'
                          : app.outcome.decision === 'DECLINED'
                            ? 'bg-rose-600 text-white'
                            : 'bg-amber-600 text-white'
                      }`}
                    >
                      Decision: {app.outcome.decision}
                    </span>
                  )}
                  <span className="text-xs text-[#646BA2]">
                    Created {new Date(app.created_at).toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="flex gap-3 items-center">
                {['RISK_ASSESSED', 'PENDING_HUMAN_REVIEW', 'HUMAN_REVIEW_IN_PROGRESS', 'OUTCOME_RECORDED'].includes(app.status) && (
                  <Link
                    to={`/applications/${app.id}/explanation`}
                    className="border border-[#1B268E] bg-[#131C58]/60 text-[#F5F6FC] hover:bg-[#131C58] px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors"
                  >
                    Explanation &amp; Appeals
                  </Link>
                )}
                <Link
                  to={`/applications/${app.id}`}
                  className="bg-[#0D17E7] text-white px-4 py-2 rounded-xl text-xs font-semibold hover:opacity-90"
                >
                  Details →
                </Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  )
}
