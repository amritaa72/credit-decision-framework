/**
 * Login page — HDFC-inspired split banking portal (login + applicant-only self-reg).
 */
import { useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { authApi } from '../api/client'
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
    <div className="min-h-screen flex flex-col bg-[#F4F6F9]">
      <div className="h-1.5 bg-[#ED1C24]" />
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-4xl bg-white rounded-xl shadow-lg border border-slate-200 overflow-hidden grid md:grid-cols-12">
          {/* Left brand panel */}
          <div className="md:col-span-5 bg-[#004C8F] text-white p-8 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <svg width="34" height="34" viewBox="0 0 28 28" aria-hidden="true">
                  <rect width="28" height="28" rx="4" fill="#ED1C24" />
                  <rect x="6" y="6" width="6" height="6" fill="#FFFFFF" />
                  <rect x="16" y="6" width="6" height="6" fill="#FFFFFF" />
                  <rect x="6" y="16" width="6" height="6" fill="#FFFFFF" />
                  <rect x="16" y="16" width="6" height="6" fill="#004C8F" />
                </svg>
                <div>
                  <h1 className="text-lg font-bold leading-tight">Credit Decision Framework</h1>
                  <p className="text-xs text-blue-100">Retail Credit &amp; Underwriting Portal</p>
                </div>
              </div>

              <div className="pt-4 space-y-3 text-sm text-blue-50">
                <div className="border-l-2 border-[#ED1C24] pl-3">
                  <p className="font-semibold text-white">Immutable Applications</p>
                  <p className="text-xs text-blue-100/90">Every submission and decision is preserved as a tamper-evident audit record.</p>
                </div>
                <div className="border-l-2 border-blue-300/60 pl-3">
                  <p className="font-semibold text-white">Explainable Risk Estimates</p>
                  <p className="text-xs text-blue-100/90">Calibrated ML estimates paired with SHAP attributions for officers.</p>
                </div>
                <div className="border-l-2 border-blue-300/60 pl-3">
                  <p className="font-semibold text-white">Two-Step Human Review</p>
                  <p className="text-xs text-blue-100/90">Officers record an independent assessment before viewing model outputs.</p>
                </div>
              </div>
            </div>

            <p className="mt-8 text-[11px] bg-[#00386B] border border-white/15 rounded px-3 py-2 text-blue-100">
              ⚠ Prototype system — produces statistical risk estimates, not production lending decisions.
            </p>
          </div>

          {/* Right auth form */}
          <div className="md:col-span-7 p-8 flex flex-col justify-center">
            <h2 className="text-xl font-bold text-slate-900 mb-1">
              {mode === 'login' ? 'Sign in to your account' : 'Register applicant account'}
            </h2>
            <p className="text-xs text-slate-500 mb-6">
              Access your credit applications or the underwriting workbench.
            </p>

            <div className="flex border-b border-slate-200 mb-6">
              {(['login', 'register'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => { setMode(m); setError(null) }}
                  className={`flex-1 pb-2.5 text-sm font-semibold border-b-2 transition-colors ${
                    mode === m
                      ? 'border-[#004C8F] text-[#004C8F]'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {m === 'login' ? 'Log In' : 'New Applicant'}
                </button>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#004C8F] focus:border-[#004C8F]"
                  placeholder="name@example.com"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#004C8F] focus:border-[#004C8F]"
                  placeholder="••••••••••••"
                />
              </div>
              {error && (
                <div className={`rounded px-3 py-2 text-xs font-medium ${
                  error.includes('successfully')
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}>
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#004C8F] text-white py-2.5 rounded-md font-semibold text-sm hover:bg-[#00386B] disabled:opacity-50 transition-colors"
              >
                {loading ? 'Please wait…' : mode === 'login' ? 'Log In Securely' : 'Create Applicant Account'}
              </button>
            </form>

            {mode === 'register' && (
              <p className="mt-4 text-xs text-slate-500 text-center">
                Self-registration creates an applicant account only. Officers are provisioned by an administrator.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
