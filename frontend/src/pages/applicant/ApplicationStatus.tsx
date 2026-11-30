/**
 * ApplicationStatus page — shows current state, version history, and amendment controls.
 */
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { StatusBadge } from '../../components/StatusBadge'
import { VersionHistoryPanel } from '../../components/VersionHistoryPanel'
import type { Application, ApplicationVersion } from '../../types'

const EXPLAINED_STATES = new Set([
  'RISK_ASSESSED', 'PENDING_HUMAN_REVIEW', 'HUMAN_REVIEW_IN_PROGRESS', 'OUTCOME_RECORDED',
])

const PROCESSING_STATES = new Set(['SUBMITTED', 'VALIDATING'])

function formatError(err: unknown, fallback: string): string {
  const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof raw === 'string') return raw
  if (Array.isArray(raw)) {
    return raw.map((e: { msg?: string; loc?: string[] }) =>
      `${e.loc?.slice(1).join('.') ?? '?'}: ${e.msg ?? 'invalid'}`).join(' | ')
  }
  return fallback
}

export default function ApplicationStatus() {
  const { id } = useParams<{ id: string }>()
  const [app, setApp] = useState<Application | null>(null)
  const [versions, setVersions] = useState<ApplicationVersion[]>([])
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // New-version amendment state
  const [editing, setEditing] = useState(false)
  const [reason, setReason] = useState('')
  const [credit, setCredit] = useState('')
  const [income, setIncome] = useState('')
  const [annuity, setAnnuity] = useState('')
  const [savingVersion, setSavingVersion] = useState(false)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load() {
      try {
        const [appRes, verRes] = await Promise.all([
          applicantApi.getApplication(id!),
          applicantApi.listVersions(id!),
        ])
        if (cancelled) return
        setApp(appRes.data)
        setVersions(verRes.data)
        setCredit(String(appRes.data.data?.AMT_CREDIT ?? ''))
        setIncome(String(appRes.data.data?.AMT_INCOME_TOTAL ?? ''))
        setAnnuity(String(appRes.data.data?.AMT_ANNUITY ?? ''))
        if (PROCESSING_STATES.has(appRes.data.status)) {
          timer = setTimeout(load, 2000)
        }
      } catch {
        if (!cancelled) setError('Application not found.')
      }
    }

    load()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [id])

  async function handleSubmit() {
    if (!id) return
    setSubmitting(true)
    try {
      const r = await applicantApi.submitApplication(id)
      setApp(r.data)
      if (PROCESSING_STATES.has(r.data.status)) {
        setTimeout(() => {
          Promise.all([applicantApi.getApplication(id), applicantApi.listVersions(id)])
            .then(([appRes, verRes]) => {
              setApp(appRes.data)
              setVersions(verRes.data)
            })
            .catch(() => {})
        }, 2000)
      }
    } catch (err: unknown) {
      setError(formatError(err, 'Could not submit application.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCreateVersion(e: FormEvent) {
    e.preventDefault()
    if (!id || !app) return
    setSavingVersion(true)
    setError(null)
    try {
      const updatedData = {
        ...app.data,
        AMT_CREDIT: parseFloat(credit),
        AMT_INCOME_TOTAL: parseFloat(income),
        AMT_ANNUITY: parseFloat(annuity),
      }
      const r = await applicantApi.createVersion(id, updatedData, reason)
      const verRes = await applicantApi.listVersions(id)
      setApp(r.data)
      setVersions(verRes.data)
      setReason('')
      setEditing(false)
    } catch (err: unknown) {
      setError(formatError(err, 'Could not create new version.'))
    } finally {
      setSavingVersion(false)
    }
  }

  if (error && !app) return <div className="p-6 text-red-600">{error}</div>
  if (!app) return <div className="p-6 text-gray-500">Loading…</div>

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-5">
      <Link to="/dashboard" className="text-sm text-indigo-600 hover:underline">← Back to Dashboard</Link>

      <div className="bg-white rounded-lg border p-5 shadow-sm">
        <div className="flex justify-between items-start">
          <div>
            <h1 className="text-lg font-bold text-gray-800 mb-1">Application Detail</h1>
            <p className="text-xs text-gray-400 font-mono break-all">{app.id}</p>
          </div>
          <StatusBadge status={app.status} />
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
          <dt className="text-gray-500">Created</dt>
          <dd className="text-gray-800">{new Date(app.created_at).toLocaleString()}</dd>
          <dt className="text-gray-500">Schema</dt>
          <dd className="text-gray-800 font-mono text-xs">{app.feature_schema_version}</dd>
          <dt className="text-gray-500">Current Version</dt>
          <dd className="text-gray-800 font-semibold">v{app.data_version}</dd>
        </dl>

        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

        <div className="mt-5 flex gap-3 flex-wrap">
          {app.status === 'DRAFT' && (
            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="bg-indigo-600 text-white px-4 py-2 rounded text-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit Application'}
            </button>
          )}
          {EXPLAINED_STATES.has(app.status) && (
            <Link
              to={`/applications/${app.id}/explanation`}
              className="bg-purple-600 text-white px-4 py-2 rounded text-sm hover:bg-purple-700"
            >
              View Explanation
            </Link>
          )}
          {app.status !== 'OUTCOME_RECORDED' && (
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="border border-gray-300 text-gray-700 px-4 py-2 rounded text-sm hover:bg-gray-50"
            >
              {editing ? 'Cancel Amendment' : `+ Amend (Create v${app.data_version + 1})`}
            </button>
          )}
        </div>

        {editing && (
          <form onSubmit={handleCreateVersion} className="mt-5 border-t pt-4 space-y-3">
            <h2 className="text-sm font-semibold text-gray-800">
              Create New Application Version (v{app.data_version + 1})
            </h2>
            <p className="text-xs text-gray-500">
              Creates a new immutable version while preserving v1–v{app.data_version} in history.
            </p>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Loan Amount (₹)</label>
                <input
                  type="number"
                  required
                  min={1000}
                  value={credit}
                  onChange={(e) => setCredit(e.target.value)}
                  className="w-full border rounded px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Annual Income (₹)</label>
                <input
                  type="number"
                  required
                  min={1}
                  value={income}
                  onChange={(e) => setIncome(e.target.value)}
                  className="w-full border rounded px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Monthly Payment (₹)</label>
                <input
                  type="number"
                  required
                  min={100}
                  value={annuity}
                  onChange={(e) => setAnnuity(e.target.value)}
                  className="w-full border rounded px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">
                Reason for new version (required)
              </label>
              <input
                type="text"
                required
                minLength={3}
                placeholder="e.g. Updated declared annual income after verification"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full border rounded px-2.5 py-1.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={savingVersion}
              className="bg-indigo-600 text-white px-4 py-1.5 rounded text-sm hover:bg-indigo-700 disabled:opacity-50"
            >
              {savingVersion ? 'Saving…' : `Save Version v${app.data_version + 1}`}
            </button>
          </form>
        )}

        {app.note && (
          <p className="mt-4 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            {app.note}
          </p>
        )}
      </div>

      {versions.length > 0 && <VersionHistoryPanel versions={versions} />}
    </div>
  )
}
