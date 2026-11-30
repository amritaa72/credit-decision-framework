# Design Decision Register — credit-decision-framework

Format: **ID | Decision | Rationale | Alternatives considered | Date | Status**

Decisions marked `[S2]` were made and implemented in Stage 2.
Decisions marked `[S1]` are from Stage 1 (see also loophole_register.md).

---

## D01 — Dataset: Home Credit Default Risk only `[S2]`
**Decision:** Use Home Credit Default Risk dataset exclusively. No German Credit, Give Me Some Credit, or additional datasets.
**Rationale:** User decision (prompt §2.1). The German Credit data was used in prototype notebooks only; those metrics are discarded.
**Alternatives:** Multi-dataset ensemble (rejected — complexity without tested benefit; dataset licence compatibility not verified).
**Date:** 2026-11-29 | **Status:** Implemented

---

## D02 — Database: PostgreSQL 16 `[S1]`
**Decision:** PostgreSQL 16 with two roles (`cdf_owner` for migrations, `cdf_app` for runtime).
**Rationale:** Role-based grants are enforced by the database, not by application code. Append-only audit is physically enforced. See L02.
**Alternatives:** SQLite (rejected — no roles, no grants, no row-level locking for concurrent audit chain).
**Date:** Stage 1 | **Status:** Tested

---

## D03 — Protected attributes excluded from operational inputs `[S2]`
**Decision:** `CODE_GENDER` and `DAYS_BIRTH` are NOT model inputs. They are stored in the raw data for evaluation-only use (fairness reporting, proxy-leakage testing). The API rejects them with 422.
**Rationale:** Direct discrimination exposure; makes fairness audit circular if the protected attribute is an input.
**Alternatives:** Include and regularise (rejected — removing from inputs is cleaner; proxy leakage is separately tested and reported).
**Date:** 2026-11-29 | **Status:** Implemented; Pydantic `extra='forbid'` tested

---

## D04 — EXT_SOURCE excluded from operational model by default `[S2]`
**Decision:** `EXT_SOURCE_1/2/3` are excluded from the operational model. A with-EXT_SOURCE benchmark is trained separately.
**Rationale:** Undocumented normalised external scores (0–1, often missing). Applicants cannot see, verify, or contest them. Undermines explanation, contestability, and auditability.
**Alternatives:** Include (benchmark model only — the performance/fairness delta is reported honestly so the user can make an informed decision).
**Date:** 2026-11-29 | **Status:** Implemented in pipeline.py; schema rejects EXT fields

---

## D05 — Application is a prototype risk estimate, not a lending decision `[S1/S2]`
**Decision:** The system explicitly labels all outputs as prototype risk estimates. The UI and API responses include a note to this effect. `TARGET` indicates historical payment difficulties, not a guaranteed future default.
**Rationale:** Legal and ethical — the application is high-risk under the EU AI Act. No claim of correctness or completeness is made.
**Date:** Stage 1 | **Status:** Noted in API responses, schema docstring, and README

---

## D06 — Feature schema as a versioned JSON file `[S2]`
**Decision:** `ml/schemas/operational_v1.json` is the SINGLE SOURCE OF TRUTH for field definitions. Pydantic, training pipeline, and model registry all reference this version. Schema version `operational-v1` is recorded in every prediction and data version row.
**Rationale:** A schema change that is not synchronised across API, training, and registry would produce silently incorrect predictions. One file prevents this.
**Alternatives:** Schema defined only in Pydantic (rejected — training pipeline would have a different implicit schema).
**Date:** 2026-11-29 | **Status:** Implemented

---

## D07 — Threshold policy: equal cost for FP and FN `[S2]`
**Decision:** Cost-sensitive threshold selection treats false negatives (missed defaults) and false positives (wrongly flagged applicants) as equally costly (cost_fn = cost_fp = 1.0). Threshold is selected on the validation set.
**Rationale:** No real business cost data available. Equal costs are the neutral, explicit default. This is a revisable policy decision — not a hidden optimisation.
**Alternatives:** FN > FP weighting (rejected until real cost estimates are available from domain experts).
**Date:** 2026-11-29 | **Status:** Implemented; documented in pipeline.py

---

## D08 — Calibration: isotonic regression if Brier improves by >5% `[S2]`
**Decision:** Isotonic calibration is applied only if the Brier score on the validation set improves by more than 5% relative. The calibrated/uncalibrated choice is recorded in model metadata.
**Rationale:** Miscalibrated probabilities make uncertainty estimates misleading. Isotonic may overfit on small validation sets; the 5% threshold prevents spurious calibration.
**Date:** 2026-11-29 | **Status:** Implemented

---

## D09 — Feature selection at original field level, 1-SE rule `[S2]`
**Decision:** Feature selection uses a drop-one CV approach at the level of original input fields (not one-hot columns). The 1-standard-error rule selects the most parsimonious model within 1 SE of the best.
**Rationale:** Dropping a one-hot column does not remove an input field (L10 in loophole register). The 1-SE rule is conservative and reduces overfitting in the selection step.
**Limitation:** Drop-one is not equivalent to subset selection. Correlated features may both survive or both be dropped. Recorded in feature_selection metadata.
**Date:** 2026-11-29 | **Status:** Implemented

---

## D10 — Model approval required before deployment `[S2]`
**Decision:** A model release has `approval_status='NOT_APPROVED'` by default. Only a human with owner-role DB access can approve it. Training success ≠ deployment.
**Rationale:** Prevents accidental deployment of a model that has not been reviewed. The approval workflow is a privileged action (Stage 5 — governance portal).
**Date:** 2026-11-29 | **Status:** Schema enforced; approval API in Stage 5

---

## D11 — Artefact checksum verified before loading `[S2]`
**Decision:** The SHA-256 of the saved joblib/pickle file is verified against the registry BEFORE loading. A mismatch raises `ChecksumMismatchError` and the prediction is refused.
**Rationale:** joblib/pickle can execute arbitrary code. A tampered model file is a code-execution vulnerability.
**Date:** 2026-11-29 | **Status:** Implemented in registry.py; tested in test_stage2.py

---

## D12 — SHAP aggregated to original fields; additivity verified `[S2]`
**Decision:** SHAP values are computed in encoded space (after OneHotEncoder) and aggregated back to original field names. Additivity is verified: |sum(shap) + base - log_odds(pred)| < 1e-3. If the check fails, explanation is marked failed and application routes to manual assessment.
**Rationale:** Raw one-hot SHAP values are not interpretable to applicants. Additivity verification ensures the explanation is self-consistent.
**Date:** 2026-11-29 | **Status:** Implemented

---

## D13 — Model unavailable → PENDING_MANUAL_ASSESSMENT (L18 fix) `[S2]`
**Decision:** If the prediction service raises `ModelUnavailableError` or `ExplanationFailure`, the application transitions to `PENDING_MANUAL_ASSESSMENT` (not a prediction-based state). No fabricated prediction is ever returned.
**Rationale:** L18 in loophole register — the original state machine had no failure edge. Brief rule: "never fabricate a prediction".
**Date:** 2026-11-29 | **Status:** State machine updated; migration 0002 adds the new state to the CHECK constraint

---

## D14 — Drift monitoring is SIMULATED `[S2]`
**Decision:** Performance drift monitoring is simulated (the dataset has day-offsets, not calendar dates). All simulated monitoring results are explicitly labelled "SIMULATED".
**Rationale:** No real time dimension is available in the competition data. Claiming real drift detection would be fabrication.
**Date:** 2026-11-29 | **Status:** Documented; monitoring in Stage 5

---

## D15 — Python 3.10 compatibility: FastAPI pinned to 0.162.5 `[S2]`
**Decision:** FastAPI 0.165.0 (original lock file) requires Python ≥ 3.11. Machine has Python 3.10. Pinned to FastAPI 0.162.5, which is the latest 3.10-compatible release.
**Rationale:** Factual constraint. The functional API surface used by this project is unchanged between 0.162.x and 0.165.x.
**Alternatives:** Upgrade Python to 3.11+ (not done — user's existing environment not changed without consent).
**Files changed:** `backend/requirements.txt`, `backend/requirements.lock.txt`.
**Date:** 2026-11-29 | **Status:** Implemented

---

## Compliance notes (requires legal/organisational validation)

| Instrument | Relevance | Status |
|---|---|---|
| GDPR Art. 22 (automated decision-making) | Credit scoring by automated model may constitute Art.22 decision. SCHUFA ruling (CJEU C-634/21) confirms. | `REQUIRES_LEGAL_OR_ORGANISATIONAL_VALIDATION` |
| EU AI Act, Annex III (high-risk AI) | Credit scoring is explicitly listed as high-risk. Conformity assessment required before deployment. | `REQUIRES_LEGAL_OR_ORGANISATIONAL_VALIDATION` |
| GDPR data minimisation (Art.5(1)(c)) | Feature selection and EXT_SOURCE exclusion support this principle. | Partial — not independently verified |
| Right to explanation (GDPR Recital 71) | SHAP-based applicant text is a step toward this. | Prototype only — not legally validated |

> These are recollections from legal memory. Verify citations before including in any legal filing or compliance document.

---

## D16 — Feature selection deferred from initial training run `[S2]`

**Decision:** Skip drop-one permutation feature selection in the initial training run. Train all 27 operational fields. Feature selection results (from the first run that was killed at 60 min) are recorded in `models/operational/results_operational.json` and show 9/27 fields selected — these are noted but the final model uses all 27 fields in the second run.

**Rationale:** Drop-one CV on 27 fields × 15 folds × 184k training rows exceeded 60 minutes wall-clock without parallelism (sklearn default n_jobs=1). This is prohibitive for an interactive development cycle. The feature selection code is correct and the 9-field result from the partial run is real, but the model trained on the truncated run should not be used as the production artifact.

**Resolution:** Second training run uses `run_feature_selection=False` (all 27 fields). The 9 fields identified by drop-one (DAYS_EMPLOYED, REGION_RATING_CLIENT, OCCUPATION_TYPE, ORGANIZATION_TYPE, FLAG_OWN_CAR, NAME_EDUCATION_TYPE, FLAG_WORK_PHONE, DAYS_ID_PUBLISH, CREDIT_GOODS_RATIO) are recorded as the feature importance ranking. Full parallel feature selection deferred to Stage 3 offline job with `n_jobs=-1`.

**Alternatives considered:**
- Wait for 2–3 hours: rejected (interactive session blocker)
- Use sample_n=50k for feature selection only: not supported by current pipeline API
- Accept 9-field result from partial run: rejected — the model was trained on selected features before the run was killed; we cannot verify the final fit completed

**Files changed:** `scripts/run_training.py` (added `run_feature_selection=False`).  
**Loophole:** L22 (feature selection on full dataset requires parallelism — currently single-threaded).  
**Date:** 2026-11-30 | **Status:** Deferred to Stage 3
