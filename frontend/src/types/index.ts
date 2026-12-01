// Shared TypeScript types for the Credit Decision Framework frontend.
// Backend is authoritative — these types mirror API response shapes only.

export type Role = 'applicant' | 'officer' | 'admin'

export interface AuthState {
  token: string
  role: Role
  userId: string
  expiresAt: string
}

export type ApplicationStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'VALIDATING'
  | 'RISK_ASSESSED'
  | 'PENDING_HUMAN_REVIEW'
  | 'PENDING_MANUAL_ASSESSMENT'
  | 'HUMAN_REVIEW_IN_PROGRESS'
  | 'OUTCOME_RECORDED'

export interface LoanHistory {
  has_prior_applications: boolean
  has_prior_loan: boolean
  prior_applications_count: number
  prior_approved_loans_count: number
  total_loans_held: number
}

export interface Application {
  id: string
  applicant_id?: string
  status: ApplicationStatus
  data_version: number
  created_at: string
  data: Record<string, unknown>
  feature_schema_version: string
  note?: string
  loan_history?: LoanHistory
  model_assessment?: {
    probability: number
    predicted_class: number
    threshold_used: number
    out_of_domain_flag: boolean
    assessed_at: string
  } | null
  outcome?: {
    decision: 'APPROVED' | 'DECLINED' | 'REFERRED'
    rationale: string
    recorded_at: string
  } | null
}

export interface AdminApplicationItem {
  id: string
  applicant_id: string
  applicant_ref: string
  status: ApplicationStatus
  data_version: number
  created_at: string
  loan_type: string
  amt_credit: number
  loans_held: number
  total_applications: number
  decision: 'APPROVED' | 'DECLINED' | 'REFERRED' | null
}

export interface AdminApplicationDetail {
  id: string
  applicant_id: string
  applicant_ref: string
  status: ApplicationStatus
  data_version: number
  created_at: string
  data: Record<string, unknown>
  feature_schema_version: string
  decision: 'APPROVED' | 'DECLINED' | 'REFERRED' | null
  rationale: string | null
  loans_held: number
  total_applications: number
  has_prior_loan: boolean
}

export interface PolicyCheckItem {
  rule_id: string
  title: string
  status: 'PASSED' | 'TRIGGERED'
  actual_value: string
  policy_limit: string
  explanation: string
}

export interface PolicyEvaluation {
  policy_version: string
  overall_status: string
  triggered_count: number
  triggered_rules: PolicyCheckItem[]
  checks: PolicyCheckItem[]
  compliance_disclaimer: string
}

export interface PeriodicPolicyRecord {
  policy_version: string
  effective_at: string
  retired_at: string | null
  is_active: boolean
  linked_model_tag: string | null
  git_commit: string | null
  change_reason: string
  rules: Record<string, unknown>
  created_at: string
}

export interface GitCommitEntry {
  sha: string
  date: string
  message: string
}

export interface Explanation {
  application_id: string
  explanation_available: boolean
  explanation_text?: string
  message?: string
  template_version: string
  created_at?: string
  policy_evaluation?: PolicyEvaluation | null
  prototype_disclaimer: string
}

export interface Notification {
  id: string
  application_id: string | null
  event_type: string
  payload: Record<string, unknown>
  read: boolean
  created_at: string
}

export interface OfficerAssessment {
  assessment_id: string
  application_id: string
  submitted_at: string
  message: string
}

export interface ApplicationVersion {
  version_no: number
  data: Record<string, unknown>
  feature_schema_version: string
  reason: string
  created_at: string
  created_by_role?: string
}

export interface ModelOutput {
  application_id: string
  model_output_available: boolean
  prediction?: {
    probability: number
    predicted_class: number
    out_of_domain_flag: boolean
    threshold_used: number
    feature_schema_version: string
  }
  model_release?: {
    id?: string | null
    version_tag: string | null
    model_type: string | null
    code_commit?: string | null
  }
  code_provenance?: Record<string, unknown>
  banking_rules?: Record<string, unknown>
  policy_evaluation?: PolicyEvaluation | null
  explanation?: {
    applicant_text: string
    explanation_ok: boolean
    shap_values: Record<string, number> | null
    template_version: string
    base_value?: number | null
    additivity_error?: number | null
  }
  message?: string
  prototype_disclaimer: string
}

export interface DecisionChallenge {
  id: string
  application_id?: string
  challenge_reason: string
  status: string
  reviewer_notes: string | null
  created_at: string
  resolved_at: string | null
  model_version: string | null
  data_version?: number
  app_status?: string
  applicant_ref?: string
  probability?: number | null
  applicant_data?: Record<string, unknown>
  predicted_class?: number | null
  threshold_used?: number | null
  out_of_domain_flag?: boolean | null
  explanation_text?: string | null
  shap_values?: Record<string, number> | null
  model_release_id?: string | null
  code_commit?: string | null
  code_provenance?: Record<string, unknown> | null
  banking_rules?: Record<string, unknown> | null
  existing_outcome?: { decision: string; rationale: string } | null
  policy_evaluation?: PolicyEvaluation | null
}

export interface ModelReleaseItem {
  id: string
  version_tag: string
  approval_status: string
  model_type: string
  code_commit: string | null
  feature_schema_version: string
  created_at: string
}

export interface RollbackProposal {
  id: string
  status: string
  discrepancy_summary: string
  decision_notes: string | null
  affected_customers_count: number
  reassessed_count: number
  created_at: string
  decided_at: string | null
  flagged_version: string
  target_version: string
  flagged_release_id?: string
  target_release_id?: string
}

export interface Outcome {
  outcome_id: string
  application_id: string
  decision: 'APPROVED' | 'DECLINED' | 'REFERRED'
  recorded_at: string
  prototype_disclaimer: string
}

// HC operational feature schema fields (27 fields, no EXT_SOURCE, no protected attrs)
export interface ApplicationFormData {
  NAME_CONTRACT_TYPE: string
  AMT_CREDIT: number
  AMT_ANNUITY: number
  AMT_GOODS_PRICE: number
  AMT_INCOME_TOTAL: number
  CNT_CHILDREN: number
  CNT_FAM_MEMBERS: number
  FLAG_OWN_CAR: string
  FLAG_OWN_REALTY: string
  NAME_INCOME_TYPE: string
  NAME_EDUCATION_TYPE: string
  NAME_FAMILY_STATUS: string
  NAME_HOUSING_TYPE: string
  OCCUPATION_TYPE: string
  ORGANIZATION_TYPE: string
  REGION_RATING_CLIENT: number
  FLAG_WORK_PHONE: number
  FLAG_PHONE: number
  FLAG_EMAIL: number
  DAYS_EMPLOYED: number
  DAYS_ID_PUBLISH: number
  REG_CITY_NOT_WORK_CITY: number
  LIVE_CITY_NOT_WORK_CITY: number
  OWN_CAR_AGE: number
  CREDIT_INCOME_RATIO?: number
  ANNUITY_INCOME_RATIO?: number
  CREDIT_GOODS_RATIO?: number
}
