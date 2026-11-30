/**
 * ExplanationCard — renders hc-explain-v1 template text.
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
        <div className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
          <h3 className="text-lg font-semibold text-gray-800 mb-3">
            Your Application Assessment
          </h3>
          <pre className="whitespace-pre-wrap text-sm text-gray-700 font-mono bg-gray-50 rounded p-4 overflow-auto">
            {explanation.explanation_text}
          </pre>
          <p className="mt-3 text-xs text-gray-500">
            Template: {explanation.template_version} ·{' '}
            {explanation.created_at
              ? `Generated: ${new Date(explanation.created_at).toLocaleString()}`
              : ''}
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-orange-200 bg-orange-50 p-5">
          <h3 className="text-base font-semibold text-orange-800 mb-2">
            Explanation Not Available
          </h3>
          <p className="text-sm text-orange-700">{explanation.message}</p>
        </div>
      )}
    </div>
  )
}
