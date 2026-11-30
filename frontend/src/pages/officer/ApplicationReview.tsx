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
import type { ApplicationStatus, ApplicationVersion, ModelOutput } from '../../types'

type Step = 'A' | 'B' | 'C' | 'D' | 'done'

interface AppDetail {
  id: string
  status: ApplicationStatus
  data_version: number
  data: Record<string, unknown>
  feature_schema_version: string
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
  const [step, setStep] = useState<Step>('A')
  const [assessmentText, setAssessmentText] = useState('')
  const [modelOutput, setModelOutput] = useState<ModelOutput | null>(null)
  const [decision, setDecision] = useState<'APPROVED' | 'DECLINED' | 'REFERRED'>('REFERRED')
  const [rationale, setRationale] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  // Step A: load application (triggers HUMAN_REVIEW_IN_PROGRESS transition) + version history
  useEffect(() => {
    if (!id) return
    Promise.all([officerApi.getApplication(id), officerApi.getVersions(id)])
      .then(([appRes, verRes]) => {
        setApp(appRes.data)
        setVersions(verRes.data)
        setStep('B')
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
      setStep('D')
    } catch (err: unknown) {
      setError(formatApiError(err, 'Failed to retrieve model output.'))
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

        {/* Two-step workflow stepper */}
        <div className="bg-white rounded-lg border border-slate-200 p-3 flex items-center justify-between text-xs font-semibold">
          <span className={step === 'B' ? 'text-[#004C8F]' : 'text-emerald-700'}>
            1. Independent Assessment {step !== 'B' && '✓'}
          </span>
          <span className="text-slate-300">→</span>
          <span className={step === 'C' ? 'text-[#004C8F]' : step === 'D' || step === 'done' ? 'text-emerald-700' : 'text-slate-400'}>
            2. Model &amp; SHAP Reveal {(step === 'D' || step === 'done') && '✓'}
          </span>
          <span className="text-slate-300">→</span>
          <span className={step === 'D' ? 'text-[#004C8F]' : step === 'done' ? 'text-emerald-700' : 'text-slate-400'}>
            3. Final Outcome {step === 'done' && '✓'}
          </span>
        </div>

      {/* Application data — always visible */}
      {app && (
        <div className="bg-white rounded-lg border p-5 shadow-sm">
          <div className="flex justify-between items-start mb-3">
            <div>
              <h1 className="text-lg font-bold text-gray-800">Application Review</h1>
              <p className="text-xs font-mono text-gray-400">{app.id}</p>
            </div>
            <StatusBadge status={app.status} />
          </div>

          <div className="mt-4 space-y-4">
            <ApplicantProfileCharts data={app.data} />
            <div>
              <h2 className="text-sm font-semibold text-gray-700 mb-2">
                Applicant Data (Current: v{app.data_version})
              </h2>
              <div className="rounded bg-gray-50 border p-4 text-xs font-mono overflow-auto max-h-60 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1">
                {Object.entries(app.data).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 border-b border-gray-100 py-0.5">
                    <span className="text-gray-500 truncate">{k}:</span>
                    <span className="text-gray-800 font-semibold">{String(v)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {versions.length > 0 && <VersionHistoryPanel versions={versions} />}

      {/* Step B: Assessment */}
      {step === 'B' && (
        <div className="bg-white rounded-lg border p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2">
            <span className="bg-indigo-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs font-bold">1</span>
            <h2 className="text-base font-semibold text-gray-800">Your Independent Assessment</h2>
          </div>
          <p className="text-sm text-gray-600">
            Review the applicant data above and record your independent assessment
            <strong> before</strong> viewing the model output. This record is immutable.
          </p>
          <textarea
            value={assessmentText}
            onChange={(e) => setAssessmentText(e.target.value)}
            rows={5}
            minLength={10}
            placeholder="Enter your assessment based on the applicant data only (minimum 10 characters)…"
            className="w-full border rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            onClick={submitAssessment}
            disabled={submitting || assessmentText.trim().length < 10}
            className="bg-indigo-600 text-white px-5 py-2 rounded text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
          >
            {submitting ? 'Submitting…' : 'Submit Assessment'}
          </button>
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
        <div className="bg-green-50 border border-green-300 rounded-lg p-6 text-center">
          <p className="text-green-800 font-semibold text-lg">✓ Outcome Recorded</p>
          <p className="text-sm text-green-700 mt-1">
            The applicant has been notified. The record is now immutable.
          </p>
        <Link to="/officer" className="mt-4 inline-block text-[#004C8F] font-semibold hover:underline text-sm">
            ← Return to Queue
          </Link>
        </div>
      )}
      </main>
    </div>
  )
}
