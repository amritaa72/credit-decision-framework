/**
 * Admin Governance page — Higher Authority review of rollback proposals and
 * read-only oversight of loan applications & borrower loan counts.
 */
import { useEffect, useState } from 'react'
import { adminApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import { StatusBadge } from '../../components/StatusBadge'
import type {
  AdminApplicationDetail,
  AdminApplicationItem,
  DecisionReconstruction,
  RollbackProposal,
} from '../../types'

export default function Governance() {
  const [tab, setTab] = useState<'applications' | 'rollbacks'>('applications')
  const [proposals, setProposals] = useState<RollbackProposal[]>([])
  const [apps, setApps] = useState<AdminApplicationItem[]>([])
  const [selectedApp, setSelectedApp] = useState<AdminApplicationDetail | null>(null)
  const [reconstruction, setReconstruction] = useState<DecisionReconstruction | null>(null)
  const [reconstructing, setReconstructing] = useState(false)
  const [loadingApp, setLoadingApp] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    try {
      const [rbRes, appRes] = await Promise.all([
        adminApi.listRollbacks(),
        adminApi.listApplications(),
      ])
      setProposals(rbRes.data)
      setApps(appRes.data)
    } catch {
      setError('Failed to load governance data.')
    } finally {
      setLoading(false)
    }
  }

  async function openApplication(appId: string) {
    setLoadingApp(true)
    setError(null)
    setReconstruction(null)
    try {
      const r = await adminApi.getApplication(appId)
      setSelectedApp(r.data)
    } catch {
      setError('Failed to load application detail.')
    } finally {
      setLoadingApp(false)
    }
  }

  async function runReconstruction(appId: string) {
    setReconstructing(true)
    setError(null)
    try {
      const r = await adminApi.reconstructApplication(appId)
      setReconstruction(r.data)
    } catch {
      setError('Could not reconstruct decision.')
    } finally {
      setReconstructing(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function decide(id: string, action: 'APPROVE' | 'REJECT') {
    const decisionNotes = (notes[id] ?? '').trim()
    if (decisionNotes.length < 5) {
      setError('Please enter decision notes (minimum 5 characters).')
      return
    }
    setActing(id)
    setError(null)
    setMsg(null)
    try {
      const r = await adminApi.decideRollback(id, action, decisionNotes)
      if (action === 'APPROVE') {
        setMsg(
          `Rollback executed: ${r.data.affected_customers_count} affected customer(s) notified and ${r.data.reassessed_count} re-assessed under the target version.`
        )
      } else {
        setMsg('Rollback proposal rejected.')
      }
      await load()
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(typeof raw === 'string' ? raw : 'Failed to record rollback decision.')
    } finally {
      setActing(null)
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-5xl mx-auto p-6 space-y-6">
        <div className="flex flex-wrap justify-between items-end gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Admin Governance &amp; Borrower Oversight
            </h1>
            <p className="text-sm text-slate-500">
              Inspect borrower applications with Applicant ID and held loan counts, or review officer-escalated model rollback proposals.
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-sm">
            <button
              type="button"
              onClick={() => setTab('applications')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === 'applications'
                  ? 'bg-[#004C8F] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Applications &amp; Borrowers ({apps.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('rollbacks')}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === 'rollbacks'
                  ? 'bg-[#004C8F] text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Model Rollbacks ({proposals.length})
            </button>
          </div>
        </div>

        {loading && <p className="text-sm text-slate-500">Loading governance data…</p>}
        {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
        {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 font-medium">{msg}</div>}

        {tab === 'applications' && !loading && (
          <div className="space-y-4">
            {selectedApp && (
              <div className="bg-white rounded-xl border border-[#004C8F]/30 p-6 shadow-sm space-y-4">
                <div className="flex flex-wrap justify-between items-start gap-4">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="text-lg font-bold text-slate-900">Application Detail</h2>
                      <StatusBadge status={selectedApp.status} />
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-[#004C8F] text-xs font-semibold">
                        Policy v{selectedApp.data_version}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-slate-400 mt-1">{selectedApp.id}</p>
                  </div>

                  {/* Top-right Applicant ID & number of loans held below */}
                  <div className="text-right bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 min-w-[190px]">
                    <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                      Applicant ID
                    </div>
                    <div
                      className="text-xs font-mono font-bold text-slate-900 break-all"
                      title={selectedApp.applicant_id}
                    >
                      {selectedApp.applicant_ref}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono text-slate-400 break-all">
                      {selectedApp.applicant_id}
                    </div>
                    <div className="mt-1.5 pt-1.5 border-t border-slate-200 text-xs text-slate-700">
                      Loans Held:{' '}
                      <span className="font-bold text-[#004C8F]">{selectedApp.loans_held}</span>
                      <span className="text-slate-400 text-[11px] ml-1">
                        ({selectedApp.total_applications} app{selectedApp.total_applications === 1 ? '' : 's'})
                      </span>
                    </div>
                  </div>
                </div>

                {selectedApp.has_prior_loan && (
                  <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 font-medium">
                    Prior loan on record: this borrower currently holds {selectedApp.loans_held} approved loan(s).
                  </div>
                )}

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-t border-slate-100 pt-3">
                  <div>
                    <dt className="text-slate-400 uppercase">Loan Type</dt>
                    <dd className="font-semibold text-slate-800 mt-0.5">
                      {String(selectedApp.data?.NAME_CONTRACT_TYPE ?? '—')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400 uppercase">Loan Amount</dt>
                    <dd className="font-semibold text-slate-800 mt-0.5">
                      ₹{Number(selectedApp.data?.AMT_CREDIT ?? 0).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400 uppercase">Annual Income</dt>
                    <dd className="font-semibold text-slate-800 mt-0.5">
                      ₹{Number(selectedApp.data?.AMT_INCOME_TOTAL ?? 0).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400 uppercase">Outcome</dt>
                    <dd className="font-semibold text-slate-800 mt-0.5">
                      {selectedApp.decision ?? 'Pending'}
                    </dd>
                  </div>
                </dl>

                {selectedApp.rationale && (
                  <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">
                    <strong>Decision Rationale:</strong> {selectedApp.rationale}
                  </p>
                )}

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">
                    Verify stored inputs, model artifact SHA-256, audit chain &amp; reproducibility:
                  </span>
                  <button
                    type="button"
                    disabled={reconstructing}
                    onClick={() => runReconstruction(selectedApp.id)}
                    className="border border-[#004C8F] text-[#004C8F] px-3.5 py-1.5 rounded-md text-xs font-semibold hover:bg-blue-50 disabled:opacity-50"
                  >
                    {reconstructing ? 'Verifying…' : 'Reconstruct & Verify Decision'}
                  </button>
                </div>

                {reconstruction && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs space-y-2">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <span className="font-bold text-slate-800">Decision Reconstruction Proof</span>
                      <span
                        className={`px-2 py-0.5 rounded font-semibold ${
                          reconstruction.audit_chain_valid && reconstruction.reconstruction.reproducible !== false
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        Audit Chain: {reconstruction.audit_chain_valid ? 'VALID' : 'CHECK'} ·{' '}
                        {reconstruction.audit_events_for_application} event(s)
                      </span>
                    </div>
                    <p className="text-slate-700">{reconstruction.reconstruction.note}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-[11px] text-slate-600">
                      <div>Release: {reconstruction.prediction?.model_release_tag ?? 'N/A'}</div>
                      <div>Recorded Prob: {reconstruction.prediction ? `${(reconstruction.prediction.recorded_probability * 100).toFixed(2)}%` : 'N/A'}</div>
                      <div>Recomputed: {reconstruction.reconstruction.recomputed_probability !== null ? `${(reconstruction.reconstruction.recomputed_probability * 100).toFixed(2)}%` : 'N/A'}</div>
                      <div>Outcome ↔ Assess FK: {reconstruction.human_review.outcome_references_assessment ? 'Verified' : 'Pending'}</div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {apps.length === 0 ? (
              <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                No loan applications recorded yet.
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-100 flex justify-between items-center">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Click an application to inspect Applicant ID &amp; Loans Held
                  </span>
                  {loadingApp && <span className="text-xs text-[#004C8F]">Loading detail…</span>}
                </div>
                <div className="divide-y divide-slate-100">
                  {apps.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => openApplication(a.id)}
                      className={`w-full text-left px-5 py-3.5 flex flex-wrap justify-between items-center gap-3 hover:bg-blue-50/50 transition-colors ${
                        selectedApp?.id === a.id ? 'bg-blue-50/70' : ''
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono text-slate-500">{a.id}</span>
                          <span className="px-2 py-0.5 rounded bg-blue-50 text-[#004C8F] text-[11px] font-semibold">
                            v{a.data_version}
                          </span>
                          <StatusBadge status={a.status} />
                          {a.decision && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-semibold">
                              {a.decision}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium text-slate-800">
                          {a.loan_type || 'Credit Application'} · ₹{a.amt_credit.toLocaleString()}
                        </p>
                      </div>
                      <div className="text-right text-xs">
                        <div className="font-mono font-semibold text-slate-700">
                          {a.applicant_ref}
                        </div>
                        <div className="text-slate-500">
                          Loans Held: <strong className="text-[#004C8F]">{a.loans_held}</strong>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'rollbacks' && (
          <>
            {!loading && proposals.length === 0 && (
              <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-sm text-slate-500">
                No rollback proposals escalated yet.
              </div>
            )}

            <div className="space-y-4">
              {proposals.map((p) => (
                <div key={p.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                      <span className="px-2 py-0.5 rounded bg-red-50 text-[#ED1C24] font-mono text-xs">
                        Flagged: {p.flagged_version}
                      </span>
                      <span className="text-slate-400">→</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-mono text-xs">
                        Target: {p.target_version}
                      </span>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      p.status === 'PENDING_HIGHER_APPROVAL'
                        ? 'bg-amber-100 text-amber-800'
                        : p.status === 'APPROVED_EXECUTED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-700'
                    }`}>
                      {p.status}
                    </span>
                  </div>

                  <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">
                    {p.discrepancy_summary}
                  </p>

                  <p className="text-xs text-slate-400">
                    Proposed: {new Date(p.created_at).toLocaleString()}
                    {p.decided_at && ` · Decided: ${new Date(p.decided_at).toLocaleString()}`}
                    {p.status === 'APPROVED_EXECUTED' &&
                      ` · Customers notified: ${p.affected_customers_count} · Re-assessed: ${p.reassessed_count}`}
                  </p>

                  {p.status === 'PENDING_HIGHER_APPROVAL' && (
                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <input
                        type="text"
                        placeholder="Enter higher-authority decision notes (min 5 chars)…"
                        value={notes[p.id] ?? ''}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
                      />
                      <div className="flex gap-3">
                        <button
                          type="button"
                          disabled={acting === p.id}
                          onClick={() => decide(p.id, 'APPROVE')}
                          className="bg-[#004C8F] text-white px-4 py-2 rounded-md text-xs font-semibold hover:bg-[#00386B] disabled:opacity-50"
                        >
                          {acting === p.id ? 'Executing Rollback & Re-Assessing…' : 'Approve Rollback & Re-Assess Customers'}
                        </button>
                        <button
                          type="button"
                          disabled={acting === p.id}
                          onClick={() => decide(p.id, 'REJECT')}
                          className="border border-slate-300 text-slate-700 px-4 py-2 rounded-md text-xs font-semibold hover:bg-slate-50 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  )}

                  {p.decision_notes && (
                    <p className="text-xs text-slate-700 bg-blue-50 border border-blue-200 rounded px-3 py-2">
                      <strong>Higher Authority Notes:</strong> {p.decision_notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
