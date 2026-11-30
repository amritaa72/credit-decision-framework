/**
 * Explanation page — renders hc-explain-v1 text for the applicant inside BankHeader.
 */
import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'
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
        setError(typeof msg === 'string' ? msg : 'Explanation not available yet.')
      })
  }, [id])

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-3xl mx-auto p-6 space-y-4">
        <Link to={`/applications/${id}`} className="text-sm font-medium text-[#004C8F] hover:underline">
          ← Back to Application
        </Link>
        <h1 className="text-2xl font-bold text-slate-900">Application Assessment Explanation</h1>
        {error && (
          <div className="rounded-lg bg-orange-50 border border-orange-200 p-4 text-sm text-orange-800">
            {error}
          </div>
        )}
        {!error && !exp && <p className="text-slate-500 text-sm">Loading explanation…</p>}
        {exp && <ExplanationCard explanation={exp} />}
      </main>
    </div>
  )
}
