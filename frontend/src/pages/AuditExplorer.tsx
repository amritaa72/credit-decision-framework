/**
 * Audit Explorer & Historical Decision Replay Console (Admin / Auditor).
 */
import { useEffect, useState } from 'react'
import { CheckCircle2, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { adminApi } from '../api/client'
import { AppShell } from '../components/AppShell'
import type { AdminApplicationItem, AuditEventItem, DecisionReconstruction } from '../types'

export default function AuditExplorer() {
  const [events, setEvents] = useState<AuditEventItem[]>([])
  const [apps, setApps] = useState<AdminApplicationItem[]>([])
  const [entityFilter, setEntityFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [chainOk, setChainOk] = useState<{ ok: boolean; count: number } | null>(null)
  const [selectedAppId, setSelectedAppId] = useState('')
  const [replay, setReplay] = useState<DecisionReconstruction | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  async function loadEvents() {
    setLoading(true)
    setError(null)
    try {
      const [evRes, appRes, verRes] = await Promise.all([
        adminApi.listAuditEvents({
          limit: 100,
          entity_id: entityFilter.trim() || undefined,
          action: actionFilter.trim() || undefined,
          actor_role: roleFilter || undefined,
        }),
        adminApi.listApplications(),
        adminApi.verifyAudit(),
      ])
      setEvents(evRes.data)
      setApps(appRes.data)
      setChainOk(verRes.data)
    } catch {
      setError('Failed to query audit log (verify valid UUID if filtering by Entity ID).')
    } finally {
      setLoading(false)
    }
  }

  async function runReplay(appId: string) {
    if (!appId) return
    setError(null)
    try {
      const r = await adminApi.reconstructApplication(appId)
      setReplay(r.data)
    } catch {
      setError('Failed to reconstruct decision.')
    }
  }

  useEffect(() => {
    loadEvents()
  }, [])

  return (
    <AppShell
      title="Audit Trail Explorer & Decision Replay"
      subtitle="Append-only HMAC hash-chained audit ledger and dual-model historical replay"
    >
      <div className="space-y-6">
        {error && <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 px-4 py-3 text-xs text-rose-200">{error}</div>}

        {/* Chain Integrity & Replay Selector */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#F5F6FC] flex items-center gap-2">
                <ShieldCheck size={16} className="text-emerald-400" /> HMAC Chain Integrity
              </h2>
              {chainOk && (
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                  chainOk.ok ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/60' : 'bg-rose-950 text-rose-300'
                }`}>
                  {chainOk.ok ? 'VERIFIED' : 'BROKEN'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#B2B5CA]">
              Tamper-evident SHA-256 HMAC link verification across <strong>{chainOk?.count ?? 0}</strong> append-only audit events.
            </p>
            <button
              type="button"
              onClick={loadEvents}
              className="inline-flex items-center gap-2 bg-[#131C58] border border-[#1B268E] text-[#F5F6FC] px-3 py-1.5 rounded-xl text-xs font-semibold hover:bg-[#1B268E]/60"
            >
              <RefreshCw size={13} /> Re-verify Chain
            </button>
          </div>

          <div className="lg:col-span-8 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">
              Historical Decision Replay vs. Current Active Model
            </h2>
            <div className="flex flex-wrap gap-2">
              <select
                value={selectedAppId}
                onChange={(e) => setSelectedAppId(e.target.value)}
                className="flex-1 min-w-[240px] bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
              >
                <option value="">Select an application to reconstruct…</option>
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id.slice(0, 8)} · Borrower {a.applicant_ref} · {a.status} · ₹{a.amt_credit.toLocaleString()}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedAppId}
                onClick={() => runReplay(selectedAppId)}
                className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-40"
              >
                Replay &amp; Compare
              </button>
            </div>

            {replay && (
              <div className="rounded-xl bg-[#050610]/80 border border-[#1B268E]/50 p-4 text-xs space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <span className="font-bold text-[#F5F6FC] flex items-center gap-1.5">
                    <CheckCircle2 size={14} className="text-emerald-400" />
                    Application {replay.application_id.slice(0, 8)} (Borrower {replay.applicant_ref})
                  </span>
                  <span className="text-[#B2B5CA] font-mono">
                    {replay.audit_events_for_application} audit events · Chain {replay.audit_chain_valid ? 'VALID' : 'ERROR'}
                  </span>
                </div>
                <p className="text-[#B2B5CA]">{replay.reconstruction.note}</p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="rounded-lg bg-[#0B102B] border border-[#1B268E]/40 p-3 space-y-1">
                    <p className="text-[10px] uppercase tracking-wider text-[#646BA2] font-bold">
                      1. Historical Replay (Original Input + Original Model)
                    </p>
                    <p className="font-mono text-[#F5F6FC]">
                      Release: {replay.prediction?.model_release_tag ?? 'None'}
                    </p>
                    <p className="font-mono text-emerald-300">
                      Recorded: {replay.prediction ? `${(replay.prediction.recorded_probability * 100).toFixed(2)}%` : 'N/A'} · Recomputed:{' '}
                      {replay.reconstruction.recomputed_probability !== null
                        ? `${(replay.reconstruction.recomputed_probability * 100).toFixed(2)}%`
                        : 'N/A'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#0B102B] border border-[#1B268E]/40 p-3 space-y-1">
                    <p className="text-[10px] uppercase tracking-wider text-[#646BA2] font-bold">
                      2. Current Model Comparison (Original v1 Input + Active Model)
                    </p>
                    {replay.current_model_comparison ? (
                      <>
                        <p className="font-mono text-[#F5F6FC]">
                          Active Release: {replay.current_model_comparison.model_release_tag}
                        </p>
                        <p className="font-mono text-sky-300">
                          Risk Estimate: {(replay.current_model_comparison.probability * 100).toFixed(2)}% (Threshold{' '}
                          {(replay.current_model_comparison.threshold_used * 100).toFixed(1)}%)
                        </p>
                      </>
                    ) : (
                      <p className="text-[#646BA2]">No prediction recorded to compare.</p>
                    )}
                  </div>
                </div>

                {replay.prediction_history && replay.prediction_history.length > 0 && (
                  <div className="pt-2 border-t border-[#1B268E]/30 space-y-1">
                    <p className="text-[10px] uppercase text-[#646BA2] font-bold">All Stored Evaluations (Non-Overwritten)</p>
                    {replay.prediction_history.map((ph) => (
                      <div key={ph.id} className="flex flex-wrap justify-between font-mono text-[11px] text-[#B2B5CA]">
                        <span>{ph.evaluation_type} · Data v{ph.data_version_no} · {ph.model_release_tag}</span>
                        <span>{(ph.probability * 100).toFixed(2)}% (class {ph.predicted_class})</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Searchable Audit Log */}
        <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">Append-Only Audit Event Explorer</h2>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                placeholder="Filter action (e.g. correction)"
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                className="bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                placeholder="Entity UUID"
                value={entityFilter}
                onChange={(e) => setEntityFilter(e.target.value)}
                className="bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-1.5 text-xs font-mono"
              />
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-1.5 text-xs"
              >
                <option value="">All Roles</option>
                <option value="applicant">applicant</option>
                <option value="officer">officer</option>
                <option value="admin">admin</option>
                <option value="system">system</option>
              </select>
              <button
                type="button"
                onClick={loadEvents}
                className="inline-flex items-center gap-1.5 bg-[#0D17E7] text-white px-3 py-1.5 rounded-xl text-xs font-semibold"
              >
                <Search size={13} /> Search
              </button>
            </div>
          </div>

          {loading ? (
            <p className="text-xs text-[#646BA2]">Loading audit chain…</p>
          ) : (
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1B268E]/50 text-[#646BA2] uppercase text-[10px]">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 px-3">Timestamp</th>
                    <th className="py-2 px-3">Role</th>
                    <th className="py-2 px-3">Action</th>
                    <th className="py-2 px-3">Entity</th>
                    <th className="py-2 pl-3">Payload</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B268E]/25">
                  {events.map((ev) => (
                    <tr key={ev.i}>
                      <td className="py-2 pr-3 font-mono text-[#646BA2]">{ev.i}</td>
                      <td className="py-2 px-3 text-[#B2B5CA] whitespace-nowrap">
                        {new Date(ev.ts).toLocaleString()}
                      </td>
                      <td className="py-2 px-3">
                        <span className="px-2 py-0.5 rounded bg-[#131C58] text-[#B2B5CA] font-mono text-[10px]">
                          {ev.role}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-[#F5F6FC]">{ev.action}</td>
                      <td className="py-2 px-3 font-mono text-[#646BA2]">
                        {ev.entity_type} {ev.entity_id ? ev.entity_id.slice(0, 8) : ''}
                      </td>
                      <td className="py-2 pl-3 font-mono text-[11px] text-[#B2B5CA] max-w-xs truncate">
                        {JSON.stringify(ev.payload)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  )
}
