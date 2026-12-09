/**
 * Model Registry, Model Cards, 4-Model Benchmark, Global Importance & Proxy Ablation Console.
 */
import { useEffect, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Cpu, FileText } from 'lucide-react'
import { adminApi, monitoringApi } from '../api/client'
import { AppShell } from '../components/AppShell'
import type { ModelReleaseCardSummary, MonitoringSummary } from '../types'

export default function ModelRegistry() {
  const [models, setModels] = useState<ModelReleaseCardSummary[]>([])
  const [card, setCard] = useState<Record<string, any> | null>(null)
  const [summary, setSummary] = useState<MonitoringSummary | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([adminApi.listModels(), monitoringApi.getSummary()])
      .then(([mRes, sRes]) => {
        setModels(mRes.data)
        setSummary(sRes.data)
        const approved = mRes.data.find((m: ModelReleaseCardSummary) => m.approval_status === 'APPROVED') ?? mRes.data[0]
        if (approved) {
          adminApi.getModelCard(approved.id).then((cr) => setCard(cr.data)).catch(() => {})
        }
      })
      .catch(() => setError('Failed to load model registry and research benchmarks.'))
  }, [])

  const comp4 = summary?.experiments?.model_comparison_4 ?? []
  const proxyAbl = summary?.experiments?.proxy_ablation ?? []
  const globalImp = summary?.experiments?.global_feature_importance ?? []

  return (
    <AppShell
      title="Model Registry, Cards & ML Experiments"
      subtitle="Registered releases, SHA-256 provenance, 4-model comparison, global importance & proxy ablation"
    >
      <div className="space-y-6">
        {error && <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 px-4 py-3 text-xs text-rose-200">{error}</div>}

        {/* Registered Model Releases */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC] flex items-center gap-2">
              <Cpu size={15} className="text-[#3B5BFD]" /> Registered Model Versions ({models.length})
            </h2>
            <div className="space-y-2.5">
              {models.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => adminApi.getModelCard(m.id).then((r) => setCard(r.data)).catch(() => {})}
                  className={`w-full text-left rounded-xl border p-3.5 text-xs transition-all ${
                    card?.model_id === m.id
                      ? 'bg-[#131C58]/80 border-[#0D17E7]'
                      : 'bg-[#050610]/70 border-[#1B268E]/40 hover:border-[#3B5BFD]'
                  }`}
                >
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-mono font-bold text-[#F5F6FC]">{m.version_tag}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      m.approval_status === 'APPROVED'
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
                        : 'bg-slate-800 text-slate-300'
                    }`}>
                      {m.approval_status}
                    </span>
                  </div>
                  <p className="text-[#B2B5CA] mt-1">{m.model_type} · {m.feature_schema_version}</p>
                  <p className="font-mono text-[10px] text-[#646BA2] truncate mt-1">
                    SHA-256: {m.artefact_sha256}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4">
            {card ? (
              <>
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <h2 className="text-sm font-bold text-[#F5F6FC] flex items-center gap-2">
                    <FileText size={15} className="text-[#3B5BFD]" /> Model Card · {card.version_tag}
                  </h2>
                  <span className="font-mono text-[11px] text-[#646BA2]">{card.model_type}</span>
                </div>
                <p className="text-xs text-[#B2B5CA]">{card.intended_use}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-[#050610]/70 border border-[#1B268E]/40 p-3 space-y-1">
                    <p className="text-[10px] uppercase text-[#646BA2] font-bold">Lineage &amp; Explainability</p>
                    <p className="text-[#B2B5CA]">Dataset: {card.dataset}</p>
                    <p className="text-[#B2B5CA]">Schema: {card.feature_schema_version} / {card.preprocessing_version}</p>
                    <p className="text-[#B2B5CA]">XAI: {card.explainability_method}</p>
                  </div>
                  <div className="rounded-xl bg-[#050610]/70 border border-[#1B268E]/40 p-3 space-y-1.5">
                    <p className="text-[10px] uppercase text-[#646BA2] font-bold">Technical Control Scorecard</p>
                    {(card.regulatory_controls ?? []).map((rc: { control: string; result: string }) => (
                      <div key={rc.control} className="flex justify-between items-center text-[11px]">
                        <span className="text-[#B2B5CA]">{rc.control}</span>
                        <span className={`px-1.5 py-0.5 rounded font-semibold ${
                          rc.result === 'Pass'
                            ? 'bg-emerald-950 text-emerald-300'
                            : 'bg-amber-950 text-amber-300'
                        }`}>
                          {rc.result}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <ul className="text-[11px] text-[#646BA2] list-disc pl-4 space-y-1">
                  {(card.limitations ?? []).map((l: string) => <li key={l}>{l}</li>)}
                </ul>
              </>
            ) : (
              <p className="text-xs text-[#646BA2]">Select a model release to view its structured model card.</p>
            )}
          </div>
        </section>

        {/* 4-Model Benchmark & Global Importance Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">4-Model Comparison (Home Credit Test n=61,503)</h2>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={comp4}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1B268E" opacity={0.3} />
                  <XAxis dataKey="model" tick={{ fill: '#B2B5CA', fontSize: 10 }} tickFormatter={(v) => String(v).split(' ')[0]} />
                  <YAxis domain={[0, 1]} tick={{ fill: '#B2B5CA', fontSize: 10 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#0B102B', borderColor: '#1B268E', color: '#F5F6FC', fontSize: 12 }} />
                  <Bar dataKey="roc_auc" name="ROC-AUC" fill="#3B5BFD" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="pr_auc" name="PR-AUC" fill="#10B981" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="recall" name="Default Recall" fill="#F59E0B" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] text-left">
                <thead>
                  <tr className="border-b border-[#1B268E]/50 text-[#646BA2]">
                    <th className="py-1.5 pr-2">Model</th>
                    <th className="py-1.5 px-2">ROC-AUC</th>
                    <th className="py-1.5 px-2">PR-AUC</th>
                    <th className="py-1.5 px-2">Recall</th>
                    <th className="py-1.5 pl-2">Brier</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B268E]/25">
                  {comp4.map((m) => (
                    <tr key={m.model}>
                      <td className="py-1.5 pr-2 font-semibold text-[#F5F6FC]">{m.model}</td>
                      <td className="py-1.5 px-2 font-mono">{m.roc_auc}</td>
                      <td className="py-1.5 px-2 font-mono">{m.pr_auc}</td>
                      <td className="py-1.5 px-2 font-mono">{m.recall}</td>
                      <td className="py-1.5 pl-2 font-mono">{m.brier_score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">Global Feature Importance (Top-12 Operational Fields)</h2>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={globalImp} layout="vertical" margin={{ left: 30 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1B268E" opacity={0.3} />
                  <XAxis type="number" tick={{ fill: '#B2B5CA', fontSize: 10 }} />
                  <YAxis type="category" dataKey="field" width={140} tick={{ fill: '#B2B5CA', fontSize: 10 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#0B102B', borderColor: '#1B268E', color: '#F5F6FC', fontSize: 12 }} />
                  <Bar dataKey="importance" name="Importance" fill="#0D17E7" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>

        {/* Proxy Ablation Matrix */}
        {proxyAbl.length > 0 && (
          <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">
              Proxy Feature Ablation Investigation (Original vs. Drop Location vs. Drop Employment vs. Minimised)
            </h2>
            <p className="text-xs text-[#646BA2]">
              A proxy flag is an investigation signal, not proof of discrimination. Compare predictive utility against Gender DI and FPR parity.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#1B268E]/50 text-[#646BA2] uppercase text-[10px]">
                    <th className="py-2 pr-3">Experiment</th>
                    <th className="py-2 px-3">Fields</th>
                    <th className="py-2 px-3">ROC-AUC</th>
                    <th className="py-2 px-3">PR-AUC</th>
                    <th className="py-2 px-3">Gender DI Ratio</th>
                    <th className="py-2 pl-3">FPR Gap</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1B268E]/25">
                  {proxyAbl.map((p) => (
                    <tr key={p.experiment}>
                      <td className="py-2 pr-3 font-semibold text-[#F5F6FC]">{p.experiment}</td>
                      <td className="py-2 px-3 font-mono">{p.feature_count}</td>
                      <td className="py-2 px-3 font-mono">{p.roc_auc}</td>
                      <td className="py-2 px-3 font-mono">{p.pr_auc}</td>
                      <td className={`py-2 px-3 font-mono font-bold ${p.disparate_impact_M_F >= 0.78 ? 'text-emerald-300' : 'text-amber-300'}`}>
                        {p.disparate_impact_M_F}
                      </td>
                      <td className="py-2 pl-3 font-mono">{p.fpr_gap}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AppShell>
  )
}
