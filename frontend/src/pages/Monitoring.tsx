/**
 * Drift, Fairness, and Experiment Monitoring Dashboard (NeuroBank dark-navy UI).
 * Includes persisted alerts, Month 1-4 simulated Recharts trend, PSI/KS,
 * Kamiran-Calders before/after mitigation, minimisation, and SHAP stability.
 */
import { useEffect, useState } from 'react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { monitoringApi } from '../api/client'
import { AppShell } from '../components/AppShell'
import { PrototypeDisclaimer } from '../components/PrototypeDisclaimer'
import type { DriftReport, MonitoringAlertItem, MonitoringSummary } from '../types'

function statusBadgeClass(status: string) {
  if (status === 'ALERT' || status === 'OPEN') return 'bg-rose-950 text-rose-300 border border-rose-700/60'
  if (status === 'WARN' || status === 'INVESTIGATING' || status === 'REMEDIATION_REQUIRED')
    return 'bg-amber-950 text-amber-300 border border-amber-700/60'
  if (status === 'OK' || status === 'RESOLVED') return 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
  return 'bg-[#131C58] text-[#B2B5CA] border border-[#1B268E]'
}

export default function Monitoring() {
  const [summary, setSummary] = useState<MonitoringSummary | null>(null)
  const [alerts, setAlerts] = useState<MonitoringAlertItem[]>([])
  const [alertNotes, setAlertNotes] = useState<Record<string, string>>({})
  const [simResult, setSimResult] = useState<DriftReport | null>(null)
  const [scenario, setScenario] = useState<'macro_stress' | 'income_drop'>('macro_stress')
  const [loading, setLoading] = useState(true)
  const [simulating, setSimulating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function loadAll() {
    setLoading(true)
    try {
      const [sRes, aRes] = await Promise.all([monitoringApi.getSummary(), monitoringApi.listAlerts()])
      setSummary(sRes.data)
      setAlerts(aRes.data.alerts ?? [])
    } catch {
      setError('Failed to load monitoring metrics.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  async function handleSimulate() {
    setSimulating(true)
    setError(null)
    try {
      const r = await monitoringApi.simulateDrift(scenario)
      setSimResult(r.data)
      const aRes = await monitoringApi.listAlerts()
      setAlerts(aRes.data.alerts ?? [])
    } catch {
      setError('Failed to run drift simulation.')
    } finally {
      setSimulating(false)
    }
  }

  async function handleResolveAlert(id: string, status: 'INVESTIGATING' | 'RESOLVED' | 'REMEDIATION_REQUIRED') {
    const notes = (alertNotes[id] ?? '').trim()
    if (notes.length < 5) {
      setError('Please enter reviewer findings (min 5 chars).')
      return
    }
    setError(null)
    try {
      await monitoringApi.resolveAlert(id, status, notes)
      await loadAll()
    } catch {
      setError('Failed to update monitoring alert.')
    }
  }

  const activeDrift = simResult ?? summary?.drift ?? null
  const exp = summary?.experiments
  const fairness = summary?.fairness_report as Record<string, any> | null | undefined
  const chrono = exp?.chronological_batches_simulated ?? []

  return (
    <AppShell
      title="Model Drift, Fairness & Experiments"
      subtitle="Live PSI/KS monitoring, chronological drift simulation, persisted alerts & fairness mitigation"
    >
      <div className="space-y-6">
        <PrototypeDisclaimer />

        <div className="flex flex-wrap justify-between items-center gap-3">
          <div className="text-xs text-[#B2B5CA]">
            Live Apps: <strong className="text-[#F5F6FC]">{summary?.live_portfolio.total_applications ?? 0}</strong> ·
            Scored: <strong className="text-[#F5F6FC]">{summary?.live_portfolio.scored_applications ?? 0}</strong> ·
            Open Alerts: <strong className="text-rose-300">{summary?.live_portfolio.open_alerts ?? 0}</strong>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value as 'macro_stress' | 'income_drop')}
              className="border border-[#1B268E]/70 bg-[#0B102B] text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
            >
              <option value="macro_stress">Sim: Macro Credit Stress (+75% loan, -28% income)</option>
              <option value="income_drop">Sim: Borrower Income Shock (-40% income)</option>
            </select>
            <button
              type="button"
              disabled={simulating}
              onClick={handleSimulate}
              className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-4 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              {simulating ? 'Simulating…' : 'Run & Persist Drift Simulation (SIMULATED)'}
            </button>
            {simResult && (
              <button
                type="button"
                onClick={() => setSimResult(null)}
                className="border border-[#1B268E] bg-[#131C58]/50 text-[#F5F6FC] px-3 py-2 rounded-xl text-xs font-semibold"
              >
                Reset to Live
              </button>
            )}
          </div>
        </div>

        {loading && <p className="text-sm text-[#B2B5CA]">Loading monitoring diagnostics…</p>}
        {error && <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 p-3 text-xs text-rose-200">{error}</div>}

        {/* Chronological Month 1-4 Trajectory */}
        {chrono.length > 0 && (
          <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h2 className="text-sm font-bold text-[#F5F6FC]">
                Chronological Deployment Simulation (Month 1–4 · SIMULATED Batches)
              </h2>
              <span className="text-[11px] text-amber-300 bg-amber-950/50 border border-amber-700/50 px-2.5 py-0.5 rounded-full">
                Labelled SIMULATED (L13)
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chrono}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1B268E" opacity={0.35} />
                  <XAxis dataKey="window" tick={{ fill: '#B2B5CA', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#B2B5CA', fontSize: 11 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#0B102B', borderColor: '#1B268E', color: '#F5F6FC', fontSize: 12 }} />
                  <Line type="monotone" dataKey="score_psi" name="Score PSI" stroke="#3B5BFD" strokeWidth={2.5} dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="credit_psi" name="Credit PSI" stroke="#F59E0B" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {/* Active PSI/KS Feature Table */}
        {activeDrift && (
          <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-[#F5F6FC]">
                    {activeDrift.simulated ? 'Deployment Drift Simulation (SIMULATED)' : 'Live Covariate & Score Drift'}
                  </h2>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${statusBadgeClass(activeDrift.overall_status)}`}>
                    {activeDrift.overall_status}
                  </span>
                </div>
                <p className="text-xs text-[#646BA2] mt-0.5">
                  Baseline rows: {activeDrift.n_baseline_rows} · Current rows: {activeDrift.n_current_rows} · PSI ≥ 0.10 (WARN), ≥ 0.25 (ALERT)
                </p>
              </div>
            </div>

            {activeDrift.simulated && activeDrift.disclaimer && (
              <div className="rounded-xl bg-amber-950/40 border border-amber-700/50 px-3.5 py-2 text-xs text-amber-200 font-medium">
                {activeDrift.disclaimer}
              </div>
            )}

            {activeDrift.alerts.length > 0 && (
              <div className="space-y-1.5">
                {activeDrift.alerts.map((a) => (
                  <div
                    key={`${a.metric}-${a.severity}`}
                    className={`rounded-xl px-3 py-2 text-xs font-medium ${statusBadgeClass(a.severity)}`}
                  >
                    <strong>[{a.severity}]</strong> {a.message}
                  </div>
                ))}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1B268E]/50 text-[#646BA2] uppercase text-[10px]">
                    <th className="py-2 pr-3">Feature</th>
                    <th className="py-2 px-3">Baseline Mean</th>
                    <th className="py-2 px-3">Current Mean</th>
                    <th className="py-2 px-3">PSI</th>
                    <th className="py-2 px-3">KS p-value</th>
                    <th className="py-2 pl-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B268E]/25">
                  {activeDrift.features.map((f) => (
                    <tr key={f.feature}>
                      <td className="py-2 pr-3 font-mono font-semibold text-[#F5F6FC]">{f.feature}</td>
                      <td className="py-2 px-3 text-[#B2B5CA]">{f.baseline_mean?.toLocaleString() ?? '—'}</td>
                      <td className="py-2 px-3 text-[#B2B5CA]">{f.current_mean?.toLocaleString() ?? '—'}</td>
                      <td className="py-2 px-3 font-mono">{f.psi}</td>
                      <td className="py-2 px-3 font-mono">{f.ks_p_value}</td>
                      <td className="py-2 pl-3">
                        <span className={`px-2 py-0.5 rounded font-semibold ${statusBadgeClass(f.status)}`}>
                          {f.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Persisted Monitoring Alerts Lifecycle */}
        <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#F5F6FC]">
            Persisted Monitoring Alert Ledger ({alerts.length})
          </h2>
          {alerts.length === 0 ? (
            <p className="text-xs text-[#646BA2]">
              No persisted drift alerts yet. Run a controlled simulation above to generate and investigate an alert.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
              {alerts.map((al) => (
                <div key={al.id} className="rounded-xl bg-[#050610]/70 border border-[#1B268E]/40 p-3.5 text-xs space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${statusBadgeClass(al.severity)}`}>
                        {al.severity}
                      </span>
                      <span className="font-mono font-semibold text-[#F5F6FC]">{al.metric_name}</span>
                      <span className="text-[#646BA2]">{al.batch_label}</span>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeClass(al.status)}`}>
                      {al.status}
                    </span>
                  </div>
                  <p className="text-[#B2B5CA]">{al.message}</p>
                  {al.reviewer_notes && (
                    <p className="text-emerald-300">Reviewer notes: {al.reviewer_notes}</p>
                  )}
                  {(al.status === 'OPEN' || al.status === 'INVESTIGATING') && (
                    <div className="pt-2 border-t border-[#1B268E]/30 space-y-2">
                      <input
                        type="text"
                        placeholder="Investigation findings (min 5 chars)…"
                        value={alertNotes[al.id] ?? ''}
                        onChange={(e) => setAlertNotes((p) => ({ ...p, [al.id]: e.target.value }))}
                        className="w-full bg-[#0B102B] border border-[#1B268E]/60 text-[#F5F6FC] rounded-lg px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleResolveAlert(al.id, 'INVESTIGATING')}
                          className="bg-amber-700 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                        >
                          Mark Investigating
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveAlert(al.id, 'RESOLVED')}
                          className="bg-emerald-700 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                        >
                          Resolve Alert
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveAlert(al.id, 'REMEDIATION_REQUIRED')}
                          className="bg-rose-800 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                        >
                          Flag Remediation Needed
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Fairness Before vs After + Minimisation + Stability */}
        {exp?.fairness_mitigation && (
          <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">
              Before vs. After Fairness Mitigation (Test n={exp.dataset?.n_test?.toLocaleString() ?? '61,503'})
            </h2>
            <p className="text-xs text-[#646BA2]">{exp.fairness_mitigation.method}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1B268E]/50 text-[#646BA2] uppercase text-[10px]">
                    <th className="py-2 pr-3">Configuration</th>
                    <th className="py-2 px-3">ROC-AUC</th>
                    <th className="py-2 px-3">PR-AUC</th>
                    <th className="py-2 px-3">Gender DI (F/M)</th>
                    <th className="py-2 px-3">FPR Gap</th>
                    <th className="py-2 px-3">FNR Gap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B268E]/25">
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-[#F5F6FC]">Before Mitigation (Operational 27)</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.roc_auc}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.pr_auc}</td>
                    <td className="py-2 px-3 font-mono text-rose-300 font-bold">
                      {exp.fairness_mitigation.before.disparate_impact_M_F}
                    </td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.fpr_gap}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.fnr_gap}</td>
                  </tr>
                  <tr className="bg-emerald-950/25">
                    <td className="py-2 pr-3 font-semibold text-emerald-300">After Mitigation (Kamiran-Calders Reweighting)</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.roc_auc}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.pr_auc}</td>
                    <td className="py-2 px-3 font-mono text-emerald-300 font-bold">
                      {exp.fairness_mitigation.after.disparate_impact_M_F}
                    </td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.fpr_gap}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.fnr_gap}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {fairness?.proxy_leakage && (
              <p className="text-xs text-amber-200 bg-amber-950/35 border border-amber-700/40 rounded-xl px-3 py-2">
                <strong>Proxy Leakage Screening:</strong> Operational fields alone predict{' '}
                {Object.entries(fairness.proxy_leakage)
                  .map(([k, v]: [string, any]) => `${k} AUC=${v?.cv_roc_auc ?? v?.auc ?? 'N/A'}`)
                  .join(' · ')}
                .
              </p>
            )}
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {exp?.data_minimisation && (
            <section className="lg:col-span-2 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#F5F6FC]">Data Minimisation Trade-off</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#1B268E]/50 text-[#646BA2] uppercase text-[10px]">
                      <th className="py-2 pr-3">Model Variant</th>
                      <th className="py-2 px-3">Fields</th>
                      <th className="py-2 px-3">ROC-AUC</th>
                      <th className="py-2 px-3">PR-AUC</th>
                      <th className="py-2 px-3">Brier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1B268E]/25">
                    {exp.data_minimisation.map((m) => (
                      <tr key={m.variant}>
                        <td className="py-2 pr-3 font-medium text-[#F5F6FC]">{m.variant}</td>
                        <td className="py-2 px-3 font-mono">{m.feature_count}</td>
                        <td className="py-2 px-3 font-mono">{m.roc_auc ?? '—'}</td>
                        <td className="py-2 px-3 font-mono">{m.pr_auc ?? '—'}</td>
                        <td className="py-2 px-3 font-mono">{m.brier_score ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {exp?.explanation_stability && (
            <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#F5F6FC]">SHAP Explanation Stability</h2>
              <p className="text-xs text-[#646BA2]">
                Evaluated on {exp.explanation_stability.n_samples} test profiles (±
                {(exp.explanation_stability.perturbation_pct * 100).toFixed(0)}% perturbation).
              </p>
              <dl className="space-y-2 text-xs border-t border-[#1B268E]/35 pt-3">
                <div className="flex justify-between">
                  <dt className="text-[#B2B5CA]">Mean Cosine Similarity</dt>
                  <dd className="font-mono font-bold text-[#3B5BFD]">
                    {exp.explanation_stability.mean_cosine_similarity ?? '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#B2B5CA]">Top-3 Factor Overlap</dt>
                  <dd className="font-mono font-bold text-emerald-300">
                    {exp.explanation_stability.mean_top3_rank_overlap !== null
                      ? `${(exp.explanation_stability.mean_top3_rank_overlap * 100).toFixed(1)}%`
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-[#B2B5CA]">Min Cosine Similarity</dt>
                  <dd className="font-mono text-[#B2B5CA]">
                    {exp.explanation_stability.min_cosine_similarity ?? '—'}
                  </dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      </div>
    </AppShell>
  )
}
