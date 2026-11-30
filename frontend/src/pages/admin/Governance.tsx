/**
 * Admin Governance page — Higher Authority review of officer-escalated rollback proposals.
 * Approving a rollback retires the discrepant model version, activates the target version,
 * notifies all affected customers, and re-assesses them under the restored version.
 */
import { useEffect, useState } from 'react'
import { adminApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
import type { RollbackProposal } from '../../types'

export default function Governance() {
  const [proposals, setProposals] = useState<RollbackProposal[]>([])
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    try {
      const r = await adminApi.listRollbacks()
      setProposals(r.data)
    } catch {
      setError('Failed to load rollback proposals.')
    } finally {
      setLoading(false)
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
      <main className="max-w-4xl mx-auto p-6 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Higher Authority — Model Rollback Governance
          </h1>
          <p className="text-sm text-slate-500">
            Review discrepancy escalations from credit officers. Approving a rollback retires the discrepant version, restores the target version, notifies all affected customers, and re-assesses them.
          </p>
        </div>

        {loading && <p className="text-sm text-slate-500">Loading rollback proposals…</p>}
        {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}
        {msg && <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 font-medium">{msg}</div>}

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
      </main>
    </div>
  )
}
