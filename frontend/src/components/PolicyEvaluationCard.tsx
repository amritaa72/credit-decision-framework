/**
 * PolicyEvaluationCard — displays operational banking policy checks in dark-navy card.
 */
import type { PolicyEvaluation } from '../types'

export function PolicyEvaluationCard({ evaluation }: { evaluation: PolicyEvaluation }) {
  const hasFlags = evaluation.triggered_count > 0

  return (
    <div className="rounded-2xl bg-[#0B102B] border border-[#1B268E]/50 p-5 space-y-3">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-[#3B5BFD]">
            Banking Policy Compliance Evaluation ({evaluation.policy_version})
          </h4>
          <p className="text-[11px] text-[#B2B5CA]">
            {hasFlags
              ? `${evaluation.triggered_count} policy rule(s) triggered flag/rejection conditions`
              : 'All operational banking policy checks passed'}
          </p>
        </div>
        <span
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
            hasFlags
              ? 'bg-rose-950 text-rose-300 border border-rose-700/60'
              : 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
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
              className={`rounded-xl border px-3 py-2.5 text-xs ${
                triggered
                  ? 'bg-rose-950/35 border-rose-700/50'
                  : 'bg-[#050610]/70 border-[#1B268E]/40'
              }`}
            >
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold text-[10px] ${
                      triggered ? 'bg-rose-600 text-white' : 'bg-emerald-700 text-white'
                    }`}
                  >
                    {chk.status}
                  </span>
                  <span className="font-mono text-[11px] text-[#646BA2]">{chk.rule_id}</span>
                  <span className="font-semibold text-[#F5F6FC]">{chk.title}</span>
                </div>
                <span className="font-mono text-[11px] text-[#B2B5CA]">
                  Actual: <strong className="text-[#F5F6FC]">{chk.actual_value}</strong> · Limit: {chk.policy_limit}
                </span>
              </div>
              <p className="text-[#B2B5CA] mt-1">{chk.explanation}</p>
            </div>
          )
        })}
      </div>

      <p className="text-[11px] text-amber-200 bg-amber-950/35 border border-amber-600/40 rounded-lg px-3 py-2">
        {evaluation.compliance_disclaimer}
      </p>
    </div>
  )
}
