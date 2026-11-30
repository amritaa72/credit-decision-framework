/**
 * PrototypeDisclaimer — must appear on every prediction-related UI component.
 *
 * "PROTOTYPE SYSTEM — This is a risk estimate, not a lending decision.
 *  TARGET indicates historical payment difficulties in training data."
 */
export function PrototypeDisclaimer() {
  return (
    <div className="rounded-md bg-amber-50 border border-amber-300 p-3 text-sm text-amber-800">
      <span className="font-semibold">⚠ PROTOTYPE SYSTEM</span> — This is a risk estimate,
      not a lending decision. TARGET indicates historical payment difficulties in training data.
      This output must be reviewed by a qualified human officer before any decision is made.
    </div>
  )
}
