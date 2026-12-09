/**
 * Policies page — Periodic Banking Policy Archive & Git Version Reasoning.
 * Accessible to both Credit Officers and Admins (Higher Authority).
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { adminApi, policyApi } from '../api/client'
import { AppShell } from '../components/AppShell'
import { useAuth } from '../context/AuthContext'
import type { GitCommitEntry, PeriodicPolicyRecord } from '../types'

export default function Policies() {
  const { auth } = useAuth()
  const [policies, setPolicies] = useState<PeriodicPolicyRecord[]>([])
  const [gitHistory, setGitHistory] = useState<GitCommitEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  // Admin publish form
  const [showForm, setShowForm] = useState(false)
  const [newVer, setNewVer] = useState('POL-2026.12-v4')
  const [changeReason, setChangeReason] = useState('')
  const [riskThreshold, setRiskThreshold] = useState('0.119792')
  const [maxCir, setMaxCir] = useState('4.0')
  const [maxAir, setMaxAir] = useState('0.35')
  const [minEmpDays, setMinEmpDays] = useState('180')
  const [saving, setSaving] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const r = await policyApi.listPeriodic()
      setPolicies(r.data.policies)
      setGitHistory(r.data.git_history ?? [])
    } catch {
      setError('Failed to load periodic policy archive.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function handlePublish(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    setMsg(null)
    try {
      const activeRules = policies.find((p) => p.is_active)?.rules ?? {}
      const updatedRules = {
        ...activeRules,
        risk_threshold: parseFloat(riskThreshold),
        max_credit_income_ratio: parseFloat(maxCir),
        max_annuity_income_ratio: parseFloat(maxAir),
        min_employment_days_abs: parseInt(minEmpDays, 10),
      }
      await adminApi.publishPolicy(newVer, changeReason, updatedRules, 'hc-operational-v1.0.0')
      setMsg(`Published policy ${newVer} and archived previous version.`)
      setChangeReason('')
      setShowForm(false)
      await load()
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      setError(typeof raw === 'string' ? raw : 'Could not publish policy.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppShell
      title="Periodic Banking Policy & Version Archive"
      subtitle="Chronological record of banking rules, change reasons, and linked Git commits"
    >
      <div className="max-w-5xl space-y-6">
        <div className="flex flex-wrap justify-end items-center gap-4">
          {auth?.role === 'admin' && (
            <button
              type="button"
              onClick={() => setShowForm((s) => !s)}
              className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-4 py-2 rounded-xl text-xs font-semibold hover:opacity-95"
            >
              {showForm ? 'Cancel' : '+ Publish Periodic Policy Version'}
            </button>
          )}
        </div>

        <div className="rounded-xl bg-amber-950/40 border border-amber-700/40 p-3.5 text-xs text-amber-200">
          <strong>Compliance Notice (D05 / L12):</strong> Internal operational banking policies are enforced and audited per version, but external legal certification (GDPR Art. 22, EU AI Act Annex III) requires formal legal &amp; organisational validation.
        </div>

        {error && <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 p-3 text-sm text-rose-200">{error}</div>}
        {msg && <div className="rounded-xl bg-emerald-950/60 border border-emerald-700/60 p-3 text-sm text-emerald-200">{msg}</div>}

        {showForm && auth?.role === 'admin' && (
          <form onSubmit={handlePublish} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4">
            <h2 className="text-base font-bold text-[#F5F6FC]">Publish New Periodic Policy Version</h2>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="col-span-2 sm:col-span-1">
                <label className="block text-xs font-semibold text-[#B2B5CA] mb-1">Version Tag</label>
                <input
                  type="text"
                  required
                  value={newVer}
                  onChange={(e) => setNewVer(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-2.5 py-1.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#B2B5CA] mb-1">Risk Threshold</label>
                <input
                  type="number"
                  step="0.0001"
                  required
                  value={riskThreshold}
                  onChange={(e) => setRiskThreshold(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-2.5 py-1.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#B2B5CA] mb-1">Max Credit/Inc</label>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={maxCir}
                  onChange={(e) => setMaxCir(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-2.5 py-1.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#B2B5CA] mb-1">Max Pay/Inc</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={maxAir}
                  onChange={(e) => setMaxAir(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-2.5 py-1.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#B2B5CA] mb-1">Min Emp Days</label>
                <input
                  type="number"
                  required
                  value={minEmpDays}
                  onChange={(e) => setMinEmpDays(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-2.5 py-1.5 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#B2B5CA] mb-1">
                Reasoning for Policy Change (mandatory)
              </label>
              <textarea
                required
                minLength={10}
                rows={2}
                value={changeReason}
                onChange={(e) => setChangeReason(e.target.value)}
                placeholder="Document why this periodic banking policy is changing (min 10 chars)…"
                className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-4 py-2 rounded-xl text-xs font-semibold"
            >
              {saving ? 'Publishing…' : 'Publish & Activate Policy'}
            </button>
          </form>
        )}

        {loading && <p className="text-sm text-[#B2B5CA]">Loading policy versions…</p>}

        <div className="space-y-4">
          {policies.map((p) => (
            <div key={p.policy_version} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full bg-[#0D17E7] text-white font-mono text-xs font-bold">
                    {p.policy_version}
                  </span>
                  {p.is_active ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-700/60 text-xs font-semibold">
                      ACTIVE
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] text-xs font-semibold">
                      RETIRED
                    </span>
                  )}
                  {p.linked_model_tag && (
                    <span className="text-xs font-mono text-[#B2B5CA] bg-[#050610] border border-[#1B268E]/40 px-2 py-0.5 rounded">
                      Model: {p.linked_model_tag}
                    </span>
                  )}
                  {p.git_commit && (
                    <span className="text-xs font-mono text-[#646BA2]">
                      git: {p.git_commit.slice(0, 10)}
                    </span>
                  )}
                </div>
                <span className="text-xs text-[#646BA2]">
                  Effective: {new Date(p.effective_at).toLocaleString()}
                  {p.retired_at && ` → Retired: ${new Date(p.retired_at).toLocaleString()}`}
                </span>
              </div>

              <div className="bg-[#131C58]/50 border border-[#1B268E]/50 rounded-xl p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-[#3B5BFD] mb-0.5">
                  Reasoning for Version Change
                </p>
                <p className="text-sm text-[#F5F6FC]">{p.change_reason}</p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs bg-[#050610]/70 border border-[#1B268E]/40 rounded-xl p-3 font-mono">
                {Object.entries(p.rules).map(([k, v]) => (
                  <div key={k} className="col-span-2 sm:col-span-2">
                    <span className="text-[#646BA2]">{k}: </span>
                    <span className="text-[#F5F6FC] break-all">
                      {Array.isArray(v) ? v.join(', ') : String(v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {gitHistory.length > 0 && (
          <div className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-base font-bold text-[#F5F6FC]">
              Git Code &amp; Policy Commit Trail
            </h2>
            <div className="divide-y divide-[#1B268E]/25 text-xs font-mono">
              {gitHistory.map((g) => (
                <div key={g.sha} className="py-2 flex flex-wrap justify-between gap-2">
                  <div>
                    <span className="text-[#3B5BFD] font-bold mr-2">{g.sha}</span>
                    <span className="font-sans text-[#B2B5CA]">{g.message}</span>
                  </div>
                  <span className="text-[#646BA2]">{g.date}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  )
}
