/**
 * Axios API client — Credit Decision Framework frontend.
 *
 * - Bearer token stored in sessionStorage (cleared on tab close).
 * - Request interceptor injects token automatically.
 * - Response interceptor: 401 → redirect to /login (token expired/revoked).
 * - All requests go through the Vite dev proxy (/api → http://localhost:8000).
 * - In production build, set VITE_API_BASE_URL to the real backend origin.
 */
import axios from 'axios'

const BASE = import.meta.env.VITE_API_BASE_URL ?? '/api'

export const apiClient = axios.create({
  baseURL: BASE,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: false,
})

// Inject Bearer token from sessionStorage
apiClient.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('cdf_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// On 401: clear session and send to login (skip redirect for login/register attempts)
apiClient.interceptors.response.use(
  (res) => res,
  (err) => {
    const reqUrl: string = err.config?.url ?? ''
    if (err.response?.status === 401 && !reqUrl.includes('/auth/login') && !reqUrl.includes('/auth/register')) {
      sessionStorage.clear()
      window.location.href = '/login'
    }
    return Promise.reject(err)
  }
)

// ── Auth ──────────────────────────────────────────────────────────────────────

export const authApi = {
  register: (email: string, password: string) =>
    apiClient.post('/auth/register', { email, password }),

  login: (email: string, password: string) =>
    apiClient.post('/auth/login', { email, password }),

  logout: () => apiClient.post('/auth/logout'),

  me: () => apiClient.get('/auth/me'),
}

// ── Applicant ─────────────────────────────────────────────────────────────────

export const applicantApi = {
  listApplications: () => apiClient.get('/applications'),

  createApplication: (data: Record<string, unknown>, idempotencyKey?: string) =>
    apiClient.post('/applications', data, {
      headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : {},
    }),

  getApplication: (id: string) => apiClient.get(`/applications/${id}`),

  listVersions: (id: string) => apiClient.get(`/applications/${id}/versions`),

  createVersion: (id: string, data: Record<string, unknown>, reason: string) =>
    apiClient.post(`/applications/${id}/versions`, { data, reason }),

  submitApplication: (id: string) => apiClient.post(`/applications/${id}/submit`),

  getExplanation: (id: string) => apiClient.get(`/applications/${id}/explanation`),

  getCounterfactuals: (id: string) => apiClient.get(`/applications/${id}/counterfactuals`),

  submitChallenge: (id: string, challengeReason: string) =>
    apiClient.post(`/applications/${id}/challenge`, { challenge_reason: challengeReason }),

  listChallenges: (id: string) => apiClient.get(`/applications/${id}/challenges`),

  listNotifications: (unreadOnly = false) =>
    apiClient.get('/me/notifications', { params: { unread_only: unreadOnly } }),

  markNotificationRead: (id: string) =>
    apiClient.post(`/me/notifications/${id}/read`),

  submitCorrectionRequest: (
    appId: string,
    payload: { field_name: string; proposed_value: unknown; reason: string; evidence_ref?: string; challenge_id?: string },
  ) => apiClient.post(`/applications/${appId}/correction-requests`, payload),

  listCorrectionRequests: (appId: string) =>
    apiClient.get(`/applications/${appId}/correction-requests`),
}

// ── Officer ───────────────────────────────────────────────────────────────────

export const officerApi = {
  getQueue: () => apiClient.get('/officer/applications'),

  getAnalytics: () => apiClient.get('/officer/analytics'),

  getApplication: (id: string) => apiClient.get(`/officer/applications/${id}`),

  getVersions: (id: string) => apiClient.get(`/officer/applications/${id}/versions`),

  submitAssessment: (id: string, assessmentText: string) =>
    apiClient.post(`/officer/applications/${id}/assess`, { assessment_text: assessmentText }),

  getModelOutput: (id: string) => apiClient.get(`/officer/applications/${id}/model-output`),

  recordOutcome: (id: string, decision: string, rationale: string) =>
    apiClient.post(`/officer/applications/${id}/outcome`, { decision, rationale }),

  listChallenges: () => apiClient.get('/officer/challenges'),

  reviewChallenge: (challengeId: string, status: string, reviewerNotes: string) =>
    apiClient.post(`/officer/challenges/${challengeId}/review`, { status, reviewer_notes: reviewerNotes }),

  listCorrectionRequests: () => apiClient.get('/officer/correction-requests'),

  decideCorrectionRequest: (
    reqId: string,
    action: 'APPROVE' | 'REJECT' | 'REQUEST_INFO',
    officerNotes: string,
  ) =>
    apiClient.post(`/officer/correction-requests/${reqId}/decide`, {
      action,
      officer_notes: officerNotes,
    }),

  listReleases: () => apiClient.get('/officer/releases'),

  proposeRollback: (flaggedReleaseId: string, targetReleaseId: string, discrepancySummary: string, challengeId?: string) =>
    apiClient.post('/officer/rollbacks', {
      flagged_release_id: flaggedReleaseId,
      target_release_id: targetReleaseId,
      discrepancy_summary: discrepancySummary,
      challenge_id: challengeId ?? null,
    }),

  listRollbacks: () => apiClient.get('/officer/rollbacks'),
}

export const adminApi = {
  listRollbacks: () => apiClient.get('/admin/rollbacks'),

  decideRollback: (proposalId: string, action: 'APPROVE' | 'REJECT', decisionNotes: string) =>
    apiClient.post(`/admin/rollbacks/${proposalId}/decide`, { action, decision_notes: decisionNotes }),

  publishPolicy: (policyVersion: string, changeReason: string, rules: Record<string, unknown>, linkedModelTag?: string) =>
    apiClient.post('/admin/policies', {
      policy_version: policyVersion,
      change_reason: changeReason,
      rules,
      linked_model_tag: linkedModelTag ?? null,
    }),

  listApplications: () => apiClient.get('/admin/applications'),

  getApplication: (appId: string) => apiClient.get(`/admin/applications/${appId}`),

  reconstructApplication: (appId: string) => apiClient.get(`/admin/applications/${appId}/reconstruct`),

  listModels: () => apiClient.get('/admin/models'),

  getModelCard: (releaseId: string) => apiClient.get(`/admin/models/${releaseId}/card`),

  verifyAudit: () => apiClient.get('/admin/audit/verify'),

  listAuditEvents: (params?: { limit?: number; entity_id?: string; action?: string; actor_role?: string }) =>
    apiClient.get('/admin/audit/events', { params }),

  askAssistant: (q: string) => apiClient.get('/admin/assistant', { params: { q } }),
}

export const monitoringApi = {
  getSummary: () => apiClient.get('/monitoring/summary'),
  simulateDrift: (scenario: 'macro_stress' | 'income_drop') =>
    apiClient.post('/monitoring/simulate-drift', { scenario }),
  listAlerts: () => apiClient.get('/monitoring/alerts'),
  resolveAlert: (alertId: string, status: 'INVESTIGATING' | 'RESOLVED' | 'REMEDIATION_REQUIRED', reviewerNotes: string) =>
    apiClient.post(`/monitoring/alerts/${alertId}/resolve`, { status, reviewer_notes: reviewerNotes }),
}

export const privacyApi = {
  getOverview: () => apiClient.get('/privacy/overview'),
  listRequests: () => apiClient.get('/privacy/requests'),
  submitRequest: (requestType: string, reason: string, applicationId?: string) =>
    apiClient.post('/privacy/requests', {
      request_type: requestType,
      reason,
      application_id: applicationId || null,
    }),
  resolveRequest: (reqId: string, status: string, handlerNotes: string) =>
    apiClient.post(`/privacy/requests/${reqId}/resolve`, { status, handler_notes: handlerNotes }),
}

export const policyApi = {
  listPeriodic: () => apiClient.get('/policies'),
}
