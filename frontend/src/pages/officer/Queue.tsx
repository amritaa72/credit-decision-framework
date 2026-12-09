/**
 * Officer Queue — NeuroBank dark-navy Underwriting Review Workbench with
 * Queue, Officer-Approved Correction Requests, Customer Challenges, and Rollback Escalations.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { officerApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
import { StatusBadge } from '../../components/StatusBadge'
import { PrototypeDisclaimer } from '../../components/PrototypeDisclaimer'
import { QueueCharts } from '../../components/QueueCharts'
import type { QueueAnalytics } from '../../components/QueueCharts'
import { PolicyEvaluationCard } from '../../components/PolicyEvaluationCard'
import { formatFieldLabel } from '../../utils/fieldLabels'
import type {
  ApplicationStatus,
  CorrectionRequestItem,
  DecisionChallenge,
  ModelReleaseItem,
  RollbackProposal,
} from '../../types'

interface QueueItem {
  id: string
  status: ApplicationStatus
  created_at: string
  data_version?: number
  updated_at?: string
  applicant_ref?: string
}

export default function OfficerQueue() {
  const [tab, setTab] = useState<'queue' | 'corrections' | 'challenges' | 'rollbacks'>('queue')
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [analytics, setAnalytics] = useState<QueueAnalytics | null>(null)
  const [challenges, setChallenges] = useState<DecisionChallenge[]>([])
  const [corrections, setCorrections] = useState<CorrectionRequestItem[]>([])
  const [rollbacks, setRollbacks] = useState<RollbackProposal[]>([])
  const [releases, setReleases] = useState<ModelReleaseItem[]>([])
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({})
  const [corrNotes, setCorrNotes] = useState<Record<string, string>>({})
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
      const [qRes, aRes, cRes, crRes, rRes, relRes] = await Promise.all([
        officerApi.getQueue(),
        officerApi.getAnalytics(),
        officerApi.listChallenges(),
        officerApi.listCorrectionRequests(),
        officerApi.listRollbacks(),
        officerApi.listReleases(),
      ])
      setQueue(qRes.data)
      setAnalytics(aRes.data)
      setChallenges(cRes.data)
      setCorrections(crRes.data)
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

  async function handleDecideCorrection(id: string, action: 'APPROVE' | 'REJECT' | 'REQUEST_INFO') {
    const notes = (corrNotes[id] ?? '').trim()
    if (notes.length < 10) {
      setError('Officer decision notes must be at least 10 characters.')
      return
    }
    setError(null)
    try {
      await officerApi.decideCorrectionRequest(id, action, notes)
      await loadAll()
    } catch {
      setError('Could not update correction request.')
    }
  }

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
  const pendingCorrCount = corrections.filter(
    (cr) => cr.status === 'PENDING_REVIEW' || cr.status === 'ADDITIONAL_INFO_REQUESTED',
  ).length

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
    <AppShell
      title="Underwriting Review Workbench"
      subtitle="Review pending cases, approve/reject customer corrections, inspect challenges & escalate discrepancies"
    >
      <div className="space-y-5">
        <PrototypeDisclaimer />

        <div className="flex flex-wrap justify-between items-center gap-4">
          <div className="flex flex-wrap border-b border-[#1B268E]/40 gap-5 text-xs sm:text-sm font-semibold">
            <button
              type="button"
              onClick={() => setTab('queue')}
              className={`pb-2.5 border-b-2 transition-colors ${
                tab === 'queue' ? 'border-[#0D17E7] text-[#F5F6FC]' : 'border-transparent text-[#646BA2] hover:text-[#B2B5CA]'
              }`}
            >
              Review Queue ({queue.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('corrections')}
              className={`pb-2.5 border-b-2 transition-colors flex items-center gap-2 ${
                tab === 'corrections' ? 'border-[#0D17E7] text-[#F5F6FC]' : 'border-transparent text-[#646BA2] hover:text-[#B2B5CA]'
              }`}
            >
              Correction Requests ({corrections.length})
              {pendingCorrCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-amber-600 text-white">
                  {pendingCorrCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('challenges')}
              className={`pb-2.5 border-b-2 transition-colors flex items-center gap-2 ${
                tab === 'challenges' ? 'border-[#0D17E7] text-[#F5F6FC]' : 'border-transparent text-[#646BA2] hover:text-[#B2B5CA]'
              }`}
            >
              Customer Challenges ({challenges.length})
              {openChallengesCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-rose-600 text-white">
                  {openChallengesCount} open
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('rollbacks')}
              className={`pb-2.5 border-b-2 transition-colors ${
                tab === 'rollbacks' ? 'border-[#0D17E7] text-[#F5F6FC]' : 'border-transparent text-[#646BA2] hover:text-[#B2B5CA]'
              }`}
            >
              Rollback Escalations ({rollbacks.length})
            </button>
          </div>

          {tab === 'queue' && (
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID or Applicant #…"
              className="border border-[#1B268E]/70 bg-[#0B102B] text-[#F5F6FC] rounded-xl px-3.5 py-2 text-xs w-60 focus:outline-none focus:ring-2 focus:ring-[#0D17E7]"
            />
          )}
        </div>

        {analytics && <QueueCharts data={analytics} />}
        {loading && <p className="text-[#B2B5CA] text-sm">Loading workbench…</p>}
        {error && <p className="text-rose-300 text-sm">{error}</p>}

        {/* Tab 1: Review Queue */}
        {tab === 'queue' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <button
                type="button"
                onClick={() => setVerFilter('all')}
                className={`text-left rounded-2xl border p-4 transition-colors ${
                  verFilter === 'all'
                    ? 'bg-gradient-to-br from-[#0D17E7] to-[#1B268E] text-white border-[#0D17E7]'
                    : 'bg-[#0B102B] border-[#1B268E]/50 hover:border-[#3B5BFD]'
                }`}
              >
                <p className={`text-[11px] font-medium uppercase ${verFilter === 'all' ? 'text-blue-100' : 'text-[#646BA2]'}`}>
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
                  className={`text-left rounded-2xl border p-4 transition-colors ${
                    verFilter === ver
                      ? 'bg-gradient-to-br from-[#0D17E7] to-[#1B268E] text-white border-[#0D17E7]'
                      : 'bg-[#0B102B] border-[#1B268E]/50 hover:border-[#3B5BFD]'
                  }`}
                >
                  <p className={`text-[11px] font-medium uppercase ${verFilter === ver ? 'text-blue-100' : 'text-[#646BA2]'}`}>
                    {label}
                  </p>
                  <p className="text-2xl font-bold mt-1">{count}</p>
                </button>
              ))}
            </div>

            {!loading && filtered.length === 0 && (
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 text-center py-12 text-[#646BA2]">
                No matching applications in queue.
              </div>
            )}

            <div className="space-y-2.5">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4 flex flex-wrap justify-between items-center gap-4 hover:border-[#3B5BFD] transition-colors"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-mono text-[#646BA2]">{item.id}</p>
                      {item.data_version !== undefined && (
                        <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] text-xs font-bold">
                          v{item.data_version}
                        </span>
                      )}
                      {item.applicant_ref && (
                        <span className="text-xs text-[#F5F6FC] font-mono bg-[#050610] border border-[#1B268E]/50 px-2 py-0.5 rounded">
                          Applicant #{item.applicant_ref}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#646BA2] mt-1">
                      Created: {new Date(item.created_at).toLocaleString()}
                      {item.updated_at && item.updated_at !== item.created_at && (
                        <span className="ml-2">· Updated: {new Date(item.updated_at).toLocaleString()}</span>
                      )}
                    </p>
                    <div className="mt-2">
                      <StatusBadge status={item.status} />
                    </div>
                  </div>
                  <Link
                    to={`/officer/applications/${item.id}`}
                    className="bg-[#0D17E7] text-white px-4 py-2 rounded-xl text-xs font-semibold hover:opacity-90"
                  >
                    Review Case →
                  </Link>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 2: Officer-Approved Correction Requests */}
        {tab === 'corrections' && (
          <div className="space-y-3">
            {corrections.length === 0 ? (
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-10 text-center text-sm text-[#646BA2]">
                No correction requests submitted yet.
              </div>
            ) : (
              corrections.map((cr) => (
                <div key={cr.id} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#131C58] text-[#F5F6FC] font-bold">
                        {cr.status}
                      </span>
                      <span className="font-mono text-[#B2B5CA]">
                        App {cr.application_id.slice(0, 8)} · Applicant #{cr.applicant_ref} · Orig v{cr.original_version_no}
                        {cr.new_version_no ? ` → v${cr.new_version_no}` : ''}
                      </span>
                    </div>
                    <Link to={`/officer/applications/${cr.application_id}`} className="text-[#3B5BFD] font-semibold hover:underline">
                      Inspect Case →
                    </Link>
                  </div>

                  <div className="rounded-xl bg-[#050610]/70 border border-[#1B268E]/40 p-3 space-y-1">
                    <p className="font-semibold text-[#F5F6FC]">
                      {formatFieldLabel(cr.field_name)}: <span className="text-rose-300 font-mono">{String(cr.original_value)}</span> →{' '}
                      <span className="text-emerald-300 font-mono">{String(cr.proposed_value)}</span>
                    </p>
                    <p className="text-[#B2B5CA]">{cr.reason}</p>
                    {cr.evidence_ref && <p className="text-[#646BA2]">Evidence: {cr.evidence_ref}</p>}
                  </div>

                  {(cr.status === 'PENDING_REVIEW' || cr.status === 'ADDITIONAL_INFO_REQUESTED') ? (
                    <div className="space-y-2 pt-2 border-t border-[#1B268E]/30">
                      <input
                        type="text"
                        placeholder="Mandatory officer verification reason (min 10 chars)…"
                        value={corrNotes[cr.id] ?? ''}
                        onChange={(e) => setCorrNotes((p) => ({ ...p, [cr.id]: e.target.value }))}
                        className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleDecideCorrection(cr.id, 'APPROVE')}
                          className="bg-emerald-700 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-xl font-semibold"
                        >
                          Approve, Version n+1 &amp; Re-Evaluate
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecideCorrection(cr.id, 'REQUEST_INFO')}
                          className="bg-amber-700 hover:bg-amber-600 text-white px-3 py-1.5 rounded-xl font-semibold"
                        >
                          Request More Info
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecideCorrection(cr.id, 'REJECT')}
                          className="bg-rose-800 hover:bg-rose-700 text-white px-3 py-1.5 rounded-xl font-semibold"
                        >
                          Reject Correction
                        </button>
                      </div>
                    </div>
                  ) : (
                    cr.officer_notes && (
                      <p className="text-emerald-300 bg-emerald-950/35 border border-emerald-700/40 rounded-lg px-3 py-2">
                        <strong>Officer Notes:</strong> {cr.officer_notes}
                      </p>
                    )
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Customer Challenges */}
        {tab === 'challenges' && (
          <div className="space-y-3">
            {challenges.length === 0 ? (
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-10 text-center text-sm text-[#646BA2]">
                No customer challenges submitted yet.
              </div>
            ) : (
              challenges.map((c) => (
                <div key={c.id} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
                  <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-700/60 font-bold">
                        {c.status}
                      </span>
                      {c.applicant_ref && (
                        <span className="font-mono bg-[#050610] border border-[#1B268E]/50 px-2 py-0.5 rounded text-[#B2B5CA]">
                          Applicant #{c.applicant_ref}
                        </span>
                      )}
                      {c.model_version && (
                        <span className="font-mono bg-[#131C58] text-[#F5F6FC] px-2 py-0.5 rounded">
                          Model: {c.model_version}
                        </span>
                      )}
                      {c.probability !== null && c.probability !== undefined && (
                        <span className="font-mono text-[#B2B5CA]">
                          Risk: {(c.probability * 100).toFixed(1)}%
                        </span>
                      )}
                    </div>
                    {c.application_id && (
                      <Link
                        to={`/officer/applications/${c.application_id}`}
                        className="text-xs font-semibold text-[#3B5BFD] hover:underline"
                      >
                        Inspect Application, Code &amp; Rules →
                      </Link>
                    )}
                  </div>

                  <div className="bg-rose-950/35 border border-rose-700/50 rounded-xl p-3">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-rose-300 mb-1">Customer Challenge</p>
                    <p className="text-sm text-[#F5F6FC]">{c.challenge_reason}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3 space-y-2">
                      <div className="flex justify-between items-center">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-[#3B5BFD]">
                          Model Conclusion &amp; Explanation
                        </p>
                        {c.predicted_class !== null && c.predicted_class !== undefined && (
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            c.predicted_class === 1 ? 'bg-rose-950 text-rose-300' : 'bg-emerald-950 text-emerald-300'
                          }`}>
                            {c.predicted_class === 1 ? 'High Risk' : 'Lower Risk'}
                            {c.probability !== null && c.probability !== undefined
                              ? ` (${(c.probability * 100).toFixed(1)}%)`
                              : ''}
                          </span>
                        )}
                      </div>
                      {c.existing_outcome && (
                        <p className="text-xs text-[#F5F6FC] bg-[#0B102B] border border-[#1B268E]/40 rounded px-2.5 py-1.5">
                          <strong>Recorded Outcome:</strong> {c.existing_outcome.decision} — {c.existing_outcome.rationale}
                        </p>
                      )}
                      {c.explanation_text ? (
                        <pre className="whitespace-pre-wrap text-[11px] text-[#B2B5CA] bg-[#0B102B] border border-[#1B268E]/40 rounded p-2.5 max-h-40 overflow-auto">
                          {c.explanation_text}
                        </pre>
                      ) : (
                        <p className="text-xs text-[#646BA2]">No explanation text recorded.</p>
                      )}
                    </div>

                    <div className="bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3 space-y-2">
                      <div className="flex justify-between items-center">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-[#3B5BFD]">
                          Applicant Details (v{c.data_version ?? 1} · {c.app_status})
                        </p>
                        <button
                          type="button"
                          onClick={() => setExpandedChallenge((p) => ({ ...p, [c.id]: !p[c.id] }))}
                          className="text-[11px] font-semibold text-[#3B5BFD] hover:underline"
                        >
                          {expandedChallenge[c.id] ? 'Hide full profile & rules' : 'View all fields, SHAP & rules'}
                        </button>
                      </div>
                      {c.applicant_data ? (
                        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs bg-[#0B102B] border border-[#1B268E]/40 rounded p-2.5 text-[#B2B5CA]">
                          <span><strong>Loan:</strong> ₹{Number(c.applicant_data.AMT_CREDIT ?? 0).toLocaleString()}</span>
                          <span><strong>Income:</strong> ₹{Number(c.applicant_data.AMT_INCOME_TOTAL ?? 0).toLocaleString()}</span>
                          <span><strong>Annuity:</strong> ₹{Number(c.applicant_data.AMT_ANNUITY ?? 0).toLocaleString()}</span>
                          <span><strong>Job:</strong> {String(c.applicant_data.OCCUPATION_TYPE ?? '—')}</span>
                        </div>
                      ) : (
                        <p className="text-xs text-[#646BA2]">Applicant snapshot unavailable.</p>
                      )}
                      {c.shap_values && (
                        <div className="text-[11px] text-[#B2B5CA] bg-[#0B102B] border border-[#1B268E]/40 rounded p-2">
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

                  {c.policy_evaluation && <PolicyEvaluationCard evaluation={c.policy_evaluation} />}

                  {expandedChallenge[c.id] && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3 text-[11px]">
                      <div className="bg-[#0B102B] border border-[#1B268E]/40 rounded p-2 max-h-44 overflow-auto font-mono">
                        <p className="font-sans font-bold text-[#F5F6FC] mb-1">All Applicant Fields</p>
                        {c.applicant_data && Object.entries(c.applicant_data).map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span className="text-[#646BA2]">{k}:</span>
                            <span className="text-[#F5F6FC]">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="bg-[#0B102B] border border-[#1B268E]/40 rounded p-2 max-h-44 overflow-auto font-mono">
                        <p className="font-sans font-bold text-[#3B5BFD] mb-1">Code Provenance</p>
                        {c.code_commit && <p className="mb-1 text-[#B2B5CA]">commit: {c.code_commit.slice(0, 10)}</p>}
                        {c.code_provenance && Object.entries(c.code_provenance).map(([k, v]) => (
                          <div key={k} className="mb-1">
                            <span className="text-[#646BA2]">{k}: </span>
                            <span className="text-[#F5F6FC] break-all">{String(v)}</span>
                          </div>
                        ))}
                      </div>
                      <div className="bg-[#0B102B] border border-[#1B268E]/40 rounded p-2 max-h-44 overflow-auto font-mono">
                        <p className="font-sans font-bold text-[#3B5BFD] mb-1">Banking Rules at Version</p>
                        {c.banking_rules && Object.entries(c.banking_rules).map(([k, v]) => (
                          <div key={k} className="mb-1">
                            <span className="text-[#646BA2]">{k}: </span>
                            <span className="text-[#F5F6FC] break-all">{Array.isArray(v) ? v.join(', ') : String(v)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {c.status === 'OPEN' || c.status === 'UNDER_HUMAN_REVIEW' ? (
                    <div className="space-y-2 pt-2 border-t border-[#1B268E]/30">
                      <input
                        type="text"
                        placeholder="Enter human reviewer findings (min 10 chars)…"
                        value={reviewNotes[c.id] ?? ''}
                        onChange={(e) => setReviewNotes((prev) => ({ ...prev, [c.id]: e.target.value }))}
                        className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleResolveChallenge(c.id, 'RESOLVED_UPHELD')}
                          className="bg-[#0D17E7] text-white px-3 py-1.5 rounded-xl text-xs font-semibold"
                        >
                          Uphold AI Assessment
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveChallenge(c.id, 'RESOLVED_OVERTURNED')}
                          className="bg-emerald-700 text-white px-3 py-1.5 rounded-xl text-xs font-semibold"
                        >
                          Overturn AI Assessment
                        </button>
                        {c.model_release_id && releases.some((r) => r.id !== c.model_release_id) && (
                          <button
                            type="button"
                            onClick={() => setEscalatingId(escalatingId === c.id ? null : c.id)}
                            className="bg-rose-700 text-white px-3 py-1.5 rounded-xl text-xs font-semibold"
                          >
                            {escalatingId === c.id ? 'Cancel Rollback Escalation' : 'Escalate Discrepancy & Suggest Rollback'}
                          </button>
                        )}
                      </div>

                      {escalatingId === c.id && (
                        <div className="bg-amber-950/35 border border-amber-700/50 rounded-xl p-3 space-y-2 mt-2 text-xs">
                          <label className="block font-semibold text-amber-200">Target Safe Version for Rollback</label>
                          <select
                            value={
                              rollbackTarget[c.id] ??
                              releases.find((rel) => rel.id !== c.model_release_id)?.id ??
                              ''
                            }
                            onChange={(e) => setRollbackTarget((p) => ({ ...p, [c.id]: e.target.value }))}
                            className="w-full sm:w-80 border border-amber-700/60 bg-[#050610] text-[#F5F6FC] rounded-lg px-2.5 py-1.5"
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
                            className="w-full border border-amber-700/60 bg-[#050610] text-[#F5F6FC] rounded-lg px-2.5 py-1.5"
                          />
                          <button
                            type="button"
                            onClick={() => handleEscalateFromChallenge(c)}
                            className="bg-rose-700 text-white px-3 py-1.5 rounded-xl font-semibold"
                          >
                            Submit Rollback Proposal to Higher Authority
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    c.reviewer_notes && (
                      <p className="text-xs text-emerald-300 bg-emerald-950/35 border border-emerald-700/40 rounded-lg px-3 py-2">
                        <strong>Reviewer Notes:</strong> {c.reviewer_notes}
                      </p>
                    )
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 4: Rollback Escalations */}
        {tab === 'rollbacks' && (
          <div className="space-y-3">
            {rollbacks.length === 0 ? (
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-10 text-center text-sm text-[#646BA2]">
                No rollback proposals escalated yet.
              </div>
            ) : (
              rollbacks.map((r) => (
                <div key={r.id} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="text-xs font-bold flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded bg-rose-950 text-rose-300 font-mono">
                        Flagged: {r.flagged_version}
                      </span>
                      <span className="text-[#646BA2]">→</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 font-mono">
                        Target: {r.target_version}
                      </span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] text-xs font-semibold">
                      {r.status}
                    </span>
                  </div>
                  <p className="text-sm text-[#F5F6FC]">{r.discrepancy_summary}</p>
                  <p className="text-xs text-[#646BA2]">
                    Proposed: {new Date(r.created_at).toLocaleString()}
                    {r.status === 'APPROVED_EXECUTED' &&
                      ` · Customers notified: ${r.affected_customers_count} · Re-assessed: ${r.reassessed_count}`}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </AppShell>
  )
}
