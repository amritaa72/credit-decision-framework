/**
 * Explanation page — renders hc-explain-v1 narrative, policy checks, What-If counterfactuals,
 * officer-approved Correction Requests, and Decision Challenges.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
import { ExplanationCard } from '../../components/ExplanationCard'
import { PolicyEvaluationCard } from '../../components/PolicyEvaluationCard'
import { formatFieldLabel } from '../../utils/fieldLabels'
import type {
  Application,
  CorrectionRequestItem,
  CounterfactualResponse,
  DecisionChallenge,
  Explanation,
} from '../../types'

const CORRECTABLE_NUMERIC_FIELDS = new Set([
  'AMT_CREDIT', 'AMT_INCOME_TOTAL', 'AMT_ANNUITY', 'AMT_GOODS_PRICE',
  'CNT_CHILDREN', 'CNT_FAM_MEMBERS', 'OWN_CAR_AGE', 'DAYS_EMPLOYED', 'DAYS_ID_PUBLISH',
  'FLAG_WORK_PHONE', 'FLAG_PHONE', 'FLAG_EMAIL', 'REGION_RATING_CLIENT',
  'REG_CITY_NOT_WORK_CITY', 'LIVE_CITY_NOT_WORK_CITY',
])

export default function ExplanationPage() {
  const { id } = useParams<{ id: string }>()
  const [app, setApp] = useState<Application | null>(null)
  const [exp, setExp] = useState<Explanation | null>(null)
  const [cf, setCf] = useState<CounterfactualResponse | null>(null)
  const [challenges, setChallenges] = useState<DecisionChallenge[]>([])
  const [corrections, setCorrections] = useState<CorrectionRequestItem[]>([])
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [challengeMsg, setChallengeMsg] = useState<string | null>(null)

  // Correction request form state
  const [corrField, setCorrField] = useState('AMT_INCOME_TOTAL')
  const [corrValue, setCorrValue] = useState('')
  const [corrReason, setCorrReason] = useState('')
  const [corrEvidence, setCorrEvidence] = useState('')
  const [corrSaving, setCorrSaving] = useState(false)
  const [corrMsg, setCorrMsg] = useState<string | null>(null)

  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    applicantApi.getApplication(id).then((r) => setApp(r.data)).catch(() => {})
    applicantApi.getExplanation(id)
      .then((r) => setExp(r.data))
      .catch((err) => {
        const msg = err?.response?.data?.detail ?? 'Explanation not available yet.'
        setError(typeof msg === 'string' ? msg : 'Explanation not available yet.')
      })
    applicantApi.listChallenges(id).then((r) => setChallenges(r.data)).catch(() => {})
    applicantApi.listCorrectionRequests(id).then((r) => setCorrections(r.data)).catch(() => {})
    applicantApi.getCounterfactuals(id).then((r) => setCf(r.data)).catch(() => {})
  }, [id])

  async function handleChallenge(e: FormEvent) {
    e.preventDefault()
    if (!id) return
    setSubmitting(true)
    setChallengeMsg(null)
    try {
      await applicantApi.submitChallenge(id, reason)
      const list = await applicantApi.listChallenges(id)
      setChallenges(list.data)
      setReason('')
      setChallengeMsg('Challenge submitted. A human reviewer has been notified.')
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setChallengeMsg(typeof raw === 'string' ? raw : 'Could not submit challenge.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCorrectionRequest(e: FormEvent) {
    e.preventDefault()
    if (!id) return
    setCorrSaving(true)
    setCorrMsg(null)
    try {
      const parsed: unknown = CORRECTABLE_NUMERIC_FIELDS.has(corrField)
        ? Number(corrValue)
        : corrValue
      await applicantApi.submitCorrectionRequest(id, {
        field_name: corrField,
        proposed_value: parsed,
        reason: corrReason,
        evidence_ref: corrEvidence || undefined,
        challenge_id: challenges[0]?.id,
      })
      const list = await applicantApi.listCorrectionRequests(id)
      setCorrections(list.data)
      setCorrValue('')
      setCorrReason('')
      setCorrEvidence('')
      setCorrMsg('Correction request submitted for officer approval (original submission preserved).')
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setCorrMsg(typeof raw === 'string' ? raw : 'Proposed value rejected by validation rules.')
    } finally {
      setCorrSaving(false)
    }
  }

  const fieldKeys = app?.data ? Object.keys(app.data) : ['AMT_INCOME_TOTAL', 'AMT_CREDIT', 'AMT_ANNUITY']

  return (
    <AppShell
      title="Explanation, Counterfactuals & Contestability"
      subtitle="Understand risk drivers, test What-If guidance, challenge outcomes, or request officer-approved data corrections"
    >
      <div className="max-w-4xl space-y-6">
        <Link to={`/applications/${id}`} className="text-xs font-semibold text-[#3B5BFD] hover:underline">
          ← Back to Application Detail
        </Link>

        {error && (
          <div className="rounded-xl bg-amber-950/40 border border-amber-700/50 p-4 text-sm text-amber-200">
            {error}
          </div>
        )}
        {!error && !exp && <p className="text-[#B2B5CA] text-sm">Loading explanation…</p>}
        {exp && <ExplanationCard explanation={exp} />}
        {exp?.policy_evaluation && <PolicyEvaluationCard evaluation={exp.policy_evaluation} />}

        {cf?.available && cf.suggestions.length > 0 && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <div>
              <h2 className="text-base font-bold text-[#F5F6FC]">What-If / Counterfactual Guidance</h2>
              <p className="text-xs text-[#B2B5CA]">
                Actionable alternatives evaluated against the calibrated model (baseline risk{' '}
                {((cf.baseline_probability ?? 0) * 100).toFixed(1)}%, threshold{' '}
                {((cf.threshold ?? 0.12) * 100).toFixed(1)}%).
              </p>
            </div>
            <div className="space-y-2">
              {cf.suggestions.map((s) => (
                <div
                  key={s.scenario}
                  className="flex flex-wrap justify-between items-center gap-2 rounded-xl border border-[#1B268E]/40 bg-[#050610]/70 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-medium text-[#F5F6FC]">{s.scenario}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-emerald-300 font-semibold">
                      → {(s.new_probability * 100).toFixed(1)}% ({(s.probability_delta * 100).toFixed(1)} pp)
                    </span>
                    {s.crosses_below_threshold && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-700/50 font-semibold text-[11px]">
                        Below Flag Threshold
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {cf.note && <p className="text-[11px] text-[#646BA2]">{cf.note}</p>}
          </div>
        )}

        {/* Structured Officer-Approved Correction Request */}
        {exp && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#F5F6FC]">Request Data Correction (Officer-Approved)</h2>
              <p className="text-xs text-[#B2B5CA] mt-0.5">
                Original submissions are immutable. Submit a structured correction request for an officer to verify; upon approval, version v{(app?.data_version ?? 1) + 1} is created and re-evaluated without overwriting history.
              </p>
            </div>

            <form onSubmit={handleCorrectionRequest} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] uppercase text-[#646BA2] font-semibold mb-1">Disputed Field</label>
                  <select
                    value={corrField}
                    onChange={(e) => setCorrField(e.target.value)}
                    className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2"
                  >
                    {fieldKeys.map((k) => (
                      <option key={k} value={k}>
                        {formatFieldLabel(k)} (orig: {String(app?.data?.[k] ?? '—')})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] uppercase text-[#646BA2] font-semibold mb-1">Proposed Value</label>
                  <input
                    type="text"
                    required
                    value={corrValue}
                    onChange={(e) => setCorrValue(e.target.value)}
                    placeholder="New accurate value"
                    className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase text-[#646BA2] font-semibold mb-1">Supporting Ref (optional)</label>
                  <input
                    type="text"
                    value={corrEvidence}
                    onChange={(e) => setCorrEvidence(e.target.value)}
                    placeholder="e.g. Payslip #2026-11"
                    className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2"
                  />
                </div>
              </div>
              <textarea
                required
                minLength={10}
                rows={2}
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
                placeholder="Reason for correction (min 10 chars)…"
                className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2"
              />
              {corrMsg && <p className="text-xs font-medium text-[#3B5BFD]">{corrMsg}</p>}
              <button
                type="submit"
                disabled={corrSaving || corrReason.trim().length < 10}
                className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {corrSaving ? 'Submitting…' : 'Submit Correction Request'}
              </button>
            </form>

            {corrections.length > 0 && (
              <div className="pt-3 border-t border-[#1B268E]/35 space-y-2">
                <h3 className="text-[11px] font-bold uppercase text-[#646BA2]">
                  Correction Request Status ({corrections.length})
                </h3>
                {corrections.map((cr) => (
                  <div key={cr.id} className="rounded-xl border border-[#1B268E]/40 bg-[#050610]/70 p-3 text-xs space-y-1">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <span className="font-semibold text-[#F5F6FC]">
                        {formatFieldLabel(cr.field_name)}: {String(cr.original_value)} → {String(cr.proposed_value)}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] font-mono text-[10px]">
                        {cr.status}{cr.new_version_no ? ` (v${cr.new_version_no})` : ''}
                      </span>
                    </div>
                    <p className="text-[#B2B5CA]">{cr.reason}</p>
                    {cr.officer_notes && (
                      <p className="text-emerald-300">Officer notes: {cr.officer_notes}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Challenge AI Decision Panel */}
        {exp && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#F5F6FC]">Challenge Decision for Human Review</h2>
              <p className="text-xs text-[#B2B5CA] mt-0.5">
                Appeal the automated assessment to request human review and banking-rule audit.
              </p>
            </div>

            <form onSubmit={handleChallenge} className="space-y-3">
              <textarea
                required
                minLength={10}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain why you disagree with the AI explanation or request human review (min 10 chars)…"
                className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D17E7]"
              />
              {challengeMsg && <p className="text-xs font-medium text-[#3B5BFD]">{challengeMsg}</p>}
              <button
                type="submit"
                disabled={submitting || reason.trim().length < 10}
                className="bg-rose-700 hover:bg-rose-600 text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {submitting ? 'Submitting Challenge…' : 'Challenge for Human Reviewer'}
              </button>
            </form>

            {challenges.length > 0 && (
              <div className="pt-3 border-t border-[#1B268E]/35 space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wide text-[#646BA2]">
                  Submitted Challenges ({challenges.length})
                </h3>
                {challenges.map((c) => (
                  <div key={c.id} className="rounded-xl border border-[#1B268E]/40 bg-[#050610]/70 p-3 text-xs space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] font-semibold">
                        {c.status}
                      </span>
                      <span className="text-[#646BA2]">
                        {new Date(c.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[#F5F6FC]">{c.challenge_reason}</p>
                    {c.reviewer_notes && (
                      <p className="text-emerald-300 bg-emerald-950/40 border border-emerald-700/40 rounded px-2.5 py-1.5 mt-1">
                        <strong>Reviewer response:</strong> {c.reviewer_notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  )
}
