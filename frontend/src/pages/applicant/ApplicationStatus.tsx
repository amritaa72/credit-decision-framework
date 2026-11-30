/**
 * ApplicationStatus page — shows current state + timeline for one application.
 */
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { StatusBadge } from '../../components/StatusBadge'
import type { Application } from '../../types'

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
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function load() {
      try {
        const r = await applicantApi.getApplication(id!)
        if (cancelled) return
        setApp(r.data)
        if (PROCESSING_STATES.has(r.data.status)) {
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
        // Trigger a delayed re-fetch to reflect background scoring
        setTimeout(() => {
          applicantApi.getApplication(id).then((res) => setApp(res.data)).catch(() => {})
        }, 2000)
      }
    } catch (err: unknown) {
      setError(formatError(err, 'Could not submit application.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (error) return <div className="p-6 text-red-600">{error}</div>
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
          <dt className="text-gray-500">Version</dt>
          <dd className="text-gray-800">v{app.data_version}</dd>
        </dl>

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
        </div>

        {app.note && (
          <p className="mt-4 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
            {app.note}
          </p>
        )}
      </div>
    </div>
  )
}
