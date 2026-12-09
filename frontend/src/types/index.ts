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

export interface CounterfactualSuggestion {
  scenario: string
  new_probability: number
  probability_delta: number
  crosses_below_threshold: boolean
}

export interface CounterfactualResponse {
  available: boolean
  baseline_probability?: number
  threshold?: number
  currently_flagged_high_risk?: boolean
  suggestions: CounterfactualSuggestion[]
  note?: string
  message?: string
  prototype_disclaimer: string
}

export interface DecisionReconstruction {
  application_id: string
  applicant_ref: string
  status: ApplicationStatus
  policy_version: number
  feature_schema_version: string
  audit_events_for_application: number
  audit_chain_valid: boolean
  prediction: {
    prediction_id: string
    model_release_tag: string
    artefact_sha256: string
    recorded_probability: number
    predicted_class: number
    threshold_used: number
    created_at: string
  } | null
  reconstruction: {
    artifact_sha_verified: boolean | null
    recomputed_probability: number | null
    reproducible: boolean | null
    note: string
  }
  human_review: {
    assessment_id: string | null
    assessment_recorded_at: string | null
    outcome_id: string | null
    decision: string | null
    outcome_references_assessment: boolean
  }
  current_model_comparison?: {
    model_release_tag: string
    probability: number
    predicted_class: number
    threshold_used: number
    differs_from_recorded: boolean
  } | null
  prediction_history?: Array<{
    id: string
    evaluation_type: string
    data_version_no: number
    model_release_tag: string
    probability: number
    predicted_class: number
    created_at: string
  }>
}

export interface DriftFeatureRow {
  feature: string
  n_baseline: number
  n_current: number
  baseline_mean: number | null
  current_mean: number | null
  psi: number
  ks_stat: number
  ks_p_value: number
  status: 'OK' | 'WARN' | 'ALERT' | 'INSUFFICIENT_DATA'
}

export interface DriftReport {
  simulated: boolean
  scenario: string | null
  baseline_source?: string
  disclaimer?: string
  thresholds: { psi_warn: number; psi_alert: number; ks_p_alert: number }
  overall_status: 'OK' | 'WARN' | 'ALERT'
  n_baseline_rows: number
  n_current_rows: number
  features: DriftFeatureRow[]
  score_drift: {
    n_baseline: number
    n_current: number
    baseline_mean: number
    current_mean: number
    psi: number
    ks_stat: number
    ks_p_value: number
    status: 'OK' | 'WARN' | 'ALERT'
  } | null
  alerts: Array<{ severity: string; metric: string; message: string }>
}

export interface MonitoringSummary {
  drift: DriftReport
  fairness_report: Record<string, unknown> | null
  experiments: {
    dataset?: { n_train: number; n_val: number; n_test: number }
    data_minimisation?: Array<{
      variant: string
      feature_count: number
      roc_auc?: number | null
      pr_auc?: number | null
      brier_score?: number | null
      recall?: number | null
      fpr?: number | null
      note?: string
    }>
    fairness_mitigation?: {
      method: string
      before: Record<string, number>
      after: Record<string, number>
    }
    model_comparison_4?: Array<{
      model: string
      feature_count: number
      accuracy: number
      precision: number
      recall: number
      f1: number
      roc_auc: number
      pr_auc: number
      brier_score: number
      threshold: number
      tp: number
      fp: number
      fn: number
      tn: number
    }>
    proxy_ablation?: Array<{
      experiment: string
      feature_count: number
      roc_auc: number
      pr_auc: number
      disparate_impact_M_F: number
      fpr_gap: number
    }>
    global_feature_importance?: Array<{ field: string; importance: number }>
    chronological_batches_simulated?: Array<{
      window: string
      simulated: boolean
      score_psi: number
      credit_psi: number
      mean_risk_pct: number
      status: string
    }>
    explanation_stability?: {
      n_samples: number
      perturbation_pct: number
      mean_cosine_similarity: number | null
      min_cosine_similarity: number | null
      mean_top3_rank_overlap: number | null
    }
  } | null
  live_portfolio: {
    total_applications: number
    scored_applications: number
    outcomes: Record<string, number>
    challenges: Record<string, number>
    open_alerts?: number
  }
}

export interface CorrectionRequestItem {
  id: string
  application_id: string
  original_version_no: number
  challenge_id: string | null
  applicant_ref?: string
  field_name: string
  original_value: unknown
  proposed_value: unknown
  reason: string
  evidence_ref: string | null
  status: 'PENDING_REVIEW' | 'ADDITIONAL_INFO_REQUESTED' | 'APPROVED' | 'REJECTED'
  officer_notes: string | null
  new_version_no: number | null
  created_at: string
  decided_at: string | null
  app_status?: ApplicationStatus
}

export interface PrivacyRequestItem {
  id: string
  user_ref: string
  application_id: string | null
  request_type: 'DATA_ACCESS' | 'RECTIFICATION' | 'DELETION' | 'RETENTION_REVIEW'
  reason: string
  status: 'OPEN' | 'IN_REVIEW' | 'FULFILLED' | 'RETAINED_FOR_LEGAL_EVIDENCE' | 'REJECTED'
  handler_notes: string | null
  created_at: string
  resolved_at: string | null
}

export interface MonitoringAlertItem {
  id: string
  batch_id: string
  severity: 'WARN' | 'ALERT'
  metric_name: string
  observed_value: number | null
  threshold_value: number | null
  message: string
  status: 'OPEN' | 'INVESTIGATING' | 'RESOLVED' | 'REMEDIATION_REQUIRED'
  reviewer_notes: string | null
  created_at: string
  resolved_at: string | null
  batch_label: string
  simulated: boolean
  model_version: string | null
}

export interface AuditEventItem {
  i: number
  ts: string
  role: string
  action: string
  entity_type: string
  entity_id: string | null
  payload: Record<string, unknown>
}

export interface ModelReleaseCardSummary {
  id: string
  version_tag: string
  model_type: string
  approval_status: string
  feature_schema_version: string
  preprocessing_version: string
  artefact_sha256: string
  metrics: Record<string, unknown>
  code_commit: string | null
  created_at: string
  approved_at: string | null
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
