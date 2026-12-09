/**
 * Login page — NeuroBank-inspired dark-navy split portal with custom vector crest.
 */
import { useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Lock, ShieldCheck, Sparkles } from 'lucide-react'
import { authApi } from '../api/client'
import { BrandLogo } from '../components/AppShell'
import { useAuth } from '../context/AuthContext'
import type { Role } from '../types'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      if (mode === 'register') {
        await authApi.register(email, password)
        setMode('login')
        setError('Registered successfully — please log in.')
      } else {
        const res = await authApi.login(email, password)
        const { access_token, role, expires_at, user_id } = res.data
        login(access_token, role as Role, user_id, expires_at)
        if (role === 'officer') navigate('/officer')
        else if (role === 'admin') navigate('/admin')
        else navigate('/dashboard')
      }
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = Array.isArray(raw)
        ? raw.map((item: { msg?: string; loc?: string[] }) =>
            `${item.loc?.slice(1).join('.') ?? 'input'}: ${item.msg ?? 'invalid'}`).join(' | ')
        : (typeof raw === 'string' ? raw : 'Request failed. Please try again.')
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#050610] text-[#F5F6FC]">
      <div className="h-1 bg-gradient-to-r from-[#0D17E7] via-[#3B5BFD] to-[#131C58]" />
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-4xl bg-[#0B102B] rounded-2xl shadow-2xl shadow-black/60 border border-[#1B268E]/50 overflow-hidden grid md:grid-cols-12">
          {/* Left dark-navy brand panel */}
          <div className="md:col-span-5 bg-gradient-to-br from-[#131C58] via-[#0B102B] to-[#050610] border-r border-[#1B268E]/40 p-8 flex flex-col justify-between">
            <div className="space-y-5">
              <div className="flex items-center gap-3">
                <BrandLogo />
                <div>
                  <h1 className="text-lg font-bold leading-tight text-[#F5F6FC]">Credit Governance</h1>
                  <p className="text-xs text-[#B2B5CA]">Explainable &amp; Auditable Lending</p>
                </div>
              </div>

              <div className="pt-3 space-y-4 text-sm">
                <div className="border-l-2 border-[#0D17E7] pl-3">
                  <p className="font-semibold text-[#F5F6FC] flex items-center gap-1.5">
                    <Lock size={14} className="text-[#3B5BFD]" /> Immutable Records
                  </p>
                  <p className="text-xs text-[#B2B5CA] mt-0.5">
                    Submissions are preserved intact; corrections require officer approval as version n+1.
                  </p>
                </div>
                <div className="border-l-2 border-[#1B268E] pl-3">
                  <p className="font-semibold text-[#F5F6FC] flex items-center gap-1.5">
                    <Sparkles size={14} className="text-[#3B5BFD]" /> Transparent XAI &amp; What-Ifs
                  </p>
                  <p className="text-xs text-[#B2B5CA] mt-0.5">
                    Calibrated risk estimates paired with SHAP attributions and actionable counterfactuals.
                  </p>
                </div>
                <div className="border-l-2 border-[#1B268E] pl-3">
                  <p className="font-semibold text-[#F5F6FC] flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-[#3B5BFD]" /> Two-Step Review &amp; Replay
                  </p>
                  <p className="text-xs text-[#B2B5CA] mt-0.5">
                    Independent officer assessment before model reveal, HMAC audit chain &amp; decision replay.
                  </p>
                </div>
              </div>
            </div>

            <p className="mt-8 text-[11px] bg-[#050610]/65 border border-[#1B268E]/60 rounded-xl px-3 py-2.5 text-[#B2B5CA]">
              ⚠ Prototype system — produces statistical risk estimates, not legally certified GDPR or lending decisions.
            </p>
          </div>

          {/* Right auth form */}
          <div className="md:col-span-7 p-8 flex flex-col justify-center">
            <h2 className="text-xl font-bold text-[#F5F6FC] mb-1">
              {mode === 'login' ? 'Sign in to your workspace' : 'Register applicant account'}
            </h2>
            <p className="text-xs text-[#B2B5CA] mb-6">
              Access the customer portal, officer underwriting workbench, or governance console.
            </p>

            <div className="flex border-b border-[#1B268E]/50 mb-6">
              {(['login', 'register'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMode(m); setError(null) }}
                  className={`flex-1 pb-2.5 text-sm font-semibold border-b-2 transition-colors ${
                    mode === m
                      ? 'border-[#0D17E7] text-[#F5F6FC]'
                      : 'border-transparent text-[#646BA2] hover:text-[#B2B5CA]'
                  }`}
                >
                  {m === 'login' ? 'Log In' : 'New Applicant'}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-[#B2B5CA] mb-1.5">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D17E7]"
                  placeholder="name@example.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-[#B2B5CA] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-[#050610] border border-[#1B268E]/70 text-[#F5F6FC] rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0D17E7]"
                  placeholder="••••••••••••"
                />
              </div>
              {error && (
                <div className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border ${
                  error.includes('successfully')
                    ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                    : 'bg-rose-950/60 text-rose-300 border-rose-700/60'
                }`}>
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white py-2.5 rounded-xl font-semibold text-sm hover:opacity-95 disabled:opacity-50 shadow-lg shadow-[#0D17E7]/25 transition-all"
              >
                {loading ? 'Please wait…' : mode === 'login' ? 'Log In Securely' : 'Create Applicant Account'}
              </button>
            </form>

            {mode === 'register' && (
              <p className="mt-4 text-xs text-[#646BA2] text-center">
                Self-registration creates an applicant account only. Officers and auditors are provisioned by an administrator.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
