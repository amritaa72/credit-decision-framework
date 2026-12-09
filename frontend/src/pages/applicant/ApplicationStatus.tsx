/**
 * ApplicationStatus page — immutable submission view, policy/system version history, and prior-loan tracking.
 */
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
import { StatusBadge } from '../../components/StatusBadge'
import { VersionHistoryPanel } from '../../components/VersionHistoryPanel'
import type { Application, ApplicationVersion } from '../../types'

const EXPLAINED_STATES = new Set([
  'RISK_ASSESSED', 'PENDING_HUMAN_REVIEW', 'HUMAN_REVIEW_IN_PROGRESS', 'OUTCOME_RECORDED',
])

const PROCESSING_STATES = new Set(['SUBMITTED', 'VALIDATING'])

function formatError(err: unknown, fallback: string): string {
  const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) {
    return raw.map((e: { msg?: string; loc?: string[] }) =>
      `${e.loc?.slice(1).join('.') ?? '?'}: ${e.msg ?? 'invalid'}`).join(' | ')
  }
  return fallback
}

export default function ApplicationStatus() {
  const { id } = useParams<{ id: string }>()
  const [app, setApp] = useState<Application | null>(null)
  const [versions, setVersions] = useState<ApplicationVersion[]>([])
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load() {
      try {
        const [appRes, verRes] = await Promise.all([
          applicantApi.getApplication(id!),
          applicantApi.listVersions(id!),
        ])
        if (cancelled) return
        setApp(appRes.data)
        setVersions(verRes.data)
        if (PROCESSING_STATES.has(appRes.data.status)) {
          timer = setTimeout(load, 2000)
        }
      } catch {
        if (!cancelled) setError('Application not found.')
      }
    }

    load()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [id])

  async function handleSubmit() {
    if (!id) return
    setSubmitting(true)
    try {
      const r = await applicantApi.submitApplication(id)
      setApp(r.data)
      if (PROCESSING_STATES.has(r.data.status)) {
        setTimeout(() => {
          Promise.all([applicantApi.getApplication(id), applicantApi.listVersions(id)])
            .then(([appRes, verRes]) => {
              setApp(appRes.data)
              setVersions(verRes.data)
            })
            .catch(() => {})
        }, 2000)
      }
    } catch (err: unknown) {
      setError(formatError(err, 'Could not submit application.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (error && !app) {
    return (
      <AppShell title="Application Detail">
        <p className="text-rose-300 text-sm">{error}</p>
      </AppShell>
    )
  }
  if (!app) {
    return (
      <AppShell title="Application Detail">
        <p className="text-[#B2B5CA] text-sm">Loading application…</p>
      </AppShell>
    )
  }

  return (
    <AppShell title="Application Detail" subtitle={app.id}>
      <div className="max-w-4xl space-y-5">
        <Link to="/dashboard" className="text-xs font-semibold text-[#3B5BFD] hover:underline">
          ← Back to My Applications
        </Link>

        <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-6 space-y-4">
          <div className="flex flex-wrap justify-between items-start gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#F5F6FC]">Credit Application Record</h2>
              <p className="text-xs text-[#646BA2] font-mono break-all mt-0.5">{app.id}</p>
            </div>
            <StatusBadge status={app.status} />
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 border-t border-[#1B268E]/35 pt-4 text-sm">
            <div>
              <dt className="text-[11px] text-[#646BA2] uppercase font-semibold">Created</dt>
              <dd className="text-[#F5F6FC] font-medium mt-0.5">{new Date(app.created_at).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#646BA2] uppercase font-semibold">Schema</dt>
              <dd className="text-[#B2B5CA] font-mono text-xs mt-1">{app.feature_schema_version}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#646BA2] uppercase font-semibold">Policy / System Version</dt>
              <dd className="text-[#3B5BFD] font-bold mt-0.5">v{app.data_version}</dd>
            </div>
          </dl>

          {app.loan_history && (app.loan_history.has_prior_loan || app.loan_history.has_prior_applications) && (
            <div className={`rounded-xl border px-4 py-3 text-xs ${
              app.loan_history.has_prior_loan
                ? 'bg-amber-950/40 border-amber-700/50 text-amber-200'
                : 'bg-[#131C58]/60 border-[#0D17E7]/50 text-[#B2B5CA]'
            }`}>
              <p className="font-semibold">
                {app.loan_history.has_prior_loan
                  ? `Prior loan on record: ${app.loan_history.prior_approved_loans_count} approved loan(s) previously held under your account.`
                  : `Prior application history: ${app.loan_history.prior_applications_count} earlier application(s) on record under your account.`}
              </p>
            </div>
          )}

          {error && <p className="text-sm text-rose-300">{error}</p>}

          <div className="flex gap-3 flex-wrap items-center">
            {app.status === 'DRAFT' && (
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-5 py-2 rounded-xl text-xs font-semibold hover:opacity-95 disabled:opacity-50"
              >
                {submitting ? 'Submitting…' : 'Submit Application'}
              </button>
            )}
            {EXPLAINED_STATES.has(app.status) && (
              <Link
                to={`/applications/${app.id}/explanation`}
                className="bg-violet-700 hover:bg-violet-600 text-white px-5 py-2 rounded-xl text-xs font-semibold"
              >
                View Explanation, What-Ifs &amp; Appeals
              </Link>
            )}
            <Link
              to="/apply"
              className="border border-[#1B268E] bg-[#131C58]/50 text-[#F5F6FC] px-4 py-2 rounded-xl text-xs font-semibold hover:bg-[#131C58]"
            >
              + Apply for Another Loan
            </Link>
          </div>
          <p className="text-xs text-[#646BA2]">
            Submitted applications are immutable under Policy v{app.data_version}. If any field is inaccurate, submit an officer-reviewed correction request on the Explanation &amp; Appeals page.
          </p>

          {app.note && (
            <p className="text-xs text-amber-200 bg-amber-950/35 border border-amber-700/40 rounded-lg px-3 py-2">
              {app.note}
            </p>
          )}
        </div>

        {app.model_assessment && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-sm font-bold text-[#F5F6FC]">AI Prototype Risk Assessment</h2>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                app.model_assessment.predicted_class === 1
                  ? 'bg-rose-950 text-rose-300 border border-rose-700/60'
                  : 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
              }`}>
                {app.model_assessment.predicted_class === 1
                  ? 'Flagged Higher Risk (Pending Human Review)'
                  : 'Lower Risk Estimate (Pending Human Review)'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3.5">
              <div>
                <span className="text-[#646BA2] block">Estimated Risk Score</span>
                <strong className="font-mono text-sm text-[#F5F6FC]">
                  {(app.model_assessment.probability * 100).toFixed(2)}%
                </strong>
              </div>
              <div>
                <span className="text-[#646BA2] block">Policy Threshold</span>
                <strong className="font-mono text-sm text-[#F5F6FC]">
                  {(app.model_assessment.threshold_used * 100).toFixed(2)}%
                </strong>
              </div>
              <div>
                <span className="text-[#646BA2] block">Assessed At</span>
                <strong className="text-[#B2B5CA]">
                  {new Date(app.model_assessment.assessed_at).toLocaleString()}
                </strong>
              </div>
            </div>
          </div>
        )}

        {app.outcome && (
          <div className={`rounded-2xl border p-5 space-y-2 ${
            app.outcome.decision === 'APPROVED'
              ? 'bg-emerald-950/35 border-emerald-700/60'
              : app.outcome.decision === 'DECLINED'
                ? 'bg-rose-950/35 border-rose-700/60'
                : 'bg-amber-950/35 border-amber-700/60'
          }`}>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-base font-bold text-[#F5F6FC]">
                Final Officer Lending Decision: {app.outcome.decision}
              </h2>
              <span className="text-xs text-[#B2B5CA]">
                Recorded {new Date(app.outcome.recorded_at).toLocaleString()}
              </span>
            </div>
            <p className="text-sm text-[#F5F6FC]">{app.outcome.rationale}</p>
          </div>
        )}

        {versions.length > 0 && <VersionHistoryPanel versions={versions} />}
      </div>
    </AppShell>
  )
}
