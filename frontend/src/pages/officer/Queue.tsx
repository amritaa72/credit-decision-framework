/**
 * Officer Queue — HDFC-inspired Credit Underwriting Workbench with analytics,
 * Customer Challenges, and Rollback Escalations.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { officerApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import { StatusBadge } from '../../components/StatusBadge'
import { PrototypeDisclaimer } from '../../components/PrototypeDisclaimer'
import { QueueCharts } from '../../components/QueueCharts'
import type { QueueAnalytics } from '../../components/QueueCharts'
import { PolicyEvaluationCard } from '../../components/PolicyEvaluationCard'
import type { ApplicationStatus, DecisionChallenge, ModelReleaseItem, RollbackProposal } from '../../types'

interface QueueItem {
  id: string
  status: ApplicationStatus
  created_at: string
  data_version?: number
  updated_at?: string
  applicant_ref?: string
}

export default function OfficerQueue() {
  const [tab, setTab] = useState<'queue' | 'challenges' | 'rollbacks'>('queue')
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [analytics, setAnalytics] = useState<QueueAnalytics | null>(null)
  const [challenges, setChallenges] = useState<DecisionChallenge[]>([])
  const [rollbacks, setRollbacks] = useState<RollbackProposal[]>([])
  const [releases, setReleases] = useState<ModelReleaseItem[]>([])
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [expandedChallenge, setExpandedChallenge] = useState<Record<string, boolean>>({})
  const [escalatingId, setEscalatingId] = useState<string | null>(null)
  const [rollbackTarget, setRollbackTarget] = useState<Record<string, string>>({})
  const [rollbackReason, setRollbackReason] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [verFilter, setVerFilter] = useState<'all' | 1 | 2 | 3>('all')
  const [search, setSearch] = useState('')

  async function loadAll() {
    setLoading(true)
    try {
      const [qRes, aRes, cRes, rRes, relRes] = await Promise.all([
        officerApi.getQueue(),
        officerApi.getAnalytics(),
        officerApi.listChallenges(),
        officerApi.listRollbacks(),
        officerApi.listReleases(),
      ])
      setQueue(qRes.data)
      setAnalytics(aRes.data)
      setChallenges(cRes.data)
      setRollbacks(rRes.data)
      setReleases(relRes.data)
    } catch {
      setError('Failed to load officer workbench.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  async function handleResolveChallenge(cid: string, status: string) {
    const notes = (reviewNotes[cid] ?? '').trim()
    if (notes.length < 10) {
      setError('Reviewer notes must be at least 10 characters.')
      return
    }
    setError(null)
    try {
      await officerApi.reviewChallenge(cid, status, notes)
      await loadAll()
    } catch {
      setError('Could not update challenge.')
    }
  }

  async function handleEscalateFromChallenge(c: DecisionChallenge) {
    const flaggedId = c.model_release_id
    const targetId =
      rollbackTarget[c.id] ||
      releases.find((rel) => rel.id !== flaggedId)?.id ||
      ''
    const summary = (rollbackReason[c.id] ?? '').trim()
    if (!flaggedId || !targetId) {
      setError('No alternative model release available for rollback.')
      return
    }
    if (summary.length < 10) {
      setError('Discrepancy summary must be at least 10 characters.')
      return
    }
    setError(null)
    try {
      await officerApi.proposeRollback(flaggedId, targetId, summary, c.id)
      setEscalatingId(null)
      setTab('rollbacks')
      await loadAll()
    } catch {
      setError('Could not submit rollback escalation.')
    }
  }

  const v1Count = queue.filter((q) => q.data_version === 1).length
  const v2Count = queue.filter((q) => q.data_version === 2).length
  const v3Count = queue.filter((q) => q.data_version === 3).length
  const openChallengesCount = challenges.filter((c) => c.status === 'OPEN').length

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
            <h1 className="text-2xl font-bold text-slate-900">Underwriting Review Workbench</h1>
            <p className="text-sm text-slate-500">
              Review pending applications, handle customer challenges, and escalate version discrepancies.
            </p>
          </div>
          {tab === 'queue' && (
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID or Applicant #…"
              className="border border-slate-300 bg-white rounded-md px-3 py-1.5 text-sm w-60 focus:outline-none focus:ring-2 focus:ring-[#004C8F]"
            />
          )}
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 gap-6 text-sm font-semibold">
          <button
            type="button"
            onClick={() => setTab('queue')}
            className={`pb-2.5 border-b-2 transition-colors ${
              tab === 'queue' ? 'border-[#004C8F] text-[#004C8F]' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Review Queue ({queue.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('challenges')}
            className={`pb-2.5 border-b-2 transition-colors flex items-center gap-2 ${
              tab === 'challenges' ? 'border-[#004C8F] text-[#004C8F]' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Customer Challenges ({challenges.length})
            {openChallengesCount > 0 && (
              <span className="px-1.5 py-0.5 text-[11px] rounded-full bg-[#ED1C24] text-white">
                {openChallengesCount} open
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('rollbacks')}
            className={`pb-2.5 border-b-2 transition-colors ${
              tab === 'rollbacks' ? 'border-[#004C8F] text-[#004C8F]' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Rollback Escalations ({rollbacks.length})
          </button>
        </div>

        {analytics && <QueueCharts data={analytics} />}
        {loading && <p className="text-slate-500 text-sm">Loading workbench…</p>}
        {error && <p className="text-red-600 text-sm">{error}</p>}

        {/* Tab 1: Review Queue */}
        {tab === 'queue' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => setVerFilter('all')}
                className={`text-left rounded-lg border p-4 shadow-sm transition-colors ${
                  verFilter === 'all' ? 'bg-[#004C8F] text-white border-[#004C8F]' : 'bg-white border-slate-200 hover:border-[#004C8F]'
                }`}
              >
                <p className={`text-xs font-medium uppercase ${verFilter === 'all' ? 'text-blue-100' : 'text-slate-500'}`}>
                  All Policy Eras
                </p>
                <p className="text-2xl font-bold mt-1">{queue.length}</p>
              </button>
              {([
                { ver: 1 as const, label: 'Policy v1', count: v1Count },
                { ver: 2 as const, label: 'Policy v2', count: v2Count },
                { ver: 3 as const, label: 'Policy v3', count: v3Count },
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
          </div>
        )}

        {/* Tab 2: Customer Challenges */}
        {tab === 'challenges' && (
          <div className="space-y-3">
            {challenges.length === 0 ? (
              <div className="bg-white rounded-lg border border-slate-200 p-10 text-center text-sm text-slate-500">
                No customer challenges submitted yet.
              </div>
            ) : (
              challenges.map((c) => (
                <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="px-2 py-0.5 rounded bg-red-50 text-[#ED1C24] font-bold">
                        {c.status}
                      </span>
                      {c.applicant_ref && (
                        <span className="font-mono bg-slate-100 px-2 py-0.5 rounded">
                          Applicant #{c.applicant_ref}
                        </span>
                      )}
                      {c.model_version && (
                        <span className="font-mono bg-blue-50 text-[#004C8F] px-2 py-0.5 rounded">
                          Model: {c.model_version}
                        </span>
                      )}
                      {c.probability !== null && c.probability !== undefined && (
                        <span className="font-mono text-slate-600">
                          Risk: {(c.probability * 100).toFixed(1)}%
                        </span>
                      )}
                    </div>
                    {c.application_id && (
                      <Link
                        to={`/officer/applications/${c.application_id}`}
                        className="text-xs font-semibold text-[#004C8F] hover:underline"
                      >
                        Inspect Application, Code &amp; Banking Rules →
                      </Link>
                    )}
                  </div>

                  <div className="bg-rose-50/60 border border-rose-200 rounded-lg p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-rose-800 mb-1">
                      Customer Challenge
                    </p>
                    <p className="text-sm text-slate-900">{c.challenge_reason}</p>
                  </div>

                  {/* Model Conclusion + Applicant Application Details side-by-side */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex justify-between items-center">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-[#004C8F]">
                          Model Conclusion &amp; Explanation
                        </p>
                        {c.predicted_class !== null && c.predicted_class !== undefined && (
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            c.predicted_class === 1 ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'
                          }`}>
                            {c.predicted_class === 1 ? 'High Risk' : 'Lower Risk'}
                            {c.probability !== null && c.probability !== undefined
                              ? ` (${(c.probability * 100).toFixed(1)}% vs thr ${((c.threshold_used ?? 0.5) * 100).toFixed(1)}%)`
                              : ''}
                          </span>
                        )}
                      </div>
                      {c.existing_outcome && (
                        <p className="text-xs text-slate-700 bg-white border border-slate-200 rounded px-2 py-1">
                          <strong>Recorded Outcome:</strong> {c.existing_outcome.decision} — {c.existing_outcome.rationale}
                        </p>
                      )}
                      {c.explanation_text ? (
                        <pre className="whitespace-pre-wrap text-[11px] text-slate-700 bg-white border border-slate-200 rounded p-2 max-h-40 overflow-auto">
                          {c.explanation_text}
                        </pre>
                      ) : (
                        <p className="text-xs text-slate-500">No explanation text recorded.</p>
                      )}
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                      <div className="flex justify-between items-center">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-[#004C8F]">
                          Applicant Details (v{c.data_version ?? 1} · {c.app_status})
                        </p>
                        <button
                          type="button"
                          onClick={() => setExpandedChallenge((p) => ({ ...p, [c.id]: !p[c.id] }))}
                          className="text-[11px] font-semibold text-[#004C8F] hover:underline"
                        >
                          {expandedChallenge[c.id] ? 'Hide full profile & rules' : 'View all fields, SHAP & rules'}
                        </button>
                      </div>
                      {c.applicant_data ? (
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs bg-white border border-slate-200 rounded p-2.5">
                          <span><strong className="text-slate-500">Loan Type:</strong> {String(c.applicant_data.NAME_CONTRACT_TYPE ?? '—')}</span>
                          <span><strong className="text-slate-500">Loan Amt:</strong> ₹{Number(c.applicant_data.AMT_CREDIT ?? 0).toLocaleString()}</span>
                          <span><strong className="text-slate-500">Income:</strong> ₹{Number(c.applicant_data.AMT_INCOME_TOTAL ?? 0).toLocaleString()}</span>
                          <span><strong className="text-slate-500">Annuity:</strong> ₹{Number(c.applicant_data.AMT_ANNUITY ?? 0).toLocaleString()}</span>
                          <span><strong className="text-slate-500">Occupation:</strong> {String(c.applicant_data.OCCUPATION_TYPE ?? '—')}</span>
                          <span><strong className="text-slate-500">Work Phone:</strong> {String(c.applicant_data.FLAG_WORK_PHONE ?? '—')}</span>
                          <span><strong className="text-slate-500">Days Employed:</strong> {String(c.applicant_data.DAYS_EMPLOYED ?? '—')}</span>
                          <span><strong className="text-slate-500">Owns Realty:</strong> {String(c.applicant_data.FLAG_OWN_REALTY ?? '—')}</span>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">Applicant snapshot unavailable.</p>
                      )}
                      {c.shap_values && (
                        <div className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded p-2">
                          <strong>Top SHAP drivers:</strong>{' '}
                          {Object.entries(c.shap_values)
                            .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
                            .slice(0, 4)
                            .map(([k, v]) => `${k} (${v >= 0 ? '+' : ''}${v.toFixed(3)})`)
                            .join(' · ')}
                        </div>
                      )}
                    </div>
                  </div>

                  {c.policy_evaluation && (
                    <PolicyEvaluationCard evaluation={c.policy_evaluation} />
                  )}

                  {expandedChallenge[c.id] && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3 text-[11px]">
                      <div className="bg-white border border-slate-200 rounded p-2 max-h-44 overflow-auto font-mono">
                        <p className="font-sans font-bold text-slate-700 mb-1">All Applicant Fields</p>
                        {c.applicant_data && Object.entries(c.applicant_data).map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span className="text-slate-500">{k}:</span>
                            <span className="text-slate-900">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="bg-white border border-slate-200 rounded p-2 max-h-44 overflow-auto font-mono">
                        <p className="font-sans font-bold text-[#004C8F] mb-1">Code Provenance</p>
                        {c.code_commit && <p className="mb-1">commit: {c.code_commit.slice(0, 10)}</p>}
                        {c.code_provenance && Object.entries(c.code_provenance).map(([k, v]) => (
                          <div key={k} className="mb-1">
                            <span className="text-slate-500">{k}: </span>
                            <span className="text-slate-900 break-all">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="bg-white border border-slate-200 rounded p-2 max-h-44 overflow-auto font-mono">
                        <p className="font-sans font-bold text-[#004C8F] mb-1">Banking Rules at Version</p>
                        {c.banking_rules && Object.entries(c.banking_rules).map(([k, v]) => (
                          <div key={k} className="mb-1">
                            <span className="text-slate-500">{k}: </span>
                            <span className="text-slate-900 break-all">{Array.isArray(v) ? v.join(', ') : String(v)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {c.status === 'OPEN' || c.status === 'UNDER_HUMAN_REVIEW' ? (
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <input
                        type="text"
                        placeholder="Enter human reviewer findings (min 10 chars)…"
                        value={reviewNotes[c.id] ?? ''}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                        className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleResolveChallenge(c.id, 'RESOLVED_UPHELD')}
                          className="bg-[#004C8F] text-white px-3 py-1.5 rounded text-xs font-semibold hover:bg-[#00386B]"
                        >
                          Uphold AI Assessment
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveChallenge(c.id, 'RESOLVED_OVERTURNED')}
                          className="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-semibold hover:bg-emerald-700"
                        >
                          Overturn AI Assessment
                        </button>
                        {c.model_release_id && releases.some((r) => r.id !== c.model_release_id) && (
                          <button
                            type="button"
                            onClick={() => setEscalatingId(escalatingId === c.id ? null : c.id)}
                            className="bg-[#ED1C24] text-white px-3 py-1.5 rounded text-xs font-semibold hover:bg-red-700"
                          >
                            {escalatingId === c.id ? 'Cancel Rollback Escalation' : 'Escalate Discrepancy & Suggest Rollback'}
                          </button>
                        )}
                      </div>

                      {escalatingId === c.id && (
                        <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 space-y-2 mt-2">
                          <label className="block text-xs font-semibold text-amber-950">
                            Target Safe Version for Rollback
                          </label>
                          <select
                            value={
                              rollbackTarget[c.id] ??
                              releases.find((rel) => rel.id !== c.model_release_id)?.id ??
                              ''
                            }
                            onChange={(e) => setRollbackTarget((p) => ({ ...p, [c.id]: e.target.value }))}
                            className="w-full sm:w-80 border border-amber-300 bg-white rounded px-2.5 py-1 text-xs"
                          >
                            {releases
                              .filter((rel) => rel.id !== c.model_release_id)
                              .map((rel) => (
                                <option key={rel.id} value={rel.id}>
                                  {rel.version_tag} ({rel.approval_status})
                                </option>
                              ))}
                          </select>
                          <textarea
                            rows={2}
                            placeholder="Explain why this version is causing discrepancies for higher authority review…"
                            value={rollbackReason[c.id] ?? ''}
                            onChange={(e) => setRollbackReason((p) => ({ ...p, [c.id]: e.target.value }))}
                            className="w-full border border-amber-300 bg-white rounded px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleEscalateFromChallenge(c)}
                            className="bg-[#ED1C24] text-white px-3 py-1.5 rounded text-xs font-semibold hover:bg-red-700"
                          >
                            Submit Rollback Proposal to Higher Authority
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    c.reviewer_notes && (
                      <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
                        <strong>Reviewer Notes:</strong> {c.reviewer_notes}
                      </p>
                    )
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Rollback Escalations */}
        {tab === 'rollbacks' && (
          <div className="space-y-3">
            {rollbacks.length === 0 ? (
              <div className="bg-white rounded-lg border border-slate-200 p-10 text-center text-sm text-slate-500">
                No rollback proposals escalated yet.
              </div>
            ) : (
              rollbacks.map((r) => (
                <div key={r.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="text-xs font-bold flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-red-50 text-[#ED1C24] font-mono">
                        Flagged: {r.flagged_version}
                      </span>
                      <span>→</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-mono">
                        Target: {r.target_version}
                      </span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">
                      {r.status}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700">{r.discrepancy_summary}</p>
                  <p className="text-xs text-slate-400">
                    Proposed: {new Date(r.created_at).toLocaleString()}
                    {r.status === 'APPROVED_EXECUTED' &&
                      ` · Customers notified: ${r.affected_customers_count} · Re-assessed: ${r.reassessed_count}`}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </main>
    </div>
  )
}
