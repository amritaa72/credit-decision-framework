/**
 * StatusBadge — colour-coded chip for the 8 application states.
 */
import type { ApplicationStatus } from '../types'

const COLOURS: Record<ApplicationStatus, string> = {
  DRAFT:                    'bg-gray-100 text-gray-700',
  SUBMITTED:                'bg-blue-100 text-blue-700',
  VALIDATING:               'bg-yellow-100 text-yellow-700',
  RISK_ASSESSED:            'bg-purple-100 text-purple-700',
  PENDING_HUMAN_REVIEW:     'bg-orange-100 text-orange-700',
  PENDING_MANUAL_ASSESSMENT:'bg-red-100 text-red-700',
  HUMAN_REVIEW_IN_PROGRESS: 'bg-indigo-100 text-indigo-700',
  OUTCOME_RECORDED:         'bg-green-100 text-green-700',
}

const LABELS: Record<ApplicationStatus, string> = {
  DRAFT:                    'Draft',
  SUBMITTED:                'Submitted',
  VALIDATING:               'Validating',
  RISK_ASSESSED:            'Risk Assessed',
  PENDING_HUMAN_REVIEW:     'Pending Review',
  PENDING_MANUAL_ASSESSMENT:'Manual Assessment',
  HUMAN_REVIEW_IN_PROGRESS: 'In Progress',
  OUTCOME_RECORDED:         'Outcome Recorded',
}

export function StatusBadge({ status }: { status: ApplicationStatus }) {
  const cls = COLOURS[status] ?? 'bg-gray-100 text-gray-700'
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${cls}`}>
      {LABELS[status] ?? status}
    </span>
  )
}
