/**
 * Explanation page — renders hc-explain-v1 text for the applicant.
 * Prototype disclaimer always present.
 */
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { ExplanationCard } from '../../components/ExplanationCard'
import type { Explanation } from '../../types'

export default function ExplanationPage() {
  const { id } = useParams<{ id: string }>()
  const [exp, setExp] = useState<Explanation | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    applicantApi.getExplanation(id)
      .then((r) => setExp(r.data))
      .catch((err) => {
        const msg =
          err?.response?.data?.detail ?? 'Explanation not available yet.'
        setError(msg)
      })
  }, [id])

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-4">
      <Link to={`/applications/${id}`} className="text-sm text-indigo-600 hover:underline">
        ← Back to Application
      </Link>
      <h1 className="text-xl font-bold text-gray-800">Application Explanation</h1>
      {error && (
        <div className="rounded bg-orange-50 border border-orange-200 p-4 text-sm text-orange-700">
          {error}
        </div>
      )}
      {!error && !exp && <p className="text-gray-500 text-sm">Loading…</p>}
      {exp && <ExplanationCard explanation={exp} />}
    </div>
  )
}
