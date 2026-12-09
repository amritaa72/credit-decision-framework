/**
 * Admin Governance Command Center — NeuroBank dark-navy UI.
 * Includes KPI command cards, Recharts outcome donut, Applications & Borrowers
 * (top-right Applicant ID & Loans Held + Dual-Model Replay), Rollbacks, and
 * Data-Grounded Governance Assistant.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { Bot, CheckCircle2, Cpu, FileSpreadsheet, ShieldAlert } from 'lucide-react'
import { adminApi, monitoringApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
import { StatusBadge } from '../../components/StatusBadge'
import type {
  AdminApplicationDetail,
  AdminApplicationItem,
  DecisionReconstruction,
  RollbackProposal,
} from '../../types'

const DONUT_COLORS = ['#10B981', '#F43F5E', '#F59E0B', '#3B5BFD']

export default function Governance() {
  const [tab, setTab] = useState<'applications' | 'rollbacks'>('applications')
  const [proposals, setProposals] = useState<RollbackProposal[]>([])
  const [apps, setApps] = useState<AdminApplicationItem[]>([])
  const [openAlerts, setOpenAlerts] = useState(0)
  const [activeModelTag, setActiveModelTag] = useState('hc-operational-v1.0.0')
  const [selectedApp, setSelectedApp] = useState<AdminApplicationDetail | null>(null)
  const [reconstruction, setReconstruction] = useState<DecisionReconstruction | null>(null)
  const [reconstructing, setReconstructing] = useState(false)
  const [loadingApp, setLoadingApp] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Data-grounded Governance Assistant
  const [query, setQuery] = useState('')
  const [assistantAnswer, setAssistantAnswer] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [rbRes, appRes, monRes, modRes] = await Promise.all([
        adminApi.listRollbacks(),
        adminApi.listApplications(),
        monitoringApi.getSummary(),
        adminApi.listModels(),
      ])
      setProposals(rbRes.data)
      setApps(appRes.data)
      setOpenAlerts(monRes.data?.live_portfolio?.open_alerts ?? 0)
      const active = (modRes.data ?? []).find((m: { approval_status: string; version_tag: string }) => m.approval_status === 'APPROVED')
      if (active) setActiveModelTag(active.version_tag)
    } catch {
      setError('Failed to load governance console data.')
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

  async function askGovernanceAssistant(e: FormEvent) {
    e.preventDefault()
    if (!query.trim()) return
    setAsking(true)
    try {
      const r = await adminApi.askAssistant(query)
      setAssistantAnswer(r.data.grounded_answer)
    } catch {
      setAssistantAnswer('Assistant query unavailable.')
    } finally {
      setAsking(false)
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

  const approvedCount = apps.filter((a) => a.decision === 'APPROVED').length
  const declinedCount = apps.filter((a) => a.decision === 'DECLINED').length
  const referredCount = apps.filter((a) => a.decision === 'REFERRED').length
  const pendingCount = apps.filter((a) => !a.decision).length

  const donutData = [
    { name: 'Approved', value: approvedCount },
    { name: 'Declined', value: declinedCount },
    { name: 'Referred', value: referredCount },
    { name: 'Pending Review', value: pendingCount },
  ].filter((d) => d.value > 0)

  const pendingRollbacks = proposals.filter((p) => p.status === 'PENDING_HIGHER_APPROVAL').length

  return (
    <AppShell
      title="Governance Command Console"
      subtitle="Borrower oversight, decision reconstruction, rollback governance, and live audit metrics"
    >
      <div className="space-y-6">
        {/* Top KPI Command Cards */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
            <div className="flex justify-between items-center text-[11px] uppercase text-[#646BA2] font-semibold">
              <span>Tracked Applications</span>
              <FileSpreadsheet size={14} className="text-[#3B5BFD]" />
            </div>
            <p className="text-2xl font-bold text-[#F5F6FC] mt-1">{apps.length}</p>
          </div>
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
            <div className="flex justify-between items-center text-[11px] uppercase text-[#646BA2] font-semibold">
              <span>Active Model Release</span>
              <Cpu size={14} className="text-emerald-400" />
            </div>
            <p className="text-sm font-mono font-bold text-emerald-300 mt-2 truncate">{activeModelTag}</p>
          </div>
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
            <div className="flex justify-between items-center text-[11px] uppercase text-[#646BA2] font-semibold">
              <span>Pending Rollbacks</span>
              <CheckCircle2 size={14} className="text-amber-400" />
            </div>
            <p className="text-2xl font-bold text-amber-300 mt-1">{pendingRollbacks}</p>
          </div>
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-4">
            <div className="flex justify-between items-center text-[11px] uppercase text-[#646BA2] font-semibold">
              <span>Open Drift Alerts</span>
              <ShieldAlert size={14} className="text-rose-400" />
            </div>
            <p className="text-2xl font-bold text-rose-300 mt-1">{openAlerts}</p>
          </div>
        </section>

        {/* Portfolio Distribution + Data-Grounded Governance Assistant */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-2">
            <h2 className="text-sm font-bold text-[#F5F6FC]">Portfolio Outcome Breakdown</h2>
            {donutData.length > 0 ? (
              <div className="h-44 flex items-center gap-4">
                <div className="w-40 h-40 shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={donutData} dataKey="value" nameKey="name" innerRadius={42} outerRadius={64} paddingAngle={2}>
                        {donutData.map((entry, index) => (
                          <Cell key={entry.name} fill={DONUT_COLORS[index % DONUT_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ backgroundColor: '#0B102B', borderColor: '#1B268E', color: '#F5F6FC', fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="space-y-1.5 text-xs">
                  {donutData.map((d, idx) => (
                    <div key={d.name} className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }} />
                      <span className="text-[#B2B5CA]">{d.name}:</span>
                      <strong className="text-[#F5F6FC] font-mono">{d.value}</strong>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#646BA2]">No application outcomes yet.</p>
            )}
          </div>

          <div className="lg:col-span-7 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC] flex items-center gap-2">
              <Bot size={16} className="text-[#3B5BFD]" /> DB-Grounded Governance Assistant
            </h2>
            <p className="text-xs text-[#646BA2]">
              Queries real PostgreSQL counts, audit chain status, fairness experiments, and monitoring alerts (zero fabricated data).
            </p>
            <form onSubmit={askGovernanceAssistant} className="flex gap-2">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask e.g. 'How many pending appeals?', 'Fairness disparities?', 'Audit status?'…"
                className="flex-1 bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={asking}
                className="bg-[#0D17E7] text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {asking ? 'Querying…' : 'Query'}
              </button>
            </form>
            {assistantAnswer && (
              <div className="rounded-xl bg-[#050610]/80 border border-[#1B268E]/50 p-3 text-xs text-[#F5F6FC]">
                {assistantAnswer}
              </div>
            )}
          </div>
        </section>

        {/* Tabs */}
        <div className="inline-flex rounded-xl border border-[#1B268E]/60 bg-[#0B102B] p-1">
          <button
            type="button"
            onClick={() => setTab('applications')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'applications' ? 'bg-[#0D17E7] text-white' : 'text-[#B2B5CA] hover:text-white'
            }`}
          >
            Applications &amp; Borrowers ({apps.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('rollbacks')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'rollbacks' ? 'bg-[#0D17E7] text-white' : 'text-[#B2B5CA] hover:text-white'
            }`}
          >
            Model Rollbacks ({proposals.length})
          </button>
        </div>

        {loading && <p className="text-sm text-[#B2B5CA]">Loading governance data…</p>}
        {error && <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 p-3 text-xs text-rose-200">{error}</div>}
        {msg && <div className="rounded-xl bg-emerald-950/60 border border-emerald-700/60 p-3 text-xs text-emerald-200 font-medium">{msg}</div>}

        {tab === 'applications' && !loading && (
          <div className="space-y-4">
            {selectedApp && (
              <div className="bg-[#0B102B] rounded-2xl border border-[#0D17E7]/70 p-6 space-y-4">
                <div className="flex flex-wrap justify-between items-start gap-4">
                  <div>
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h2 className="text-lg font-bold text-[#F5F6FC]">Application Detail</h2>
                      <StatusBadge status={selectedApp.status} />
                      <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] text-xs font-semibold">
                        Policy v{selectedApp.data_version}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-[#646BA2] mt-1">{selectedApp.id}</p>
                  </div>

                  {/* Top-right Applicant ID & number of loans held below */}
                  <div className="text-right bg-[#050610]/85 border border-[#1B268E]/60 rounded-xl px-4 py-2.5 min-w-[200px]">
                    <div className="text-[10px] uppercase tracking-wider text-[#646BA2] font-semibold">
                      Applicant ID
                    </div>
                    <div
                      className="text-xs font-mono font-bold text-[#F5F6FC] break-all"
                      title={selectedApp.applicant_id}
                    >
                      {selectedApp.applicant_ref}
                    </div>
                    <div className="mt-0.5 text-[10px] font-mono text-[#646BA2] break-all">
                      {selectedApp.applicant_id}
                    </div>
                    <div className="mt-1.5 pt-1.5 border-t border-[#1B268E]/40 text-xs text-[#B2B5CA]">
                      Loans Held:{' '}
                      <span className="font-bold text-[#3B5BFD]">{selectedApp.loans_held}</span>
                      <span className="text-[#646BA2] text-[11px] ml-1">
                        ({selectedApp.total_applications} app{selectedApp.total_applications === 1 ? '' : 's'})
                      </span>
                    </div>
                  </div>
                </div>

                {selectedApp.has_prior_loan && (
                  <div className="rounded-xl bg-amber-950/40 border border-amber-700/50 px-3.5 py-2 text-xs text-amber-200 font-medium">
                    Prior loan on record: this borrower currently holds {selectedApp.loans_held} approved loan(s).
                  </div>
                )}

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs border-t border-[#1B268E]/35 pt-3">
                  <div>
                    <dt className="text-[#646BA2] uppercase">Loan Type</dt>
                    <dd className="font-semibold text-[#F5F6FC] mt-0.5">
                      {String(selectedApp.data?.NAME_CONTRACT_TYPE ?? '—')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#646BA2] uppercase">Loan Amount</dt>
                    <dd className="font-semibold text-[#F5F6FC] mt-0.5">
                      ₹{Number(selectedApp.data?.AMT_CREDIT ?? 0).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#646BA2] uppercase">Annual Income</dt>
                    <dd className="font-semibold text-[#F5F6FC] mt-0.5">
                      ₹{Number(selectedApp.data?.AMT_INCOME_TOTAL ?? 0).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#646BA2] uppercase">Outcome</dt>
                    <dd className="font-semibold text-[#F5F6FC] mt-0.5">
                      {selectedApp.decision ?? 'Pending'}
                    </dd>
                  </div>
                </dl>

                {selectedApp.rationale && (
                  <p className="text-xs text-[#B2B5CA] bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3">
                    <strong className="text-[#F5F6FC]">Decision Rationale:</strong> {selectedApp.rationale}
                  </p>
                )}

                <div className="pt-2 border-t border-[#1B268E]/35 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs text-[#646BA2]">
                    Verify stored inputs, model artifact SHA-256, audit chain &amp; dual-model replay:
                  </span>
                  <button
                    type="button"
                    disabled={reconstructing}
                    onClick={() => runReconstruction(selectedApp.id)}
                    className="border border-[#0D17E7] bg-[#131C58]/60 text-[#F5F6FC] px-4 py-2 rounded-xl text-xs font-semibold hover:bg-[#131C58] disabled:opacity-50"
                  >
                    {reconstructing ? 'Verifying…' : 'Reconstruct & Verify Decision'}
                  </button>
                </div>

                {reconstruction && (
                  <div className="rounded-xl border border-[#1B268E]/50 bg-[#050610]/80 p-4 text-xs space-y-2">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <span className="font-bold text-[#F5F6FC]">Decision Reconstruction Proof</span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-semibold ${
                          reconstruction.audit_chain_valid && reconstruction.reconstruction.reproducible !== false
                            ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/50'
                            : 'bg-amber-950 text-amber-300'
                        }`}
                      >
                        Audit Chain: {reconstruction.audit_chain_valid ? 'VALID' : 'CHECK'} ·{' '}
                        {reconstruction.audit_events_for_application} event(s)
                      </span>
                    </div>
                    <p className="text-[#B2B5CA]">{reconstruction.reconstruction.note}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-[11px] text-[#B2B5CA]">
                      <div>Recorded Release: {reconstruction.prediction?.model_release_tag ?? 'N/A'}</div>
                      <div>Recorded Prob: {reconstruction.prediction ? `${(reconstruction.prediction.recorded_probability * 100).toFixed(2)}%` : 'N/A'}</div>
                      <div>Recomputed: {reconstruction.reconstruction.recomputed_probability !== null ? `${(reconstruction.reconstruction.recomputed_probability * 100).toFixed(2)}%` : 'N/A'}</div>
                      <div>Current Model Compare: {reconstruction.current_model_comparison ? `${(reconstruction.current_model_comparison.probability * 100).toFixed(2)}%` : 'N/A'}</div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {apps.length === 0 ? (
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-10 text-center text-sm text-[#646BA2]">
                No loan applications recorded yet.
              </div>
            ) : (
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 overflow-hidden">
                <div className="px-5 py-3 border-b border-[#1B268E]/40 flex justify-between items-center">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#646BA2]">
                    Click an application to inspect Applicant ID &amp; Loans Held
                  </span>
                  {loadingApp && <span className="text-xs text-[#3B5BFD]">Loading detail…</span>}
                </div>
                <div className="divide-y divide-[#1B268E]/25 max-h-[520px] overflow-y-auto">
                  {apps.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => openApplication(a.id)}
                      className={`w-full text-left px-5 py-3.5 flex flex-wrap justify-between items-center gap-3 hover:bg-[#131C58]/40 transition-colors ${
                        selectedApp?.id === a.id ? 'bg-[#131C58]/60' : ''
                      }`}
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-mono text-[#646BA2]">{a.id}</span>
                          <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] text-[11px] font-semibold">
                            v{a.data_version}
                          </span>
                          <StatusBadge status={a.status} />
                          {a.decision && (
                            <span className="px-2 py-0.5 rounded-full bg-[#050610] border border-[#1B268E]/50 text-[#F5F6FC] text-[11px] font-semibold">
                              {a.decision}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-medium text-[#F5F6FC]">
                          {a.loan_type || 'Credit Application'} · ₹{a.amt_credit.toLocaleString()}
                        </p>
                      </div>
                      <div className="text-right text-xs">
                        <div className="font-mono font-semibold text-[#F5F6FC]">{a.applicant_ref}</div>
                        <div className="text-[#B2B5CA]">
                          Loans Held: <strong className="text-[#3B5BFD]">{a.loans_held}</strong>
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
              <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-10 text-center text-sm text-[#646BA2]">
                No rollback proposals escalated yet.
              </div>
            )}

            <div className="space-y-4">
              {proposals.map((p) => (
                <div key={p.id} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2 text-sm font-bold">
                      <span className="px-2 py-0.5 rounded bg-rose-950 text-rose-300 font-mono text-xs">
                        Flagged: {p.flagged_version}
                      </span>
                      <span className="text-[#646BA2]">→</span>
                      <span className="px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 font-mono text-xs">
                        Target: {p.target_version}
                      </span>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      p.status === 'PENDING_HIGHER_APPROVAL'
                        ? 'bg-amber-950 text-amber-300'
                        : p.status === 'APPROVED_EXECUTED'
                          ? 'bg-emerald-950 text-emerald-300'
                          : 'bg-[#131C58] text-[#B2B5CA]'
                    }`}>
                      {p.status}
                    </span>
                  </div>

                  <p className="text-sm text-[#F5F6FC] bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3">
                    {p.discrepancy_summary}
                  </p>

                  <p className="text-xs text-[#646BA2]">
                    Proposed: {new Date(p.created_at).toLocaleString()}
                    {p.decided_at && ` · Decided: ${new Date(p.decided_at).toLocaleString()}`}
                    {p.status === 'APPROVED_EXECUTED' &&
                      ` · Customers notified: ${p.affected_customers_count} · Re-assessed: ${p.reassessed_count}`}
                  </p>

                  {p.status === 'PENDING_HIGHER_APPROVAL' && (
                    <div className="pt-2 border-t border-[#1B268E]/35 space-y-2">
                      <input
                        type="text"
                        placeholder="Enter higher-authority decision notes (min 5 chars)…"
                        value={notes[p.id] ?? ''}
                        onChange={(e) => setNotes((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
                      />
                      <div className="flex gap-3">
                        <button
                          type="button"
                          disabled={acting === p.id}
                          onClick={() => decide(p.id, 'APPROVE')}
                          className="bg-[#0D17E7] text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
                        >
                          {acting === p.id ? 'Executing Rollback & Re-Assessing…' : 'Approve Rollback & Re-Assess Customers'}
                        </button>
                        <button
                          type="button"
                          disabled={acting === p.id}
                          onClick={() => decide(p.id, 'REJECT')}
                          className="border border-[#1B268E] text-[#B2B5CA] px-4 py-2 rounded-xl text-xs font-semibold hover:text-white disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  )}

                  {p.decision_notes && (
                    <p className="text-xs text-emerald-300 bg-emerald-950/35 border border-emerald-700/40 rounded-xl px-3 py-2">
                      <strong>Higher Authority Notes:</strong> {p.decision_notes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </AppShell>
  )
}
