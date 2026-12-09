/**
 * Explanation page — renders hc-explain-v1 text and lets unsatisfied applicants
 * challenge the AI assessment to request human review.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import { ExplanationCard } from '../../components/ExplanationCard'
import { PolicyEvaluationCard } from '../../components/PolicyEvaluationCard'
import type { CounterfactualResponse, DecisionChallenge, Explanation } from '../../types'

export default function ExplanationPage() {
  const { id } = useParams<{ id: string }>()
  const [exp, setExp] = useState<Explanation | null>(null)
  const [cf, setCf] = useState<CounterfactualResponse | null>(null)
  const [challenges, setChallenges] = useState<DecisionChallenge[]>([])
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [challengeMsg, setChallengeMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    applicantApi.getExplanation(id)
      .then((r) => setExp(r.data))
      .catch((err) => {
        const msg = err?.response?.data?.detail ?? 'Explanation not available yet.'
        setError(typeof msg === 'string' ? msg : 'Explanation not available yet.')
      })
    applicantApi.listChallenges(id)
      .then((r) => setChallenges(r.data))
      .catch(() => {})
    applicantApi.getCounterfactuals(id)
      .then((r) => setCf(r.data))
      .catch(() => {})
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

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-3xl mx-auto p-6 space-y-6">
        <Link to={`/applications/${id}`} className="text-sm font-medium text-[#004C8F] hover:underline">
          ← Back to Application
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Application Assessment Explanation</h1>
        {error && (
          <div className="rounded-lg bg-orange-50 border border-orange-200 p-4 text-sm text-orange-800">
            {error}
          </div>
        )}
        {!error && !exp && <p className="text-slate-500 text-sm">Loading explanation…</p>}
        {exp && <ExplanationCard explanation={exp} />}
        {exp?.policy_evaluation && <PolicyEvaluationCard evaluation={exp.policy_evaluation} />}

        {cf?.available && cf.suggestions.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  What-If / Counterfactual Guidance
                </h2>
                <p className="text-xs text-slate-500">
                  Examples of actionable changes evaluated directly against the risk model (baseline risk{' '}
                  {((cf.baseline_probability ?? 0) * 100).toFixed(1)}%, threshold{' '}
                  {((cf.threshold ?? 0.12) * 100).toFixed(1)}%).
                </p>
              </div>
            </div>
            <div className="space-y-2">
              {cf.suggestions.map((s) => (
                <div
                  key={s.scenario}
                  className="flex flex-wrap justify-between items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-medium text-slate-800">{s.scenario}</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-emerald-700 font-semibold">
                      → {(s.new_probability * 100).toFixed(1)}% ({(s.probability_delta * 100).toFixed(1)} pp)
                    </span>
                    {s.crosses_below_threshold && (
                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold text-[11px]">
                        Below Flag Threshold
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {cf.note && <p className="text-[11px] text-slate-400">{cf.note}</p>}
          </div>
        )}

        {/* Challenge AI Decision Panel */}
        {exp && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Not satisfied with this explanation?
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Challenge the AI risk estimate to request a dedicated human reviewer and banking-rule audit.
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
                className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#004C8F]"
              />
              {challengeMsg && (
                <p className="text-xs font-medium text-[#004C8F]">{challengeMsg}</p>
              )}
              <button
                type="submit"
                disabled={submitting || reason.trim().length < 10}
                className="bg-[#ED1C24] text-white px-4 py-2 rounded-md text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {submitting ? 'Submitting Challenge…' : 'Challenge for Human Reviewer'}
              </button>
            </form>

            {challenges.length > 0 && (
              <div className="pt-3 border-t border-slate-100 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Submitted Challenges ({challenges.length})
                </h3>
                {challenges.map((c) => (
                  <div key={c.id} className="rounded border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-[#004C8F] font-semibold">
                        {c.status}
                      </span>
                      <span className="text-slate-400">
                        {new Date(c.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-800">{c.challenge_reason}</p>
                    {c.reviewer_notes && (
                      <p className="text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1 mt-1">
                        <strong>Reviewer response:</strong> {c.reviewer_notes}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
