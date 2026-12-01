/**
 * PolicyEvaluationCard — displays exact operational banking policy checks and
 * highlights which policy rule(s) triggered a risk flag or rejection.
 */
import type { PolicyEvaluation } from '../types'

export function PolicyEvaluationCard({ evaluation }: { evaluation: PolicyEvaluation }) {
  const hasFlags = evaluation.triggered_count > 0

  return (
    <div className="rounded-xl bg-white border border-slate-200 p-4 space-y-3">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-[#004C8F]">
            Banking Policy Compliance Evaluation ({evaluation.policy_version})
          </h4>
          <p className="text-[11px] text-slate-500">
            {hasFlags
              ? `${evaluation.triggered_count} policy rule(s) triggered flag/rejection conditions`
              : 'All operational banking policy checks passed'}
          </p>
        </div>
        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
            hasFlags ? 'bg-rose-100 text-[#ED1C24]' : 'bg-emerald-100 text-emerald-800'
          }`}
        >
          {evaluation.overall_status}
        </span>
      </div>

      <div className="space-y-1.5">
        {evaluation.checks.map((chk) => {
          const triggered = chk.status === 'TRIGGERED'
          return (
            <div
              key={chk.rule_id}
              className={`rounded-lg border px-3 py-2 text-xs ${
                triggered
                  ? 'bg-rose-50/80 border-rose-200'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                      triggered ? 'bg-[#ED1C24] text-white' : 'bg-emerald-600 text-white'
                    }`}
                  >
                    {chk.status}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{chk.rule_id}</span>
                  <span className="font-semibold text-slate-800">{chk.title}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-700">
                  Actual: <strong>{chk.actual_value}</strong> · Limit: {chk.policy_limit}
                </span>
              </div>
              <p className="text-slate-600 mt-1">{chk.explanation}</p>
            </div>
          )
        })}
      </div>

      <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
        {evaluation.compliance_disclaimer}
      </p>
    </div>
  )
}
