/**
 * Apply page — HC operational application form with layman-friendly labels.
 *
 * All fields map cleanly to the 24 applicant-suppliable fields in ml/schemas/operational_v1.json.
 * Protected attributes (CODE_GENDER, DAYS_BIRTH) and EXT_SOURCE are excluded (D01, D02).
 * Binary flags display Yes/No while submitting schema-compliant values (1/0 or Y/N).
 * Years employed / ID age convert automatically to negative days expected by the model.
 */
import { useEffect, useState, useId } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { applicantApi } from '../../api/client'
import { AppShell } from '../../components/AppShell'
import type { Application } from '../../types'

type SelectOption = { value: string; label: string }

type FieldConfig = {
  name: string
  label: string
  type: 'number' | 'select' | 'years_to_neg_days'
  options?: SelectOption[]
  min?: number
  max?: number
  step?: number
  hint?: string
}

function orgLabel(raw: string): string {
  if (raw === 'XNA') return 'Not Applicable / Unemployed (XNA)'
  if (raw === 'Business Entity Type 1') return 'Private Company — Small (Business Entity Type 1)'
  if (raw === 'Business Entity Type 2') return 'Private Company — Medium (Business Entity Type 2)'
  if (raw === 'Business Entity Type 3') return 'Private Company — Corporate (Business Entity Type 3)'
  if (raw.startsWith('Industry: type ')) return `Manufacturing / Industry (${raw.replace('Industry: ', '')})`
  if (raw.startsWith('Trade: type ')) return `Retail / Wholesale Trade (${raw.replace('Trade: ', '')})`
  if (raw.startsWith('Transport: type ')) return `Transport & Logistics (${raw.replace('Transport: ', '')})`
  return raw
}

const ORG_RAW_OPTIONS = [
  'Business Entity Type 3', 'School', 'Government', 'Religion', 'Other', 'Medicine',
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
  'Trade: type 4', 'Telecom', 'Industry: type 8', 'Realtor', 'Industry: type 6', 'XNA',
]

const YES_NO_INT: SelectOption[] = [
  { value: '1', label: 'Yes' },
  { value: '0', label: 'No' },
]

const YES_NO_YN: SelectOption[] = [
  { value: 'Y', label: 'Yes' },
  { value: 'N', label: 'No' },
]

const toOpts = (arr: string[]): SelectOption[] => arr.map((v) => ({ value: v, label: v }))

const FIELDS: FieldConfig[] = [
  {
    name: 'NAME_CONTRACT_TYPE',
    label: 'Loan Type',
    type: 'select',
    options: toOpts(['Cash loans', 'Revolving loans']),
  },
  {
    name: 'AMT_CREDIT',
    label: 'Loan Amount Requested (₹)',
    type: 'number',
    min: 1000,
    step: 1,
    hint: 'Total credit amount you are applying for.',
  },
  {
    name: 'AMT_ANNUITY',
    label: 'Monthly / Periodic Loan Payment (₹)',
    type: 'number',
    min: 100,
    step: 1,
  },
  {
    name: 'AMT_GOODS_PRICE',
    label: 'Price of Goods Being Financed (₹)',
    type: 'number',
    min: 0,
    step: 1,
    hint: 'For consumer loans, the price of the item; enter 0 or loan amount for cash loans.',
  },
  {
    name: 'AMT_INCOME_TOTAL',
    label: 'Declared Annual Income (₹)',
    type: 'number',
    min: 1,
    step: 1,
  },
  {
    name: 'CNT_CHILDREN',
    label: 'Number of Dependent Children',
    type: 'number',
    min: 0,
    max: 20,
    step: 1,
  },
  {
    name: 'CNT_FAM_MEMBERS',
    label: 'Total Family Members (including yourself)',
    type: 'number',
    min: 1,
    max: 20,
    step: 1,
  },
  {
    name: 'FLAG_OWN_CAR',
    label: 'Do you own a car?',
    type: 'select',
    options: YES_NO_YN,
  },
  {
    name: 'OWN_CAR_AGE',
    label: 'Car Age (years, enter 0 if no car)',
    type: 'number',
    min: 0,
    max: 100,
    step: 0.5,
  },
  {
    name: 'FLAG_OWN_REALTY',
    label: 'Do you own a house or property?',
    type: 'select',
    options: YES_NO_YN,
  },
  {
    name: 'NAME_INCOME_TYPE',
    label: 'Primary Income Source',
    type: 'select',
    options: toOpts([
      'Working', 'Commercial associate', 'Pensioner', 'State servant',
      'Unemployed', 'Student', 'Businessman', 'Maternity leave',
    ]),
  },
  {
    name: 'NAME_EDUCATION_TYPE',
    label: 'Highest Education Level',
    type: 'select',
    options: toOpts([
      'Secondary / secondary special', 'Higher education',
      'Incomplete higher', 'Lower secondary', 'Academic degree',
    ]),
  },
  {
    name: 'NAME_FAMILY_STATUS',
    label: 'Marital / Family Status',
    type: 'select',
    options: toOpts(['Married', 'Single / not married', 'Civil marriage', 'Separated', 'Widow']),
  },
  {
    name: 'NAME_HOUSING_TYPE',
    label: 'Current Housing Situation',
    type: 'select',
    options: toOpts([
      'House / apartment', 'With parents', 'Municipal apartment',
      'Rented apartment', 'Office apartment', 'Co-op apartment',
    ]),
  },
  {
    name: 'OCCUPATION_TYPE',
    label: 'Occupation / Job Role',
    type: 'select',
    options: toOpts([
      'Laborers', 'Sales staff', 'Core staff', 'Managers', 'Drivers', 'High skill tech staff',
      'Accountants', 'Medicine staff', 'Security staff', 'Cooking staff', 'Cleaning staff',
      'Private service staff', 'Low-skill Laborers', 'Waiters/barmen staff', 'Secretaries',
      'Realty agents', 'HR staff', 'IT staff',
    ]),
  },
  {
    name: 'ORGANIZATION_TYPE',
    label: 'Employer Organisation Sector',
    type: 'select',
    options: ORG_RAW_OPTIONS.map((raw) => ({ value: raw, label: orgLabel(raw) })),
    hint: 'Note: In the Kaggle Home Credit dataset, specific industry/trade/transport sub-sectors are anonymized as numbered types (e.g. Type 1–13).',
  },
  {
    name: 'DAYS_EMPLOYED',
    label: 'Years in Current Employment (approx.)',
    type: 'years_to_neg_days',
    min: 0,
    max: 60,
    step: 0.5,
    hint: 'Approximate years worked at current job (enter 0 if currently unemployed/retired). Automatically converted to negative days for the model.',
  },
  {
    name: 'DAYS_ID_PUBLISH',
    label: 'Years Since Your Loan ID Document Was Issued / Renewed (approx.)',
    type: 'years_to_neg_days',
    min: 0,
    max: 60,
    step: 0.5,
    hint: 'Refers to the identity document submitted with this loan (e.g., National ID, Passport, or Driver’s Licence). Enter approximate years since it was issued/updated.',
  },
  {
    name: 'REGION_RATING_CLIENT',
    label: 'Residential Region Tier',
    type: 'select',
    options: [
      { value: '1', label: '1 — Major Metro / Tier-1 Region' },
      { value: '2', label: '2 — Standard City / Tier-2 Region' },
      { value: '3', label: '3 — Smaller Town / Rural Region' },
    ],
  },
  {
    name: 'FLAG_WORK_PHONE',
    label: 'Did you provide a work phone number?',
    type: 'select',
    options: YES_NO_INT,
  },
  {
    name: 'FLAG_PHONE',
    label: 'Did you provide a home/personal phone number?',
    type: 'select',
    options: YES_NO_INT,
  },
  {
    name: 'FLAG_EMAIL',
    label: 'Did you provide an email address?',
    type: 'select',
    options: YES_NO_INT,
  },
  {
    name: 'REG_CITY_NOT_WORK_CITY',
    label: 'Is your permanent/registered address in a different city from your workplace?',
    type: 'select',
    options: YES_NO_INT,
    hint: 'Select Yes if your permanent city and working city are different; No if they are the same city.',
  },
  {
    name: 'LIVE_CITY_NOT_WORK_CITY',
    label: 'Is your current living address in a different city from your workplace?',
    type: 'select',
    options: YES_NO_INT,
    hint: 'Select Yes if you live in a different city from where you work; No if they are the same city.',
  },
]

const INT_FIELDS = new Set([
  'FLAG_WORK_PHONE', 'FLAG_PHONE', 'FLAG_EMAIL',
  'REG_CITY_NOT_WORK_CITY', 'LIVE_CITY_NOT_WORK_CITY',
  'REGION_RATING_CLIENT',
])

export default function Apply() {
  const navigate = useNavigate()
  const uid = useId()
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [priorAppsCount, setPriorAppsCount] = useState(0)
  const [priorLoansCount, setPriorLoansCount] = useState(0)

  useEffect(() => {
    applicantApi.listApplications()
      .then((r) => {
        const list = (r.data ?? []) as Application[]
        setPriorAppsCount(list.length)
        const approved = list.filter((a) => a.outcome?.decision === 'APPROVED').length
        setPriorLoansCount(approved)
      })
      .catch(() => {})
  }, [])

  function validate(): boolean {
    const errs: Record<string, string> = {}
    for (const f of FIELDS) {
      const v = values[f.name]
      if (v === undefined || v === '') {
        errs[f.name] = 'Required'
      } else if (f.type === 'number' || f.type === 'years_to_neg_days') {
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

  async function submitForm(submitImmediately: boolean) {
    if (!validate()) return
    setLoading(true)
    setSubmitError(null)

    const payload: Record<string, unknown> = {}
    for (const f of FIELDS) {
      const v = values[f.name]
      if (f.type === 'years_to_neg_days') {
        const yrs = parseFloat(v)
        payload[f.name] = yrs <= 0 ? 0 : -Math.round(yrs * 365)
      } else if (f.type === 'number' || INT_FIELDS.has(f.name)) {
        payload[f.name] = parseFloat(v)
      } else {
        payload[f.name] = v
      }
    }

    try {
      const r = await applicantApi.createApplication(payload, `apply-${uid}-${Date.now()}`)
      if (submitImmediately) {
        await applicantApi.submitApplication(r.data.id)
      }
      navigate(`/applications/${r.data.id}`)
    } catch (err: unknown) {
      const raw = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = Array.isArray(raw)
        ? raw.map((item: { msg?: string; loc?: string[] }) =>
            `${item.loc?.slice(1).join('.') ?? '?'}: ${item.msg ?? 'invalid'}`).join(' | ')
        : (typeof raw === 'string' ? raw : 'Submission failed. Please check your answers and try again.')
      setSubmitError(msg)
    } finally {
      setLoading(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    await submitForm(true)
  }

  return (
    <AppShell
      title="New Credit Application"
      subtitle="Home Credit operational schema (operational-v1) — protected attributes excluded"
    >
      <div className="max-w-4xl space-y-6">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <Link to="/dashboard" className="text-xs font-semibold text-[#3B5BFD] hover:underline">
            ← Back to My Applications
          </Link>
          <span className="px-2.5 py-1 rounded-full bg-[#131C58] border border-[#1B268E] text-[#B2B5CA] text-xs font-mono">
            operational-v1
          </span>
        </div>

        <div className="rounded-xl bg-amber-950/40 border border-amber-600/40 p-3.5 text-xs text-amber-200">
          <strong>⚠ Prototype system</strong> — Do not submit real personal data.
          All fields correspond to the Home Credit operational feature schema (v1).
          Protected attributes (gender, age) are never collected.
        </div>

        {(priorAppsCount > 0 || priorLoansCount > 0) && (
          <div className="rounded-xl bg-[#131C58]/60 border border-[#0D17E7]/60 p-3.5 text-xs text-[#F5F6FC]">
            <strong>Returning Borrower Notice:</strong>{' '}
            {priorLoansCount > 0
              ? `You currently hold ${priorLoansCount} approved loan(s) across ${priorAppsCount} prior application(s). `
              : `You have ${priorAppsCount} prior application(s) on record. `}
            Applying here creates a separate loan application under a new ID and records your prior loan history.
          </div>
        )}

        <form onSubmit={handleSubmit} className="bg-[#0B102B] rounded-2xl border border-[#1B268E]/50 p-6 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {FIELDS.map((f) => {
              const val = values[f.name] ?? ''
              const convertedDays =
                f.type === 'years_to_neg_days' && val !== '' && !isNaN(parseFloat(val))
                  ? parseFloat(val) <= 0
                    ? 0
                    : -Math.round(parseFloat(val) * 365)
                  : null

              return (
                <div key={f.name}>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-[#B2B5CA] mb-1.5" htmlFor={`${uid}-${f.name}`}>
                    {f.label}
                  </label>
                  {f.type === 'select' ? (
                    <select
                      id={`${uid}-${f.name}`}
                      value={val}
                      onChange={(e) => set(f.name, e.target.value)}
                      className="w-full border border-[#1B268E]/70 rounded-xl px-3 py-2 text-sm bg-[#050610] text-[#F5F6FC] focus:outline-none focus:ring-2 focus:ring-[#0D17E7]"
                    >
                      <option value="">Select…</option>
                      {f.options!.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`${uid}-${f.name}`}
                      type="number"
                      step={f.step}
                      min={f.min}
                      max={f.max}
                      value={val}
                      onChange={(e) => set(f.name, e.target.value)}
                      className="w-full border border-[#1B268E]/70 rounded-xl px-3 py-2 text-sm bg-[#050610] text-[#F5F6FC] focus:outline-none focus:ring-2 focus:ring-[#0D17E7]"
                    />
                  )}
                  {convertedDays !== null && (
                    <p className="text-[11px] text-[#3B5BFD] font-mono mt-1">
                      Model input: {convertedDays} days
                    </p>
                  )}
                  {f.hint && <p className="text-xs text-[#646BA2] mt-1">{f.hint}</p>}
                  {errors[f.name] && (
                    <p className="text-xs text-rose-400 mt-1 font-medium">{errors[f.name]}</p>
                  )}
                </div>
              )
            })}
          </div>

          {submitError && (
            <div className="rounded-xl bg-rose-950/60 border border-rose-700/60 p-3 text-sm text-rose-200">
              {submitError}
            </div>
          )}

          <div className="pt-4 border-t border-[#1B268E]/40 flex flex-wrap justify-end gap-3">
            <button
              type="button"
              disabled={loading}
              onClick={() => submitForm(false)}
              className="border border-[#1B268E] bg-[#131C58]/50 text-[#F5F6FC] px-5 py-2.5 rounded-xl font-semibold text-sm hover:bg-[#131C58] disabled:opacity-50 transition-colors"
            >
              Save as Draft
            </button>
            <button
              type="submit"
              disabled={loading}
              className="bg-gradient-to-r from-[#0D17E7] to-[#1B268E] text-white px-6 py-2.5 rounded-xl font-semibold text-sm hover:opacity-95 disabled:opacity-50 transition-all shadow-lg shadow-[#0D17E7]/25"
            >
              {loading ? 'Submitting…' : 'Submit Application Now →'}
            </button>
          </div>
        </form>
      </div>
    </AppShell>
  )
}
