/**
 * ApplicationStatus page — shows current state, policy/system version history, and prior loan notice.
 */
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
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

  if (error && !app) return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <div className="max-w-4xl mx-auto p-6 text-red-600">{error}</div>
    </div>
  )
  if (!app) return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <div className="max-w-4xl mx-auto p-6 text-slate-500">Loading application…</div>
    </div>
  )

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-4xl mx-auto p-6 space-y-5">
        <Link to="/dashboard" className="text-sm font-medium text-[#004C8F] hover:underline">
          ← Back to My Applications
        </Link>

        <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
          <div className="flex flex-wrap justify-between items-start gap-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900 mb-1">Application Detail</h1>
              <p className="text-xs text-slate-400 font-mono break-all">{app.id}</p>
            </div>
            <StatusBadge status={app.status} />
          </div>

          <dl className="mt-5 grid grid-cols-2 sm:grid-cols-3 gap-4 border-t border-slate-100 pt-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500 uppercase">Created</dt>
              <dd className="text-slate-800 font-medium mt-0.5">{new Date(app.created_at).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 uppercase">Schema</dt>
              <dd className="text-slate-800 font-mono text-xs mt-1">{app.feature_schema_version}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 uppercase">Policy / System Version</dt>
              <dd className="text-[#004C8F] font-bold mt-0.5">v{app.data_version}</dd>
            </div>
          </dl>

          {app.loan_history && (app.loan_history.has_prior_loan || app.loan_history.has_prior_applications) && (
            <div className={`mt-4 rounded-lg border px-4 py-3 text-xs ${
              app.loan_history.has_prior_loan
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-blue-50 border-blue-200 text-[#004C8F]'
            }`}>
              <p className="font-semibold">
                {app.loan_history.has_prior_loan
                  ? `Prior loan on record: ${app.loan_history.prior_approved_loans_count} approved loan(s) previously held under your account.`
                  : `Prior application history: ${app.loan_history.prior_applications_count} earlier application(s) on record under your account.`}
              </p>
            </div>
          )}

          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

          <div className="mt-5 flex gap-3 flex-wrap items-center">
            {app.status === 'DRAFT' && (
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="bg-[#004C8F] text-white px-5 py-2 rounded-md text-sm font-semibold hover:bg-[#00386B] disabled:opacity-50"
              >
                {submitting ? 'Submitting…' : 'Submit Application'}
              </button>
            )}
            {EXPLAINED_STATES.has(app.status) && (
              <Link
                to={`/applications/${app.id}/explanation`}
                className="bg-purple-700 text-white px-5 py-2 rounded-md text-sm font-semibold hover:bg-purple-800"
              >
                View Explanation
              </Link>
            )}
            <Link
              to="/apply"
              className="border border-[#004C8F] text-[#004C8F] px-4 py-2 rounded-md text-sm font-semibold hover:bg-blue-50"
            >
              + Apply for Another Loan
            </Link>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Submitted applications are immutable under Policy Version v{app.data_version}. To request additional credit, submit a new loan application under a new ID.
          </p>

          {app.note && (
            <p className="mt-4 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              {app.note}
            </p>
          )}
        </div>

        {/* AI Prototype Risk Estimate Summary (reflected automatically after submission) */}
        {app.model_assessment && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-2">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                AI Prototype Risk Assessment
              </h2>
              <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                app.model_assessment.predicted_class === 1
                  ? 'bg-rose-100 text-[#ED1C24]'
                  : 'bg-emerald-100 text-emerald-800'
              }`}>
                {app.model_assessment.predicted_class === 1
                  ? 'Flagged Higher Risk (Pending Human Review)'
                  : 'Lower Risk Estimate (Pending Human Review)'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <span className="text-slate-500 block">Estimated Risk Score</span>
                <strong className="font-mono text-sm text-slate-900">
                  {(app.model_assessment.probability * 100).toFixed(2)}%
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Policy Threshold</span>
                <strong className="font-mono text-sm text-slate-900">
                  {(app.model_assessment.threshold_used * 100).toFixed(2)}%
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">Assessed At</span>
                <strong className="text-slate-800">
                  {new Date(app.model_assessment.assessed_at).toLocaleString()}
                </strong>
              </div>
            </div>
            <p className="text-xs text-slate-500">
              Note: This AI risk estimate is advisory only. A human credit officer records the binding lending decision. Click{' '}
              <Link to={`/applications/${app.id}/explanation`} className="text-[#004C8F] font-semibold hover:underline">
                View Explanation &amp; Challenge
              </Link>{' '}
              for policy checks and to request human review if unsatisfied.
            </p>
          </div>
        )}

        {/* Final Human Officer Decision (when OUTCOME_RECORDED) */}
        {app.outcome && (
          <div className={`rounded-xl border p-5 shadow-sm space-y-2 ${
            app.outcome.decision === 'APPROVED'
              ? 'bg-emerald-50 border-emerald-300'
              : app.outcome.decision === 'DECLINED'
                ? 'bg-rose-50 border-rose-300'
                : 'bg-amber-50 border-amber-300'
          }`}>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-base font-bold text-slate-900">
                Final Officer Lending Decision: {app.outcome.decision}
              </h2>
              <span className="text-xs text-slate-600">
                Recorded {new Date(app.outcome.recorded_at).toLocaleString()}
              </span>
            </div>
            <p className="text-sm text-slate-800">{app.outcome.rationale}</p>
          </div>
        )}

        {versions.length > 0 && <VersionHistoryPanel versions={versions} />}
      </main>
    </div>
  )
}
