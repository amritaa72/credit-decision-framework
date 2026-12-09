/**
 * OfficerShapChart — SVG Risk Gauge + Diverging SHAP Waterfall + Structured Reasons.
 * Shown ONLY in the officer review portal AFTER independent assessment (Step B).
 */
import { useState } from 'react'
import type { ModelOutput } from '../types'
import { PolicyEvaluationCard } from './PolicyEvaluationCard'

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
  REG_CITY_NOT_WORK_CITY: 'Reg City != Work City',
  LIVE_CITY_NOT_WORK_CITY: 'Live City != Work City',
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
  const codeProv = modelOutput.code_provenance
  const rules = modelOutput.banking_rules
  const policyEval = modelOutput.policy_evaluation

  if (!pred) return null

  const probPct = Math.min(100, Math.max(0, pred.probability * 100))
  const thrPct = Math.min(100, Math.max(0, (pred.threshold_used ?? 0.5) * 100))
  const isHighRisk = pred.predicted_class === 1

  const r = 68
  const cx = 90
  const cy = 85
  const probAngle = Math.PI * (1 - probPct / 100)
  const thrAngle = Math.PI * (1 - thrPct / 100)
  const px = cx + r * Math.cos(probAngle)
  const py = cy - r * Math.sin(probAngle)
  const tx1 = cx + (r - 10) * Math.cos(thrAngle)
  const ty1 = cy - (r - 10) * Math.sin(thrAngle)
  const tx2 = cx + (r + 10) * Math.cos(thrAngle)
  const ty2 = cy - (r + 10) * Math.sin(thrAngle)

  const shapEntries = exp?.shap_values
    ? Object.entries(exp.shap_values).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    : []
  const topRiskUp = shapEntries.filter(([, v]) => v > 0).slice(0, 3)
  const topRiskDown = shapEntries.filter(([, v]) => v < 0).slice(0, 3)
  const visibleEntries = showAll ? shapEntries : shapEntries.slice(0, 12)
  const maxAbs = Math.max(0.05, ...shapEntries.map(([, v]) => Math.abs(v)))

  return (
    <div className="space-y-4">
      {/* Top Row: SVG Semi-Circle Gauge + Top Drivers */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
        <div className="md:col-span-5 rounded-xl bg-[#050610] border border-[#1B268E]/60 p-4 flex flex-col items-center justify-between">
          <div className="w-full flex justify-between items-center text-xs text-[#646BA2]">
            <span className="font-bold uppercase tracking-wide text-[#B2B5CA]">Risk Gauge</span>
            <span className="font-mono text-[#B2B5CA]">{rel?.model_type ?? 'Model'}</span>
          </div>

          <svg viewBox="0 0 180 105" className="w-52 h-32 my-1" role="img" aria-label="Risk probability gauge">
            <path
              d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
              fill="none"
              stroke="#131C58"
              strokeWidth="14"
              strokeLinecap="round"
            />
            <path
              d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${px} ${py}`}
              fill="none"
              stroke={isHighRisk ? '#F43F5E' : '#10B981'}
              strokeWidth="14"
              strokeLinecap="round"
            />
            <line x1={tx1} y1={ty1} x2={tx2} y2={ty2} stroke="#F5F6FC" strokeWidth="2.5" />
            <text x={cx} y={cy - 16} textAnchor="middle" fontSize="22" fontWeight="800" fill="#F5F6FC">
              {probPct.toFixed(1)}%
            </text>
            <text
              x={cx}
              y={cy + 2}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill={isHighRisk ? '#FB7185' : '#34D399'}
            >
              {isHighRisk ? 'HIGH RISK (>= threshold)' : 'LOWER RISK (< threshold)'}
            </text>
            <text x={20} y={102} fontSize="9" fill="#646BA2">0%</text>
            <text x={144} y={102} fontSize="9" fill="#646BA2">100%</text>
          </svg>

          <div className="w-full text-[11px] text-[#646BA2] flex justify-between border-t border-[#1B268E]/50 pt-2">
            <span>
              Threshold: <strong className="font-mono text-[#F5F6FC]">{thrPct.toFixed(2)}%</strong>
            </span>
            <span>
              Release: <strong className="font-mono text-[#F5F6FC]">{rel?.version_tag ?? '--'}</strong>
            </span>
          </div>
        </div>

        {/* Top Positive vs Negative Drivers Summary */}
        <div className="md:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-4 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-rose-300">
              Top Risk-Increasing Factors
            </h4>
            {topRiskUp.length === 0 ? (
              <p className="text-xs text-[#646BA2]">None</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {topRiskUp.map(([f, v]) => (
                  <li key={f} className="flex justify-between gap-2">
                    <span className="text-[#B2B5CA] truncate">{FIELD_LABELS[f] ?? f}</span>
                    <span className="font-mono font-bold text-rose-300">+{v.toFixed(3)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-emerald-300">
              Top Risk-Reducing Factors
            </h4>
            {topRiskDown.length === 0 ? (
              <p className="text-xs text-[#646BA2]">None</p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {topRiskDown.map(([f, v]) => (
                  <li key={f} className="flex justify-between gap-2">
                    <span className="text-[#B2B5CA] truncate">{FIELD_LABELS[f] ?? f}</span>
                    <span className="font-mono font-bold text-emerald-300">{v.toFixed(3)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {pred.out_of_domain_flag && (
            <div className="sm:col-span-2 text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              Out-of-distribution flag raised -- applicant inputs lie outside training IQRx3 bounds.
            </div>
          )}
        </div>
      </div>

      {/* SHAP Diverging Bar Graph */}
      {shapEntries.length > 0 && (
        <div className="rounded-xl bg-[#050610] border border-[#1B268E]/60 p-4 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#F5F6FC]">
                SHAP Feature Attribution Graph (log-odds)
              </h3>
              <p className="text-xs text-[#646BA2]">
                Emerald (left) reduces default risk · Rose (right) increases default risk
              </p>
            </div>
            {shapEntries.length > 12 && (
              <button
                type="button"
                onClick={() => setShowAll((s) => !s)}
                className="text-xs text-[#8A94FF] hover:underline font-semibold"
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
                    <span className="font-medium text-[#F5F6FC]">
                      {FIELD_LABELS[field] ?? field}
                    </span>
                    {rawVal !== undefined && (
                      <span className="ml-1.5 text-[#646BA2] font-mono">
                        ({String(rawVal)})
                      </span>
                    )}
                  </div>
                  <div className="col-span-5 relative h-4 bg-[#0B102B] border border-[#1B268E]/40 rounded overflow-hidden flex items-center">
                    <div className="absolute left-1/2 top-0 bottom-0 w-px bg-[#646BA2] z-10" />
                    {positive ? (
                      <div
                        className="absolute left-1/2 h-3 bg-[#F43F5E] rounded-r"
                        style={{ width: `${Math.max(1.5, pct)}%` }}
                      />
                    ) : (
                      <div
                        className="absolute right-1/2 h-3 bg-[#10B981] rounded-l"
                        style={{ width: `${Math.max(1.5, pct)}%` }}
                      />
                    )}
                  </div>
                  <div
                    className={`col-span-2 text-right font-mono font-semibold ${
                      positive ? 'text-rose-400' : 'text-emerald-400'
                    }`}
                  >
                    {positive ? `+${val.toFixed(3)}` : val.toFixed(3)}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="pt-2 border-t border-[#1B268E]/40 flex flex-wrap justify-between text-[11px] text-[#646BA2] gap-2">
            <span>
              Base value (log-odds):{' '}
              <span className="font-mono text-[#B2B5CA]">
                {exp?.base_value !== null && exp?.base_value !== undefined ? exp.base_value.toFixed(4) : '--'}
              </span>
            </span>
            <span>
              Additivity error:{' '}
              <span className="font-mono text-emerald-400 font-semibold">
                {exp?.additivity_error !== null && exp?.additivity_error !== undefined
                  ? `${exp.additivity_error.toExponential(2)} (< 1e-3 ok)`
                  : '--'}
              </span>
            </span>
          </div>
        </div>
      )}

      {/* Policy Compliance & Triggered Rejection/Flag Rules */}
      {policyEval && <PolicyEvaluationCard evaluation={policyEval} />}

      {/* Code & Banking Rules Provenance */}
      {(codeProv || rules) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {codeProv && (
            <div className="rounded-xl bg-[#050610] border border-[#1B268E]/60 p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#8A94FF]">
                Code Version Provenance
              </h4>
              {rel?.code_commit && (
                <p className="text-[11px] text-[#646BA2]">
                  Commit: <span className="font-mono text-[#F5F6FC]">{rel.code_commit.slice(0, 10)}</span>
                </p>
              )}
              <div className="space-y-1 text-xs">
                {Object.entries(codeProv).map(([k, v]) => (
                  <div key={k} className="flex flex-col">
                    <span className="text-[11px] text-[#646BA2]">{k}</span>
                    <span className="font-mono text-[11px] text-[#B2B5CA] break-all">{String(v)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {rules && (
            <div className="rounded-xl bg-[#050610] border border-[#1B268E]/60 p-4 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-[#8A94FF]">
                Banking Rules at This Version
              </h4>
              <div className="space-y-1 text-xs">
                {Object.entries(rules).map(([k, v]) => (
                  <div key={k} className="flex flex-col">
                    <span className="text-[11px] text-[#646BA2]">{k}</span>
                    <span className="font-mono text-[11px] text-[#B2B5CA] break-all">
                      {Array.isArray(v) ? v.join(', ') : String(v)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Structured Reasons Summary */}
      {exp?.explanation_ok && exp.applicant_text && (
        <div className="rounded-xl bg-[#050610] border border-[#1B268E]/60 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-[#B2B5CA] mb-2">
            Structured Risk Reasons ({exp.template_version})
          </p>
          <pre className="whitespace-pre-wrap text-xs text-[#B2B5CA] overflow-auto max-h-48">
            {exp.applicant_text}
          </pre>
        </div>
      )}
    </div>
  )
}
