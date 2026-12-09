/**
 * Privacy & GDPR Controls Workspace — Feature necessity inventory, GDPR article mapping,
 * and Data Access / Rectification / Deletion / Retention request workflows.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Lock, ShieldAlert } from 'lucide-react'
import { privacyApi } from '../api/client'
import { AppShell } from '../components/AppShell'
import { useAuth } from '../context/AuthContext'
import type { PrivacyRequestItem } from '../types'

interface FeatureRow {
  field: string
  category: string
  purpose: string
  operational: boolean
  proxy_risk: string
  retention: string
}

interface GdprRow {
  article: string
  title: string
  implementation: string
  status: string
}

export default function Privacy() {
  const { auth } = useAuth()
  const [disclaimer, setDisclaimer] = useState('')
  const [features, setFeatures] = useState<FeatureRow[]>([])
  const [controls, setControls] = useState<GdprRow[]>([])
  const [requests, setRequests] = useState<PrivacyRequestItem[]>([])
  const [reqType, setReqType] = useState('DATA_ACCESS')
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    try {
      const [ov, rq] = await Promise.all([privacyApi.getOverview(), privacyApi.listRequests()])
      setDisclaimer(ov.data.disclaimer)
      setFeatures(ov.data.feature_inventory)
      setControls(ov.data.gdpr_controls)
      setRequests(rq.data)
    } catch {
      setError('Failed to load privacy overview.')
    }
  }

  useEffect(() => {
    load()
  }, [])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setMsg(null)
    try {
      const r = await privacyApi.submitRequest(reqType, reason)
      setMsg(r.data.policy_note ?? 'Request submitted.')
      setReason('')
      await load()
    } catch {
      setError('Could not submit privacy request.')
    }
  }

  async function handleResolve(id: string, status: string) {
    const n = (notes[id] ?? '').trim()
    if (n.length < 5) {
      setError('Please provide handler notes (min 5 chars).')
      return
    }
    setError(null)
    try {
      await privacyApi.resolveRequest(id, status, n)
      await load()
    } catch {
      setError('Could not update privacy request.')
    }
  }

  return (
    <AppShell
      title="Privacy & Data Minimisation"
      subtitle="Feature necessity inventory, scoped GDPR safeguards, and subject data requests"
    >
      <div className="space-y-6">
        {disclaimer && (
          <div className="rounded-xl border border-[#1B268E]/60 bg-[#131C58]/40 px-4 py-3 text-xs text-[#B2B5CA] flex items-center gap-2.5">
            <ShieldAlert size={16} className="text-amber-400 shrink-0" />
            <span>{disclaimer}</span>
          </div>
        )}

        {error && <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 px-4 py-3 text-xs text-rose-200">{error}</div>}
        {msg && <div className="rounded-xl bg-emerald-950/60 border border-emerald-700/60 px-4 py-3 text-xs text-emerald-200">{msg}</div>}

        {/* Submit & Track Data Rights Requests */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-5 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-4"
          >
            <h2 className="text-sm font-bold text-[#F5F6FC] flex items-center gap-2">
              <Lock size={15} className="text-[#3B5BFD]" /> Submit Data Governance Request
            </h2>
            <div>
              <label className="block text-[11px] uppercase text-[#646BA2] font-semibold mb-1">Request Type</label>
              <select
                value={reqType}
                onChange={(e) => setReqType(e.target.value)}
                className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
              >
                <option value="DATA_ACCESS">Articles 13–15 · Data Access Export</option>
                <option value="RECTIFICATION">Article 16 · Rectification Inquiry</option>
                <option value="DELETION">Erasure / Deletion Review</option>
                <option value="RETENTION_REVIEW">Article 5 · Retention Policy Review</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] uppercase text-[#646BA2] font-semibold mb-1">Details</label>
              <textarea
                required
                minLength={5}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Describe your request (note: audit/decision evidence cannot be silently erased)…"
                className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-4 py-2 rounded-xl text-xs font-semibold hover:opacity-95"
            >
              Submit Request
            </button>
          </form>

          <div className="lg:col-span-7 bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#F5F6FC]">Privacy Request Ledger ({requests.length})</h2>
            {requests.length === 0 ? (
              <p className="text-xs text-[#646BA2]">No privacy requests recorded yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {requests.map((r) => (
                  <div key={r.id} className="rounded-xl bg-[#050610]/70 border border-[#1B268E]/40 p-3 text-xs space-y-2">
                    <div className="flex flex-wrap justify-between items-center gap-2">
                      <span className="font-semibold text-[#F5F6FC]">{r.request_type} · User {r.user_ref}</span>
                      <span className="px-2 py-0.5 rounded-full bg-[#131C58] text-[#B2B5CA] font-mono text-[10px]">
                        {r.status}
                      </span>
                    </div>
                    <p className="text-[#B2B5CA]">{r.reason}</p>
                    {r.handler_notes && (
                      <p className="text-emerald-300 bg-emerald-950/40 border border-emerald-700/40 rounded px-2.5 py-1.5">
                        <strong>Governance Notes:</strong> {r.handler_notes}
                      </p>
                    )}
                    {auth?.role !== 'applicant' && (r.status === 'OPEN' || r.status === 'IN_REVIEW') && (
                      <div className="pt-2 border-t border-[#1B268E]/30 space-y-2">
                        <input
                          type="text"
                          value={notes[r.id] ?? ''}
                          onChange={(e) => setNotes((p) => ({ ...p, [r.id]: e.target.value }))}
                          placeholder="Resolution rationale (min 5 chars)…"
                          className="w-full bg-[#0B102B] border border-[#1B268E]/60 text-[#F5F6FC] rounded-lg px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleResolve(r.id, 'FULFILLED')}
                            className="bg-emerald-700 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                          >
                            Fulfil
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResolve(r.id, 'RETAINED_FOR_LEGAL_EVIDENCE')}
                            className="bg-amber-700 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                          >
                            Retain (Audit/Legal Evidence)
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResolve(r.id, 'REJECTED')}
                            className="bg-rose-800 text-white px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* GDPR Technical Controls */}
        <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#F5F6FC]">Scoped GDPR Control Mapping</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {controls.map((c) => (
              <div key={c.article} className="rounded-xl bg-[#050610]/70 border border-[#1B268E]/40 p-3.5 text-xs space-y-1">
                <div className="flex justify-between items-center gap-2">
                  <span className="font-bold text-[#F5F6FC]">{c.article} · {c.title}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    c.status === 'Technical Control Active'
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/50'
                      : 'bg-amber-950 text-amber-300 border border-amber-700/50'
                  }`}>
                    {c.status}
                  </span>
                </div>
                <p className="text-[#B2B5CA]">{c.implementation}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Feature Necessity Inventory */}
        <section className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#F5F6FC]">Feature Inventory, Necessity &amp; Proxy Classification</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1B268E]/50 text-[#646BA2] uppercase text-[10px]">
                  <th className="py-2 pr-3">Feature</th>
                  <th className="py-2 px-3">Category</th>
                  <th className="py-2 px-3">Purpose</th>
                  <th className="py-2 px-3">Model Input?</th>
                  <th className="py-2 px-3">Proxy / Sensitivity</th>
                  <th className="py-2 pl-3">Retention</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1B268E]/25">
                {features.map((f) => (
                  <tr key={f.field}>
                    <td className="py-2 pr-3 font-mono font-semibold text-[#F5F6FC]">{f.field}</td>
                    <td className="py-2 px-3 text-[#B2B5CA]">{f.category}</td>
                    <td className="py-2 px-3 text-[#B2B5CA]">{f.purpose}</td>
                    <td className="py-2 px-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        f.operational ? 'bg-emerald-950 text-emerald-300' : 'bg-rose-950 text-rose-300'
                      }`}>
                        {f.operational ? 'Operational' : 'Excluded'}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-[#B2B5CA]">{f.proxy_risk}</td>
                    <td className="py-2 pl-3 text-[#646BA2]">{f.retention}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  )
}
