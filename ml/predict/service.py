"""Prediction service — the ONLY authorised path to get a model prediction.

Rules (from the brief):
  - Loads ONLY an approved, deployed release via the registry.
  - Verifies artefact checksum BEFORE loading.
  - Rejects schema / preprocessing-version mismatches.
  - Returns probability + model/preprocessing/schema versions + out-of-domain flag.
  - If the model is unavailable: raises ModelUnavailableError.
    Caller MUST route application to PENDING_MANUAL_ASSESSMENT.
    It MUST NOT fabricate a prediction.

Out-of-domain detection (heuristic — not a guarantee):
  - Flags inputs where more than 20% of numeric values are outside the
    training inter-quartile range (IQR × 3). This is a screening signal,
    not a certified OOD detector.
"""
from __future__ import annotations

import json
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from ml.features.derived import compute_derived, preprocess_days_employed
from ml.registry.registry import (
    ModelUnavailableError,
    ChecksumMismatchError,
    VersionMismatchError,
    load_approved_model,
)
from backend.app.schemas import FEATURE_SCHEMA_VERSION

PREPROCESSING_VERSION = "hc-preproc-v1"

# IQR bounds computed during training and stored here for OOD detection.
# SIMULATED: in a production system these would be loaded from a training artefact.
# They are updated each time a new model is trained and registered.
_OOD_IQR_BOUNDS: dict[str, tuple[float, float]] = {}   # populated by set_ood_bounds()


def set_ood_bounds(bounds: dict[str, tuple[float, float]]) -> None:
    """Register IQR-based bounds for out-of-domain detection."""
    _OOD_IQR_BOUNDS.update(bounds)


def _is_out_of_domain(features: dict) -> bool:
    """
    Heuristic OOD check: flag if >20% of numeric values fall outside IQR × 3.
    Returns False (not OOD) if bounds are not set.
    Limitation: this is a screening heuristic, not a certified OOD detector.
    """
    if not _OOD_IQR_BOUNDS:
        return False
    n_outside = 0
    n_checked = 0
    for field, (lo, hi) in _OOD_IQR_BOUNDS.items():
        val = features.get(field)
        if val is not None:
            n_checked += 1
            if val < lo or val > hi:
                n_outside += 1
    if n_checked == 0:
        return False
    return (n_outside / n_checked) > 0.20


def _build_input_df(features: dict) -> pd.DataFrame:
    """
    Convert the validated feature dict (from ApplicationData.model_dump()) into a
    DataFrame ready for the pipeline. Applies DAYS_EMPLOYED cleaning and derived features.
    """
    # Apply DAYS_EMPLOYED placeholder handling
    f = dict(features)
    if "DAYS_EMPLOYED" in f:
        f["DAYS_EMPLOYED"] = preprocess_days_employed(f["DAYS_EMPLOYED"])

    # Compute derived features
    f = compute_derived(f)
    return pd.DataFrame([f])


def predict(
    db: Session,
    features: dict,
    *,
    application_id: str,
    data_version_id: str,
) -> dict:
    """
    Generate a prediction for one application.

    Args:
        db: SQLAlchemy session (runtime role, restricted grants).
        features: Validated ApplicationData.model_dump() dict.
        application_id: UUID string of the application.
        data_version_id: UUID string of the application_data_versions row.

    Returns dict with:
        probability: float in [0, 1]
        predicted_class: 0 or 1
        threshold_used: float
        out_of_domain_flag: bool
        model_release_id: str (UUID)
        feature_schema_version: str
        preprocessing_version: str

    Raises:
        ModelUnavailableError: caller must route to PENDING_MANUAL_ASSESSMENT.
        ChecksumMismatchError: tampered artefact — do not use.
        VersionMismatchError: schema/preprocessing mismatch — do not use.
    """
    # ── Load approved model (raises if unavailable, tampered, or version mismatch) ──
    pipeline, metadata = load_approved_model(db)

    # ── Build input ──────────────────────────────────────────────────────────
    X = _build_input_df(features)

    # ── Out-of-domain check (before prediction, so we can include it in the record) ──
    ood = _is_out_of_domain(features)

    # ── Predict ──────────────────────────────────────────────────────────────
    probability = float(pipeline.predict_proba(X)[:, 1][0])

    # Retrieve threshold from model metrics (prefer L23-corrected post-calibration threshold)
    metrics = metadata.get("metrics", {})
    threshold = float(
        metrics.get("threshold_l23_corrected")
        or metrics.get("test_metrics_l23", {}).get("threshold")
        or metrics.get("test_metrics", {}).get("threshold", 0.5)
    )
    predicted_class = int(probability >= threshold)

    # ── Write immutable prediction row ────────────────────────────────────────
    from sqlalchemy import text
    import uuid as _uuid
    pred_id = _uuid.uuid4()
    db.execute(text("""
        INSERT INTO model_predictions (
            id, application_id, data_version_id, model_release_id,
            probability, threshold_used, predicted_class,
            out_of_domain_flag, feature_schema_version, preprocessing_version
        ) VALUES (
            :id, :app, :dv, :rel,
            :prob, :thr, :cls,
            :ood, :schema, :prep
        )
    """), {
        "id": pred_id,
        "app": application_id,
        "dv": data_version_id,
        "rel": metadata["release_id"],
        "prob": probability,
        "thr": threshold,
        "cls": predicted_class,
        "ood": ood,
        "schema": FEATURE_SCHEMA_VERSION,
        "prep": PREPROCESSING_VERSION,
    })

    return {
        "prediction_id": str(pred_id),
        "probability": probability,
        "predicted_class": predicted_class,
        "threshold_used": threshold,
        "out_of_domain_flag": ood,
        "model_release_id": metadata["release_id"],
        "version_tag": metadata["version_tag"],
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "preprocessing_version": PREPROCESSING_VERSION,
        "note": (
            "This is a prototype risk estimate based on historical data, "
            "not a lending decision or a guaranteed prediction of future behaviour."
        ),
    }
