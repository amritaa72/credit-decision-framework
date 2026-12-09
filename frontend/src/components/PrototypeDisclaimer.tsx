/**
 * PrototypeDisclaimer — embedded on prediction, monitoring, and review surfaces (D04).
 */
export function PrototypeDisclaimer() {
  return (
    <div
      role="note"
      className="rounded-xl border border-amber-500/35 bg-amber-950/35 px-4 py-2.5 text-xs text-amber-200"
    >
      <strong className="font-semibold text-amber-100">⚠ PROTOTYPE SYSTEM:</strong>{' '}
      This system produces statistical risk estimates, not lending determinations or legal compliance certifications.
      Every final outcome requires human officer review.
    </div>
  )
}
