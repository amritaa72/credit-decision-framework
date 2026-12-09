/**
 * ExplanationCard — renders hc-explain-v1 template text in dark-navy card.
 * Never exposes raw SHAP values to the applicant view.
 * Always includes PrototypeDisclaimer.
 */
import type { Explanation } from '../types'
import { PrototypeDisclaimer } from './PrototypeDisclaimer'

export function ExplanationCard({ explanation }: { explanation: Explanation }) {
  return (
    <div className="space-y-4">
      <PrototypeDisclaimer />
      {explanation.explanation_available ? (
        <div className="rounded-2xl border border-[#1B268E]/50 bg-[#0B102B] p-5 shadow-sm">
          <h3 className="text-base font-bold text-[#F5F6FC] mb-3">
            Your Application Assessment
          </h3>
          <pre className="whitespace-pre-wrap text-xs sm:text-sm text-[#F5F6FC] font-mono bg-[#050610] border border-[#1B268E]/40 rounded-xl p-4 overflow-auto">
            {explanation.explanation_text}
          </pre>
          <p className="mt-3 text-xs text-[#646BA2]">
            Template: {explanation.template_version} ·{' '}
            {explanation.created_at
              ? `Generated: ${new Date(explanation.created_at).toLocaleString()}`
              : ''}
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-amber-600/40 bg-amber-950/40 p-5">
          <h3 className="text-base font-semibold text-amber-200 mb-2">
            Explanation Not Available
          </h3>
          <p className="text-sm text-amber-100/90">{explanation.message}</p>
        </div>
      )}
    </div>
  )
}
