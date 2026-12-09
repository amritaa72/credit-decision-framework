/**
 * Drift, Fairness, and Experiment Monitoring Dashboard (Stage 5).
 * Accessible to officer and admin roles.
 */
import { useEffect, useState } from 'react'
import { monitoringApi } from '../api/client'
import { BankHeader } from '../components/BankHeader'
import { PrototypeDisclaimer } from '../components/PrototypeDisclaimer'
import type { DriftReport, MonitoringSummary } from '../types'

function statusBadgeClass(status: string) {
  if (status === 'ALERT') return 'bg-rose-100 text-[#ED1C24] border border-rose-200'
  if (status === 'WARN') return 'bg-amber-100 text-amber-800 border border-amber-200'
  if (status === 'OK') return 'bg-emerald-100 text-emerald-800 border border-emerald-200'
  return 'bg-slate-100 text-slate-600 border border-slate-200'
}

export default function Monitoring() {
  const [summary, setSummary] = useState<MonitoringSummary | null>(null)
  const [simResult, setSimResult] = useState<DriftReport | null>(null)
  const [scenario, setScenario] = useState<'macro_stress' | 'income_drop'>('macro_stress')
  const [loading, setLoading] = useState(true)
  const [simulating, setSimulating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    monitoringApi
      .getSummary()
      .then((r) => setSummary(r.data))
      .catch(() => setError('Failed to load monitoring metrics.'))
      .finally(() => setLoading(false))
  }, [])

  async function handleSimulate() {
    setSimulating(true)
    setError(null)
    try {
      const r = await monitoringApi.simulateDrift(scenario)
      setSimResult(r.data)
    } catch {
      setError('Failed to run drift simulation.')
    } finally {
      setSimulating(false)
    }
  }

  const activeDrift = simResult ?? summary?.drift ?? null
  const exp = summary?.experiments
  const fairness = summary?.fairness_report as Record<string, any> | null | undefined

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-6xl mx-auto p-6 space-y-6">
        <PrototypeDisclaimer />

        <div className="flex flex-wrap justify-between items-end gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              Model Drift, Fairness &amp; Governance Monitoring
            </h1>
            <p className="text-sm text-slate-500">
              Live Population Stability Index (PSI), Kolmogorov-Smirnov tests, fairness mitigation experiments, data minimisation comparison, and explanation stability.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value as 'macro_stress' | 'income_drop')}
              className="border border-slate-300 bg-white rounded-md px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="macro_stress">Sim: Macro Credit Stress (+75% loan, -28% income)</option>
              <option value="income_drop">Sim: Borrower Income Shock (-40% income)</option>
            </select>
            <button
              type="button"
              disabled={simulating}
              onClick={handleSimulate}
              className="bg-[#004C8F] text-white px-3.5 py-1.5 rounded-md text-xs font-semibold hover:bg-[#00386B] disabled:opacity-50"
            >
              {simulating ? 'Simulating…' : 'Simulate Drift (SIMULATED)'}
            </button>
            {simResult && (
              <button
                type="button"
                onClick={() => setSimResult(null)}
                className="border border-slate-300 bg-white text-slate-700 px-3 py-1.5 rounded-md text-xs font-semibold hover:bg-slate-50"
              >
                Reset to Live
              </button>
            )}
          </div>
        </div>

        {loading && <p className="text-sm text-slate-500">Loading monitoring diagnostics…</p>}
        {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">{error}</div>}

        {activeDrift && (
          <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-slate-900">
                    {activeDrift.simulated ? 'Deployment Drift Simulation (SIMULATED)' : 'Live Covariate & Score Drift'}
                  </h2>
                  <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${statusBadgeClass(activeDrift.overall_status)}`}>
                    {activeDrift.overall_status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Baseline rows: {activeDrift.n_baseline_rows} · Current rows: {activeDrift.n_current_rows} · Thresholds: PSI ≥ {activeDrift.thresholds.psi_warn} (WARN), ≥ {activeDrift.thresholds.psi_alert} (ALERT) or KS p &lt; {activeDrift.thresholds.ks_p_alert}
                </p>
              </div>
              {summary?.live_portfolio && (
                <div className="text-right text-xs text-slate-600">
                  Live Apps: <strong>{summary.live_portfolio.total_applications}</strong> · Scored:{' '}
                  <strong>{summary.live_portfolio.scored_applications}</strong>
                </div>
              )}
            </div>

            {activeDrift.simulated && activeDrift.disclaimer && (
              <div className="rounded-md bg-amber-50 border border-amber-300 px-3.5 py-2 text-xs text-amber-900 font-medium">
                {activeDrift.disclaimer}
              </div>
            )}

            {activeDrift.alerts.length > 0 && (
              <div className="space-y-1.5">
                {activeDrift.alerts.map((a) => (
                  <div
                    key={`${a.metric}-${a.severity}`}
                    className={`rounded px-3 py-2 text-xs font-medium ${statusBadgeClass(a.severity)}`}
                  >
                    <strong>[{a.severity}]</strong> {a.message}
                  </div>
                ))}
              </div>
            )}

            {activeDrift.score_drift && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs flex flex-wrap justify-between items-center gap-3">
                <div>
                  <span className="font-bold text-slate-800">Model Risk Score Drift:</span>{' '}
                  Baseline mean {(activeDrift.score_drift.baseline_mean * 100).toFixed(2)}% → Current mean{' '}
                  {(activeDrift.score_drift.current_mean * 100).toFixed(2)}%
                </div>
                <div className="flex items-center gap-3 font-mono">
                  <span>PSI={activeDrift.score_drift.psi}</span>
                  <span>KS p={activeDrift.score_drift.ks_p_value}</span>
                  <span className={`px-2 py-0.5 rounded font-bold ${statusBadgeClass(activeDrift.score_drift.status)}`}>
                    {activeDrift.score_drift.status}
                  </span>
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase">
                    <th className="py-2 pr-3">Feature</th>
                    <th className="py-2 px-3">Baseline Mean</th>
                    <th className="py-2 px-3">Current Mean</th>
                    <th className="py-2 px-3">PSI</th>
                    <th className="py-2 px-3">KS Stat</th>
                    <th className="py-2 px-3">KS p-value</th>
                    <th className="py-2 pl-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeDrift.features.map((f) => (
                    <tr key={f.feature}>
                      <td className="py-2 pr-3 font-mono font-semibold text-slate-800">{f.feature}</td>
                      <td className="py-2 px-3">{f.baseline_mean?.toLocaleString() ?? '—'}</td>
                      <td className="py-2 px-3">{f.current_mean?.toLocaleString() ?? '—'}</td>
                      <td className="py-2 px-3 font-mono">{f.psi}</td>
                      <td className="py-2 px-3 font-mono">{f.ks_stat}</td>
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

        {exp?.fairness_mitigation && (
          <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              Before vs. After Fairness Mitigation (Home Credit Test Split, n={exp.dataset?.n_test?.toLocaleString() ?? '61,503'})
            </h2>
            <p className="text-xs text-slate-500">{exp.fairness_mitigation.method}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 uppercase">
                    <th className="py-2 pr-3">Configuration</th>
                    <th className="py-2 px-3">ROC-AUC</th>
                    <th className="py-2 px-3">PR-AUC</th>
                    <th className="py-2 px-3">Gender DI (F/M)</th>
                    <th className="py-2 px-3">FPR Gap</th>
                    <th className="py-2 px-3">FNR Gap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 pr-3 font-semibold text-slate-800">Before Mitigation (Operational 27)</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.roc_auc}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.pr_auc}</td>
                    <td className="py-2 px-3 font-mono text-[#ED1C24] font-bold">
                      {exp.fairness_mitigation.before.disparate_impact_M_F}
                    </td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.fpr_gap}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.before.fnr_gap}</td>
                  </tr>
                  <tr className="bg-emerald-50/40">
                    <td className="py-2 pr-3 font-semibold text-emerald-900">After Mitigation (Kamiran-Calders Reweighting)</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.roc_auc}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.pr_auc}</td>
                    <td className="py-2 px-3 font-mono text-emerald-700 font-bold">
                      {exp.fairness_mitigation.after.disparate_impact_M_F}
                    </td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.fpr_gap}</td>
                    <td className="py-2 px-3 font-mono">{exp.fairness_mitigation.after.fnr_gap}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {fairness?.proxy_leakage && (
              <p className="text-xs text-slate-600 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                <strong>Proxy Leakage Screening:</strong> Operational fields alone still predict{' '}
                {Object.entries(fairness.proxy_leakage)
                  .map(([k, v]: [string, any]) => `${k} AUC=${v?.cv_roc_auc ?? v?.auc ?? 'N/A'}`)
                  .join(' · ')}{' '}
                — proving column removal alone does not erase correlated proxies.
              </p>
            )}
          </section>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {exp?.data_minimisation && (
            <section className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h2 className="text-base font-bold text-slate-900">
                Data Minimisation Trade-off (Full vs. Operational vs. Minimised 9-Field)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 uppercase">
                      <th className="py-2 pr-3">Model Variant</th>
                      <th className="py-2 px-3">Fields</th>
                      <th className="py-2 px-3">ROC-AUC</th>
                      <th className="py-2 px-3">PR-AUC</th>
                      <th className="py-2 px-3">Brier</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {exp.data_minimisation.map((m) => (
                      <tr key={m.variant}>
                        <td className="py-2 pr-3 font-medium text-slate-800">{m.variant}</td>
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
            <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h2 className="text-base font-bold text-slate-900">SHAP Explanation Stability</h2>
              <p className="text-xs text-slate-500">
                Evaluated on {exp.explanation_stability.n_samples} test profiles under ±
                {(exp.explanation_stability.perturbation_pct * 100).toFixed(0)}% numeric perturbation.
              </p>
              <dl className="space-y-2 text-xs border-t border-slate-100 pt-3">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Mean Cosine Similarity</dt>
                  <dd className="font-mono font-bold text-[#004C8F]">
                    {exp.explanation_stability.mean_cosine_similarity ?? '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Top-3 Factor Rank Overlap</dt>
                  <dd className="font-mono font-bold text-emerald-700">
                    {exp.explanation_stability.mean_top3_rank_overlap !== null
                      ? `${(exp.explanation_stability.mean_top3_rank_overlap * 100).toFixed(1)}%`
                      : '—'}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Min Cosine Similarity</dt>
                  <dd className="font-mono text-slate-700">
                    {exp.explanation_stability.min_cosine_similarity ?? '—'}
                  </dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      </main>
    </div>
  )
}
