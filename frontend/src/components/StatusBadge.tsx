/** Status badge for all 8 workflow states — dark-navy accessible contrast + icons/text. */
import type { ApplicationStatus } from '../types'

const STYLES: Record<ApplicationStatus, { bg: string; label: string }> = {
  DRAFT: { bg: 'bg-[#131C58]/60 text-[#B2B5CA] border border-[#646BA2]/40', label: 'Draft' },
  SUBMITTED: { bg: 'bg-blue-950/80 text-blue-300 border border-blue-700/60', label: 'Submitted' },
  VALIDATING: { bg: 'bg-indigo-950/80 text-indigo-300 border border-indigo-700/60', label: 'Validating' },
  RISK_ASSESSED: { bg: 'bg-violet-950/80 text-violet-300 border border-violet-700/60', label: 'Risk Assessed' },
  PENDING_HUMAN_REVIEW: { bg: 'bg-amber-950/70 text-amber-300 border border-amber-600/60', label: 'Pending Review' },
  PENDING_MANUAL_ASSESSMENT: { bg: 'bg-orange-950/70 text-orange-300 border border-orange-600/60', label: 'Manual Assessment' },
  HUMAN_REVIEW_IN_PROGRESS: { bg: 'bg-sky-950/80 text-sky-300 border border-sky-600/60', label: 'Under Review' },
  OUTCOME_RECORDED: { bg: 'bg-emerald-950/70 text-emerald-300 border border-emerald-600/60', label: 'Outcome Recorded' },
}

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  const s = STYLES[status] ?? { bg: 'bg-slate-800 text-slate-200 border border-slate-600', label: status }
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${s.bg}`}>
      {s.label}
    </span>
  )
}
