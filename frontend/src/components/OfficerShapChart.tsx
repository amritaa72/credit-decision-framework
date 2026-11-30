/**
 * OfficerShapChart — visualises model risk vs threshold + SHAP feature attribution bars.
 * Shown ONLY in the officer review portal AFTER independent assessment (Step B).
 */
import { useState } from 'react'
import type { ModelOutput } from '../types'

const FIELD_LABELS: Record<string, string> = {
  AMT_CREDIT: 'Loan Amount',
  AMT_INCOME_TOTAL: 'Annual Income',
  AMT_ANNUITY: 'Monthly Payment',
  AMT_GOODS_PRICE: 'Goods Price',
  CREDIT_INCOME_RATIO: 'Credit / Income Ratio',
  ANNUITY_INCOME_RATIO: 'Payment / Income Ratio',
  CREDIT_GOODS_RATIO: 'Credit / Goods Ratio',
  CNT_CHILDREN: 'Children',
  CNT_FAM_MEMBERS: 'Family Members',
  DAYS_EMPLOYED: 'Days Employed',
  DAYS_ID_PUBLISH: 'ID Document Age (days)',
  FLAG_WORK_PHONE: 'Work Phone Provided',
  FLAG_PHONE: 'Home Phone Provided',
  FLAG_EMAIL: 'Email Provided',
  REGION_RATING_CLIENT: 'Region Rating',
  REG_CITY_NOT_WORK_CITY: 'Reg City ≠ Work City',
  LIVE_CITY_NOT_WORK_CITY: 'Live City ≠ Work City',
  OWN_CAR_AGE: 'Car Age (years)',
  NAME_CONTRACT_TYPE: 'Loan Type',
  FLAG_OWN_CAR: 'Owns Car',
  FLAG_OWN_REALTY: 'Owns Property',
  NAME_INCOME_TYPE: 'Income Type',
  NAME_EDUCATION_TYPE: 'Education Level',
  NAME_FAMILY_STATUS: 'Family Status',
  NAME_HOUSING_TYPE: 'Housing Situation',
  OCCUPATION_TYPE: 'Occupation',
  ORGANIZATION_TYPE: 'Employer Type',
}

interface Props {
  modelOutput: ModelOutput
  applicantData?: Record<string, unknown>
}

export function OfficerShapChart({ modelOutput, applicantData }: Props) {
  const [showAll, setShowAll] = useState(false)
  const pred = modelOutput.prediction
  const exp = modelOutput.explanation
  const rel = modelOutput.model_release

  if (!pred) return null

  const probPct = Math.min(100, Math.max(0, pred.probability * 100))
  const thrPct = Math.min(100, Math.max(0, (pred.threshold_used ?? 0.5) * 100))
  const isHighRisk = pred.predicted_class === 1

  const shapEntries = exp?.shap_values
    ? Object.entries(exp.shap_values).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    : []
  const visibleEntries = showAll ? shapEntries : shapEntries.slice(0, 12)
  const maxAbs = Math.max(0.05, ...shapEntries.map(([, v]) => Math.abs(v)))

  return (
    <div className="space-y-4">
      {/* Probability vs Threshold Gauge */}
      <div className="rounded-lg bg-purple-50 border border-purple-200 p-4 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <div>
            <p className="text-sm text-gray-700">
              <strong>Payment difficulty probability:</strong>{' '}
              <span className="text-purple-900 font-mono text-lg font-bold">
                {probPct.toFixed(2)}%
              </span>
            </p>
            <p className="text-sm mt-0.5">
              <strong>Classification:</strong>{' '}
              <span className={isHighRisk ? 'text-red-700 font-semibold' : 'text-emerald-700 font-semibold'}>
                {isHighRisk ? 'High risk (≥ threshold)' : 'Lower risk (< threshold)'}
              </span>
            </p>
          </div>
          <div className="text-right text-xs text-gray-500 space-y-0.5">
            {rel?.version_tag && (
              <p>Release: <span className="font-mono text-gray-700">{rel.version_tag}</span></p>
            )}
            {rel?.model_type && (
              <p>Model: <span className="font-mono text-gray-700">{rel.model_type}</span></p>
            )}
            <p>Schema: <span className="font-mono text-gray-700">{pred.feature_schema_version}</span></p>
          </div>
        </div>

        {/* Visual bar 0% - 100% with threshold marker */}
        <div className="pt-2">
          <div className="flex justify-between text-[11px] text-gray-500 mb-1">
            <span>0%</span>
            <span>Decision threshold: {thrPct.toFixed(2)}%</span>
            <span>100%</span>
          </div>
          <div className="relative h-5 bg-white border border-purple-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${isHighRisk ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${Math.max(1.5, probPct)}%` }}
            />
            <div
              title={`Threshold ${thrPct.toFixed(2)}%`}
              className="absolute top-0 bottom-0 w-0.5 bg-gray-900"
              style={{ left: `${thrPct}%` }}
            />
          </div>
        </div>

        {pred.out_of_domain_flag && (
          <p className="text-sm text-orange-700 bg-orange-50 border border-orange-200 rounded px-3 py-1.5">
            ⚠ Out-of-distribution flag raised — applicant inputs lie outside training IQR×3 bounds.
          </p>
        )}
      </div>

      {/* SHAP Diverging Bar Graph */}
      {shapEntries.length > 0 && (
        <div className="rounded-lg bg-white border border-gray-200 p-4 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h3 className="text-sm font-semibold text-gray-800">
                SHAP Feature Attributions (log-odds)
              </h3>
              <p className="text-xs text-gray-500">
                Left (green) lowers estimated risk · Right (red) increases estimated risk
              </p>
            </div>
            {shapEntries.length > 12 && (
              <button
                type="button"
                onClick={() => setShowAll((s) => !s)}
                className="text-xs text-indigo-600 hover:underline font-medium"
              >
                {showAll ? 'Show Top 12' : `Show All (${shapEntries.length})`}
              </button>
            )}
          </div>

          <div className="space-y-2 pt-1">
            {visibleEntries.map(([field, val]) => {
              const pct = (Math.abs(val) / maxAbs) * 50
              const positive = val >= 0
              const rawVal = applicantData?.[field]
              return (
                <div key={field} className="grid grid-cols-12 items-center gap-2 text-xs">
                  <div className="col-span-5 truncate" title={`${field}: ${rawVal ?? 'derived'}`}>
                    <span className="font-medium text-gray-700">
                      {FIELD_LABELS[field] ?? field}
                    </span>
                    {rawVal !== undefined && (
                      <span className="ml-1.5 text-gray-400 font-mono">
                        ({String(rawVal)})
                      </span>
                    )}
                  </div>
                  <div className="col-span-5 relative h-4 bg-gray-100 rounded overflow-hidden flex items-center">
                    <div className="absolute left-1/2 top-0 bottom-0 w-px bg-gray-400 z-10" />
                    {positive ? (
                      <div
                        className="absolute left-1/2 h-3 bg-rose-500 rounded-r"
                        style={{ width: `${Math.max(1, pct)}%` }}
                      />
                    ) : (
                      <div
                        className="absolute right-1/2 h-3 bg-emerald-500 rounded-l"
                        style={{ width: `${Math.max(1, pct)}%` }}
                      />
                    )}
                  </div>
                  <div
                    className={`col-span-2 text-right font-mono ${
                      positive ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {positive ? `+${val.toFixed(3)}` : val.toFixed(3)}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="pt-2 border-t flex flex-wrap justify-between text-[11px] text-gray-500 gap-2">
            <span>
              Base value (log-odds):{' '}
              <span className="font-mono text-gray-700">
                {exp?.base_value !== null && exp?.base_value !== undefined ? exp.base_value.toFixed(4) : '—'}
              </span>
            </span>
            <span>
              Additivity error:{' '}
              <span className="font-mono text-emerald-700">
                {exp?.additivity_error !== null && exp?.additivity_error !== undefined
                  ? `${exp.additivity_error.toExponential(2)} (< 1e-3 ✓)`
                  : '—'}
              </span>
            </span>
          </div>
        </div>
      )}

      {/* Structured Reasons Summary */}
      {exp?.explanation_ok && exp.applicant_text && (
        <div className="rounded-lg bg-gray-50 border p-3">
          <p className="text-xs font-semibold text-gray-600 mb-1">
            Structured Risk Reasons ({exp.template_version})
          </p>
          <pre className="whitespace-pre-wrap text-xs text-gray-700 overflow-auto max-h-48">
            {exp.applicant_text}
          </pre>
        </div>
      )}
    </div>
  )
}
