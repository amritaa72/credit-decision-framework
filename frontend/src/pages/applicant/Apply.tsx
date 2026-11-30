/**
 * Apply page — HC operational application form.
 *
 * Fields match the 27-field operational schema (ml/schemas/operational_v1.json).
 * Protected attributes (CODE_GENDER, DAYS_BIRTH) and EXT_SOURCE are intentionally
 * excluded (D01, D02). Derived fields (CREDIT_INCOME_RATIO etc.) are computed
 * server-side; raw inputs are submitted.
 *
 * Client-side validation provides UX feedback only — backend enforces the schema.
 */
import { useState, useId } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { BankHeader } from '../../components/BankHeader'

type FieldConfig = {
  name: string
  label: string
  type: 'number' | 'select' | 'radio'
  options?: string[]
  min?: number
  max?: number
  step?: number
  hint?: string
}

const FIELDS: FieldConfig[] = [
  { name: 'NAME_CONTRACT_TYPE', label: 'Loan Type', type: 'select',
    options: ['Cash loans', 'Revolving loans'] },
  { name: 'AMT_CREDIT', label: 'Loan Amount Requested (₹)', type: 'number', min: 1000, step: 1,
    hint: 'Total credit amount requested.' },
  { name: 'AMT_ANNUITY', label: 'Monthly Payment (₹)', type: 'number', min: 100, step: 1 },
  { name: 'AMT_GOODS_PRICE', label: 'Goods Price (₹)', type: 'number', min: 0, step: 1 },
  { name: 'AMT_INCOME_TOTAL', label: 'Annual Income (₹)', type: 'number', min: 1, step: 1 },
  { name: 'CNT_CHILDREN', label: 'Number of Children', type: 'number', min: 0, max: 20, step: 1 },
  { name: 'CNT_FAM_MEMBERS', label: 'Family Members', type: 'number', min: 1, max: 20, step: 1 },
  { name: 'FLAG_OWN_CAR', label: 'Own a Car?', type: 'select', options: ['Y', 'N'] },
  { name: 'FLAG_OWN_REALTY', label: 'Own Property?', type: 'select', options: ['Y', 'N'] },
  { name: 'NAME_INCOME_TYPE', label: 'Income Type', type: 'select',
    options: ['Working', 'Commercial associate', 'Pensioner', 'State servant', 'Unemployed', 'Student', 'Businessman', 'Maternity leave'] },
  { name: 'NAME_EDUCATION_TYPE', label: 'Education Level', type: 'select',
    options: ['Secondary / secondary special', 'Higher education', 'Incomplete higher', 'Lower secondary', 'Academic degree'] },
  { name: 'NAME_FAMILY_STATUS', label: 'Family Status', type: 'select',
    options: ['Married', 'Single / not married', 'Civil marriage', 'Separated', 'Widow'] },
  { name: 'NAME_HOUSING_TYPE', label: 'Housing Situation', type: 'select',
    options: ['House / apartment', 'With parents', 'Municipal apartment', 'Rented apartment', 'Office apartment', 'Co-op apartment'] },
  { name: 'OCCUPATION_TYPE', label: 'Occupation', type: 'select',
    options: ['Laborers', 'Sales staff', 'Core staff', 'Managers', 'Drivers', 'High skill tech staff',
              'Accountants', 'Medicine staff', 'Security staff', 'Cooking staff', 'Cleaning staff',
              'Private service staff', 'Low-skill Laborers', 'Waiters/barmen staff', 'Secretaries',
              'Realty agents', 'HR staff', 'IT staff', 'Unknown'] },
  { name: 'ORGANIZATION_TYPE', label: 'Employer Organisation Type', type: 'select',
    options: ['Business Entity Type 3', 'School', 'Government', 'Religion', 'Other', 'Medicine',
              'Business Entity Type 2', 'Self-employed', 'Transport: type 2', 'Construction',
              'Housing', 'Kindergarten', 'Trade: type 7', 'Industry: type 11', 'Military',
              'Services', 'Security Ministries', 'Transport: type 4', 'Industry: type 1', 'Emergency',
              'Security', 'Trade: type 2', 'University', 'Transport: type 3', 'Police',
              'Business Entity Type 1', 'Postal', 'Industry: type 4', 'Agriculture',
              'Restaurant', 'Culture', 'Hotel', 'Industry: type 7', 'Trade: type 3',
              'Industry: type 3', 'Bank', 'Industry: type 9', 'Insurance', 'Trade: type 6',
              'Industry: type 2', 'Transport: type 1', 'Industry: type 12', 'Mobile',
              'Trade: type 1', 'Industry: type 5', 'Industry: type 10', 'Legal Services',
              'Advertising', 'Trade: type 5', 'Cleaning', 'Industry: type 13',
              'Trade: type 4', 'Telecom', 'Industry: type 8', 'Realtor', 'Industry: type 6', 'XNA'] },
  { name: 'REGION_RATING_CLIENT', label: 'Region Rating (1–3)', type: 'number', min: 1, max: 3, step: 1 },
  { name: 'FLAG_WORK_PHONE', label: 'Work Phone Provided?', type: 'select', options: ['1', '0'] },
  { name: 'FLAG_PHONE', label: 'Home Phone Provided?', type: 'select', options: ['1', '0'] },
  { name: 'FLAG_EMAIL', label: 'Email Provided?', type: 'select', options: ['1', '0'] },
  { name: 'DAYS_EMPLOYED', label: 'Days Employed (negative = past, 0 = never employed)',
    type: 'number', max: 0, hint: 'Enter a negative number, e.g. -1825 ≈ 5 years. Enter 0 if never employed/pensioner.', step: 1 },
  { name: 'DAYS_ID_PUBLISH', label: 'Days Since ID Document Issued (negative)',
    type: 'number', max: 0, hint: 'Negative number of days since ID was issued, e.g. -1500.', step: 1 },
  { name: 'REG_CITY_NOT_WORK_CITY', label: 'Registration city ≠ work city?', type: 'select', options: ['1', '0'] },
  { name: 'LIVE_CITY_NOT_WORK_CITY', label: 'Living city ≠ work city?', type: 'select', options: ['1', '0'] },
  { name: 'OWN_CAR_AGE', label: 'Car Age (years, 0 if no car)', type: 'number', min: 0, max: 100, step: 0.5 },
]

export default function Apply() {
  const navigate = useNavigate()
  const uid = useId()
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  function validate(): boolean {
    const errs: Record<string, string> = {}
    for (const f of FIELDS) {
      const v = values[f.name]
      if (v === undefined || v === '') {
        errs[f.name] = 'Required'
      } else if (f.type === 'number') {
        const n = parseFloat(v)
        if (isNaN(n)) errs[f.name] = 'Must be a number'
        else if (f.min !== undefined && n < f.min) errs[f.name] = `Min ${f.min}`
        else if (f.max !== undefined && n > f.max) errs[f.name] = `Max ${f.max}`
      }
    }
    setErrors(errs)
    return Object.keys(errs).length === 0
  }

  function set(name: string, value: string) {
    setValues((v) => ({ ...v, [name]: value }))
    setErrors((e) => ({ ...e, [name]: '' }))
  }

  // Fields the backend schema expects as integers (Literal[0,1] or Literal[1,2,3])
  const INT_FIELDS = new Set([
    'FLAG_WORK_PHONE', 'FLAG_PHONE', 'FLAG_EMAIL',
    'REG_CITY_NOT_WORK_CITY', 'LIVE_CITY_NOT_WORK_CITY',
    'REGION_RATING_CLIENT',
  ])

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!validate()) return
    setLoading(true)
    setSubmitError(null)
    // Convert numeric fields; select fields that are really integers must also be cast
    const payload: Record<string, unknown> = {}
    for (const f of FIELDS) {
      const v = values[f.name]
      if (f.type === 'number' || INT_FIELDS.has(f.name)) {
        payload[f.name] = parseFloat(v)
      } else {
        payload[f.name] = v
      }
    }
    try {
      const r = await applicantApi.createApplication(payload, `apply-${uid}-${Date.now()}`)
      navigate(`/applications/${r.data.id}`)
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = Array.isArray(raw)
        ? raw.map((e: { msg?: string; loc?: string[] }) =>
            `${e.loc?.slice(1).join('.') ?? '?'}: ${e.msg ?? 'invalid'}`).join(' | ')
        : (typeof raw === 'string' ? raw : 'Submission failed. Please check your answers and try again.')
      setSubmitError(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F6F9]">
      <BankHeader />
      <main className="max-w-4xl mx-auto p-6 space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <Link to="/dashboard" className="text-sm font-medium text-[#004C8F] hover:underline">
              ← Back to My Applications
            </Link>
            <h1 className="text-2xl font-bold text-slate-900 mt-1">New Credit Application</h1>
          </div>
          <span className="px-2.5 py-1 rounded bg-blue-50 border border-blue-200 text-[#004C8F] text-xs font-mono">
            operational-v1
          </span>
        </div>

        <div className="rounded-md bg-amber-50 border border-amber-300 p-3 text-sm text-amber-900">
          <strong>⚠ Prototype system</strong> — Do not submit real personal data.
          All fields correspond to the operational feature schema (v1).
          Protected attributes (gender, age) are not collected.
        </div>

        <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {FIELDS.map((f) => (
              <div key={f.name}>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1" htmlFor={`${uid}-${f.name}`}>
                  {f.label}
                </label>
                {f.type === 'select' ? (
                  <select
                    id={`${uid}-${f.name}`}
                    value={values[f.name] ?? ''}
                    onChange={(e) => set(f.name, e.target.value)}
                    className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#004C8F] focus:border-[#004C8F]"
                  >
                    <option value="">Select…</option>
                    {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : (
                  <input
                    id={`${uid}-${f.name}`}
                    type="number"
                    step={f.step}
                    min={f.min}
                    max={f.max}
                    value={values[f.name] ?? ''}
                    onChange={(e) => set(f.name, e.target.value)}
                    className="w-full border border-slate-300 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#004C8F] focus:border-[#004C8F]"
                  />
                )}
                {f.hint && <p className="text-xs text-slate-400 mt-1">{f.hint}</p>}
                {errors[f.name] && (
                  <p className="text-xs text-red-600 mt-1 font-medium">{errors[f.name]}</p>
                )}
              </div>
            ))}
          </div>

          {submitError && (
            <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-700">
              {submitError}
            </div>
          )}

          <div className="pt-4 border-t border-slate-200 flex justify-end">
            <button
              type="submit"
              disabled={loading}
              className="bg-[#004C8F] text-white px-6 py-2.5 rounded-md font-semibold text-sm hover:bg-[#00386B] disabled:opacity-50 transition-colors"
            >
              {loading ? 'Saving Draft…' : 'Save Draft & Continue →'}
            </button>
          </div>
        </form>
      </main>
    </div>
  )
}
