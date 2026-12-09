/**
 * Officer Application Review — the two-step model reveal workflow.
 *
 * Step A: Officer sees applicant raw data only (no model output yet).
 *         → Application is transitioned to HUMAN_REVIEW_IN_PROGRESS on load.
 * Step B: Officer types independent assessment and submits.
 *         → POST /officer/applications/{id}/assess
 * Step C: Officer clicks "View Model Output" (only unlocked after Step B).
 *         → GET /officer/applications/{id}/model-output
 * Step D: Officer records final outcome (only unlocked after Step C).
 *         → POST /officer/applications/{id}/outcome
 *
 * The backend enforces this sequence; the UI also reflects it step-by-step.
 */
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { officerApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import { StatusBadge } from '../../components/StatusBadge'
import { PrototypeDisclaimer } from '../../components/PrototypeDisclaimer'
import { OfficerShapChart } from '../../components/OfficerShapChart'
import { ApplicantProfileCharts } from '../../components/ApplicantProfileCharts'
import { VersionHistoryPanel } from '../../components/VersionHistoryPanel'
import { formatFieldLabel, formatFieldValue } from '../../utils/fieldLabels'
import type { ApplicationStatus, ApplicationVersion, ModelOutput, ModelReleaseItem } from '../../types'

type Step = 'A' | 'B' | 'C' | 'D' | 'done'

interface AppDetail {
  id: string
  applicant_id?: string
  applicant_ref?: string
  status: ApplicationStatus
  data_version: number
  data: Record<string, unknown>
  feature_schema_version: string
  loan_history?: {
    has_prior_applications: boolean
    has_prior_loan: boolean
    prior_applications_count: number
    prior_approved_loans_count: number
    total_loans_held: number
  }
  review_progress?: {
    has_assessment: boolean
    assessment_text: string | null
    has_viewed_model: boolean
    has_outcome: boolean
    outcome: { decision: string; rationale: string } | null
  }
}

function formatApiError(err: unknown, fallback: string): string {
  const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) {
    return raw.map((e: { msg?: string; loc?: string[] }) =>
      `${e.loc?.slice(1).join('.') ?? 'input'}: ${e.msg ?? 'invalid'}`).join(' | ')
  }
  return fallback
}

export default function ApplicationReview() {
  const { id } = useParams<{ id: string }>()

  const [app, setApp] = useState<AppDetail | null>(null)
  const [versions, setVersions] = useState<ApplicationVersion[]>([])
  const [releases, setReleases] = useState<ModelReleaseItem[]>([])
  const [step, setStep] = useState<Step>('A')
  const [assessmentText, setAssessmentText] = useState('')
  const [modelOutput, setModelOutput] = useState<ModelOutput | null>(null)
  const [decision, setDecision] = useState<'APPROVED' | 'DECLINED' | 'REFERRED'>('REFERRED')
  const [rationale, setRationale] = useState('')
  const [targetReleaseId, setTargetReleaseId] = useState('')
  const [discrepancySummary, setDiscrepancySummary] = useState('')
  const [rollbackMsg, setRollbackMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  // Step A: load application (triggers HUMAN_REVIEW_IN_PROGRESS transition) + version history + resume progress
  useEffect(() => {
    if (!id) return
    Promise.all([officerApi.getApplication(id), officerApi.getVersions(id), officerApi.listReleases()])
      .then(async ([appRes, verRes, relRes]) => {
        const appData: AppDetail = appRes.data
        setApp(appData)
        setVersions(verRes.data)
        setReleases(relRes.data)

        const prog = appData.review_progress
        if (prog?.assessment_text) {
          setAssessmentText(prog.assessment_text)
        }
        if (prog?.has_viewed_model || prog?.has_outcome) {
          try {
            const mo = await officerApi.getModelOutput(id)
            setModelOutput(mo.data)
            const flaggedId = mo.data?.model_release?.id
            const other = relRes.data.find((rel: ModelReleaseItem) => rel.id !== flaggedId)
            if (other) setTargetReleaseId(other.id)
          } catch {
            // fallback if model output unavailable
          }
          setStep(prog.has_outcome ? 'done' : 'D')
        } else if (prog?.has_assessment) {
          setStep('C')
        } else {
          setStep('B')
        }
      })
      .catch(() => setError('Failed to load application.'))
      .finally(() => setLoading(false))
  }, [id])

  // Step B: submit assessment
  async function submitAssessment() {
    if (!id) return
    setSubmitting(true)
    setError(null)
    try {
      await officerApi.submitAssessment(id, assessmentText)
      setStep('C')
    } catch (err: unknown) {
      setError(formatApiError(err, 'Failed to submit assessment.'))
    } finally {
      setSubmitting(false)
    }
  }

  // Step C: view model output
  async function viewModelOutput() {
    if (!id) return
    setSubmitting(true)
    setError(null)
    try {
      const r = await officerApi.getModelOutput(id)
      setModelOutput(r.data)
      const flaggedId = r.data?.model_release?.id
      const other = releases.find((rel) => rel.id !== flaggedId)
      if (other) setTargetReleaseId(other.id)
      setStep('D')
    } catch (err: unknown) {
      setError(formatApiError(err, 'Failed to retrieve model output.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function escalateRollback() {
    const flaggedId = modelOutput?.model_release?.id
    if (!flaggedId || !targetReleaseId) return
    setSubmitting(true)
    setError(null)
    setRollbackMsg(null)
    try {
      await officerApi.proposeRollback(flaggedId, targetReleaseId, discrepancySummary)
      setRollbackMsg('Rollback proposal escalated to higher authorities for approval & customer re-assessment.')
      setDiscrepancySummary('')
    } catch (err: unknown) {
      setError(formatApiError(err, 'Failed to submit rollback proposal.'))
    } finally {
      setSubmitting(false)
    }
  }

  // Step D: record outcome
  async function recordOutcome() {
    if (!id) return
    setSubmitting(true)
    setError(null)
    try {
      await officerApi.recordOutcome(id, decision, rationale)
      setStep('done')
    } catch (err: unknown) {
      setError(formatApiError(err, 'Failed to record outcome.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <div className="max-w-4xl mx-auto p-6 text-slate-500">Loading application…</div>
    </div>
  )
  if (error && !app) return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <div className="max-w-4xl mx-auto p-6 text-red-600">{error}</div>
    </div>
  )

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-4xl mx-auto p-6 space-y-6">
        <Link to="/officer" className="text-sm font-medium text-[#004C8F] hover:underline">
          ← Back to Review Queue
        </Link>
        <PrototypeDisclaimer />

        {/* Clickable Two-Step Workflow Stepper */}
        <div className="bg-white rounded-lg border border-slate-200 p-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setStep('B')}
            className={`px-3 py-1.5 rounded transition-colors ${
              step === 'B'
                ? 'bg-[#004C8F] text-white'
                : 'text-emerald-700 hover:bg-emerald-50'
            }`}
          >
            1. Independent Assessment {step !== 'B' && '✓'}
          </button>
          <span className="text-slate-300">→</span>
          <button
            type="button"
            disabled={step === 'B'}
            title={step === 'B' ? 'Submit Step 1 assessment first to unlock Model & SHAP Reveal' : 'View Model & SHAP Reveal'}
            onClick={() => {
              if (modelOutput) setStep('D')
              else setStep('C')
            }}
            className={`px-3 py-1.5 rounded transition-colors ${
              step === 'C' || step === 'D'
                ? 'bg-[#004C8F] text-white'
                : step === 'done'
                  ? 'text-emerald-700 hover:bg-emerald-50'
                  : 'text-slate-400 cursor-not-allowed'
            }`}
          >
            {step === 'B' ? '🔒 ' : ''}2. Model &amp; SHAP Reveal {(step === 'D' || step === 'done') && '✓'}
          </button>
          <span className="text-slate-300">→</span>
          <button
            type="button"
            disabled={step === 'B' || step === 'C'}
            title={step === 'B' || step === 'C' ? 'Reveal model output first to record final outcome' : 'Final Outcome'}
            onClick={() => {
              if (app?.review_progress?.has_outcome) setStep('done')
              else if (modelOutput) setStep('D')
            }}
            className={`px-3 py-1.5 rounded transition-colors ${
              step === 'done'
                ? 'bg-emerald-600 text-white'
                : step === 'D'
                  ? 'bg-[#004C8F] text-white'
                  : 'text-slate-400 cursor-not-allowed'
            }`}
          >
            {step === 'B' || step === 'C' ? '🔒 ' : ''}3. Final Outcome {step === 'done' && '✓'}
          </button>
        </div>
        {step === 'B' && (
          <p className="text-xs text-[#004C8F] bg-blue-50 border border-blue-200 rounded-md px-3 py-2">
            <strong>Two-step anti-bias rule:</strong> Steps 2 (Model &amp; SHAP Reveal) and 3 (Final Outcome) unlock automatically as soon as you submit your independent assessment below.
          </p>
        )}

      {/* Application data — always visible */}
      {app && (
        <div className="bg-white rounded-lg border p-5 shadow-sm">
          <div className="flex flex-wrap justify-between items-start gap-4 mb-3">
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg font-bold text-gray-800">Application Review</h1>
                <StatusBadge status={app.status} />
              </div>
              <p className="text-xs font-mono text-gray-400 mt-0.5">{app.id}</p>
            </div>
            <div className="text-right bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 min-w-[170px]">
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                Applicant ID
              </div>
              <div className="text-xs font-mono font-bold text-slate-800 break-all">
                {app.applicant_ref ?? app.applicant_id ?? '—'}
              </div>
              <div className="mt-1 pt-1 border-t border-slate-200 text-xs text-slate-600">
                Loans Held: <span className="font-bold text-[#004C8F]">{app.loan_history?.total_loans_held ?? 0}</span>
              </div>
            </div>
          </div>

          {app.loan_history && (app.loan_history.has_prior_loan || app.loan_history.has_prior_applications) && (
            <div className={`mb-3 rounded-md border px-3 py-2 text-xs ${
              app.loan_history.has_prior_loan
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-blue-50 border-blue-200 text-[#004C8F]'
            }`}>
              {app.loan_history.has_prior_loan
                ? `Prior loan alert: this applicant holds ${app.loan_history.prior_approved_loans_count} prior approved loan(s) (${app.loan_history.prior_applications_count} prior application(s)).`
                : `Repeat applicant: ${app.loan_history.prior_applications_count} prior application(s) on record (0 approved loans yet).`}
            </div>
          )}

          <div className="mt-4 space-y-4">
            <ApplicantProfileCharts data={app.data} />
            <div>
              <h2 className="text-sm font-semibold text-gray-700 mb-2">
                Applicant Data (Policy v{app.data_version})
              </h2>
              <div className="rounded bg-gray-50 border p-4 text-xs overflow-auto max-h-72 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                {Object.entries(app.data).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 border-b border-gray-100 py-1">
                    <span className="text-gray-600 truncate" title={k}>
                      {formatFieldLabel(k)}
                    </span>
                    <span className="text-gray-900 font-semibold font-mono text-right shrink-0">
                      {formatFieldValue(k, v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {versions.length > 0 && <VersionHistoryPanel versions={versions} />}

      {/* Step B: Assessment (or read-only if already submitted) */}
      {step === 'B' && (
        <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <span className="bg-[#004C8F] text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">1</span>
            <h2 className="text-base font-semibold text-gray-800">Your Independent Assessment</h2>
          </div>
          <p className="text-sm text-gray-600">
            Review the applicant data above and record your independent assessment
            <strong> before</strong> viewing the model output. This record is immutable.
          </p>
          <textarea
            value={assessmentText}
            onChange={(e) => setAssessmentText(e.target.value)}
            readOnly={Boolean(app?.review_progress?.has_assessment)}
            rows={5}
            minLength={10}
            placeholder="Enter your assessment based on the applicant data only (minimum 10 characters)…"
            className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#004C8F] read-only:bg-slate-50"
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          {app?.review_progress?.has_assessment ? (
            <button
              type="button"
              onClick={() => (modelOutput ? setStep('D') : setStep('C'))}
              className="bg-[#004C8F] text-white px-5 py-2 rounded text-sm font-medium hover:bg-[#00386B]"
            >
              Proceed to Step 2: Model &amp; SHAP Reveal →
            </button>
          ) : (
            <button
              onClick={submitAssessment}
              disabled={submitting || assessmentText.trim().length < 10}
              className="bg-[#004C8F] text-white px-5 py-2 rounded text-sm font-medium hover:bg-[#00386B] disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit Assessment & Unlock Model Output'}
            </button>
          )}
        </div>
      )}

      {/* Step C: View model output */}
      {step === 'C' && (
        <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <span className="bg-green-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">✓</span>
            <span className="text-sm text-green-700 font-medium">Assessment submitted.</span>
          </div>
          <div className="flex items-center gap-2 mt-2">
            <span className="bg-indigo-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">2</span>
            <h2 className="text-base font-semibold text-gray-800">View Model Output</h2>
          </div>
          <p className="text-sm text-gray-600">
            You may now view the model's risk estimate. This action is logged.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            onClick={viewModelOutput}
            disabled={submitting}
            className="bg-purple-600 text-white px-5 py-2 rounded text-sm font-medium hover:bg-purple-700 disabled:opacity-50"
          >
            {submitting ? 'Loading…' : 'View Model Output'}
          </button>
        </div>
      )}

      {/* Step D: Model output + outcome form */}
      {step === 'D' && modelOutput && (
        <div className="space-y-4">
          {/* Model output panel */}
          <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <span className="bg-green-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">✓</span>
              <h2 className="text-base font-semibold text-gray-800">Model Output</h2>
            </div>
            {modelOutput.model_output_available && modelOutput.prediction ? (
              <OfficerShapChart modelOutput={modelOutput} applicantData={app?.data} />
            ) : (
              <p className="text-sm text-orange-700 bg-orange-50 border border-orange-200 rounded p-3">
                {modelOutput.message ?? 'No model output available. Use your independent assessment.'}
              </p>
            )}
          </div>

          {/* Escalate version discrepancy to higher authority */}
          {modelOutput.model_output_available && modelOutput.model_release?.id && (
            <div className="bg-amber-50/70 rounded-xl border border-amber-300 p-5 shadow-sm space-y-3">
              <h3 className="text-sm font-bold text-amber-950">
                Discrepancy in Model / Code Version? Escalate to Higher Authority
              </h3>
              <p className="text-xs text-amber-900">
                If version <span className="font-mono font-semibold">{modelOutput.model_release.version_tag}</span> is producing systematic discrepancies, propose a rollback. Higher authorities can approve the rollback, notify all affected customers, and re-assess them under the target version.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-amber-900 mb-1">
                    Suggested Rollback Target Version
                  </label>
                  <select
                    value={targetReleaseId}
                    onChange={(e) => setTargetReleaseId(e.target.value)}
                    className="w-full border border-amber-300 bg-white rounded px-3 py-1.5 text-sm"
                  >
                    {releases
                      .filter((rel) => rel.id !== modelOutput.model_release?.id)
                      .map((rel) => (
                        <option key={rel.id} value={rel.id}>
                          {rel.version_tag} ({rel.approval_status})
                        </option>
                      ))}
                  </select>
                </div>
              </div>
              <textarea
                rows={2}
                value={discrepancySummary}
                onChange={(e) => setDiscrepancySummary(e.target.value)}
                placeholder="Describe the discrepancy observed in this code/banking-rule version (min 10 chars)…"
                className="w-full border border-amber-300 bg-white rounded px-3 py-2 text-sm"
              />
              {rollbackMsg && <p className="text-xs font-semibold text-emerald-800">{rollbackMsg}</p>}
              <button
                type="button"
                disabled={submitting || !targetReleaseId || discrepancySummary.trim().length < 10}
                onClick={escalateRollback}
                className="bg-[#ED1C24] text-white px-4 py-2 rounded-md text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                Escalate Discrepancy &amp; Suggest Rollback
              </button>
            </div>
          )}

          {/* Outcome form */}
          <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <span className="bg-indigo-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">3</span>
              <h2 className="text-base font-semibold text-gray-800">Record Final Outcome</h2>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Decision</label>
              <select
                value={decision}
                onChange={(e) => setDecision(e.target.value as typeof decision)}
                className="border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
              >
                <option value="APPROVED">Approved</option>
                <option value="DECLINED">Declined</option>
                <option value="REFERRED">Referred</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Rationale</label>
              <textarea
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                rows={4}
                minLength={10}
                placeholder="Explain your decision (minimum 10 characters)…"
                className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
              />
            </div>
            {error && <p className="text-sm text-red-600">{error}</p>}
            <button
              onClick={recordOutcome}
              disabled={submitting || rationale.trim().length < 10}
              className="bg-green-600 text-white px-5 py-2 rounded text-sm font-medium hover:bg-green-700 disabled:opacity-50"
            >
              {submitting ? 'Recording…' : 'Record Outcome'}
            </button>
          </div>
        </div>
      )}

      {/* Done */}
      {step === 'done' && (
        <div className="space-y-4">
          {modelOutput && modelOutput.model_output_available && modelOutput.prediction && (
            <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
              <h2 className="text-base font-semibold text-gray-800">Model Output, SHAP &amp; Provenance</h2>
              <OfficerShapChart modelOutput={modelOutput} applicantData={app?.data} />
            </div>
          )}
          <div className="bg-green-50 border border-green-300 rounded-lg p-6 text-center space-y-2">
            <p className="text-green-800 font-semibold text-lg">
              ✓ Outcome Recorded{app?.review_progress?.outcome ? `: ${app.review_progress.outcome.decision}` : ''}
            </p>
            {app?.review_progress?.outcome?.rationale && (
              <p className="text-sm text-green-900">{app.review_progress.outcome.rationale}</p>
            )}
            <p className="text-sm text-green-700">
              The applicant has been notified. The record is now immutable.
            </p>
            <Link to="/officer" className="mt-2 inline-block text-[#004C8F] font-semibold hover:underline text-sm">
              ← Return to Queue
            </Link>
          </div>
        </div>
      )}
      </main>
    </div>
  )
}
