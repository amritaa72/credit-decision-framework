/** Human-readable Home Credit field labels & value formatters for officer/admin views. */

export const FIELD_LABELS: Record<string, string> = {
  NAME_CONTRACT_TYPE: 'Loan Type',
  AMT_CREDIT: 'Loan Amount Requested (₹)',
  AMT_ANNUITY: 'Monthly / Periodic Payment (₹)',
  AMT_GOODS_PRICE: 'Goods / Asset Price (₹)',
  AMT_INCOME_TOTAL: 'Declared Annual Income (₹)',
  CNT_CHILDREN: 'Dependent Children',
  CNT_FAM_MEMBERS: 'Family Members',
  FLAG_OWN_CAR: 'Owns Car',
  OWN_CAR_AGE: 'Car Age (years)',
  FLAG_OWN_REALTY: 'Owns Property',
  NAME_INCOME_TYPE: 'Income Source',
  NAME_EDUCATION_TYPE: 'Education Level',
  NAME_FAMILY_STATUS: 'Marital Status',
  NAME_HOUSING_TYPE: 'Housing Situation',
  OCCUPATION_TYPE: 'Occupation',
  ORGANIZATION_TYPE: 'Employer Sector',
  DAYS_EMPLOYED: 'Employment Duration',
  DAYS_ID_PUBLISH: 'ID Document Age',
  REGION_RATING_CLIENT: 'Region Tier (1–3)',
  FLAG_WORK_PHONE: 'Work Phone Provided',
  FLAG_PHONE: 'Personal Phone Provided',
  FLAG_EMAIL: 'Email Provided',
  REG_CITY_NOT_WORK_CITY: 'Permanent City ≠ Work City',
  LIVE_CITY_NOT_WORK_CITY: 'Living City ≠ Work City',
}

const YES_NO_INT_KEYS = new Set([
  'FLAG_WORK_PHONE',
  'FLAG_PHONE',
  'FLAG_EMAIL',
  'REG_CITY_NOT_WORK_CITY',
  'LIVE_CITY_NOT_WORK_CITY',
])

const CURRENCY_KEYS = new Set([
  'AMT_CREDIT',
  'AMT_ANNUITY',
  'AMT_GOODS_PRICE',
  'AMT_INCOME_TOTAL',
])

export function formatFieldLabel(key: string): string {
  return FIELD_LABELS[key] ?? key
}

export function formatFieldValue(key: string, val: unknown): string {
  if (val === null || val === undefined) return 'N/A'
  if (YES_NO_INT_KEYS.has(key)) return Number(val) === 1 ? 'Yes (1)' : 'No (0)'
  if (key === 'FLAG_OWN_CAR' || key === 'FLAG_OWN_REALTY') {
    return val === 'Y' ? 'Yes (Y)' : val === 'N' ? 'No (N)' : String(val)
  }
  if (CURRENCY_KEYS.has(key) && typeof val === 'number') {
    return `₹${val.toLocaleString()}`
  }
  if ((key === 'DAYS_EMPLOYED' || key === 'DAYS_ID_PUBLISH') && typeof val === 'number') {
    if (val === 0) return '0 yrs (0 days)'
    if (val < 0) return `~${(Math.abs(val) / 365).toFixed(1)} yrs (${val} days)`
    return `${val} days`
  }
  return String(val)
}
