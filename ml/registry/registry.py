"""Model registry — Python-side operations (DB side is migration 0002).

Responsibilities:
  - Register a trained model artefact in model_releases table.
  - Verify artefact checksum before loading (joblib/pickle can execute code).
  - Load only an APPROVED, non-RETIRED release.
  - Reject schema/preprocessing version mismatches at load time.
  - Expose reference-prediction reproduction check.

The approval workflow (NOT_APPROVED → APPROVED) is a privileged action
that must be performed by a human via the admin API (Stage 5). Training
success ≠ deployment.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import joblib
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.app.schemas import FEATURE_SCHEMA_VERSION

PREPROCESSING_VERSION = "hc-preproc-v1"


# ── Checksum ─────────────────────────────────────────────────────────────────

def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ── Registration ──────────────────────────────────────────────────────────────

def register_model(
    db: Session,
    *,
    version_tag: str,
    artefact_path: Path,
    artefact_sha256: str,
    dataset_manifest_ref: str,
    model_type: str,
    parameters: dict,
    metrics: dict,
    code_commit: str | None,
    lockfile_hash: str | None,
    shap_background_path: str | None,
    reference_prediction_hash: str | None,
) -> str:
    """
    Insert a new model_release row (approval_status='NOT_APPROVED').
    Returns the new release UUID.

    Verifies that artefact_sha256 matches the actual file before registering.
    Raises ValueError if checksum mismatch.
    """
    actual_sha = _sha256(Path(artefact_path))
    if actual_sha != artefact_sha256:
        raise ValueError(
            f"Artefact checksum mismatch for {artefact_path}. "
            f"Expected {artefact_sha256}, got {actual_sha}. "
            "Do not register a model whose artefact cannot be verified."
        )

    row = db.execute(text("""
        INSERT INTO model_releases (
            version_tag, artefact_path, artefact_sha256,
            dataset_manifest_ref, preprocessing_version, feature_schema_version,
            model_type, parameters, metrics,
            code_commit, lockfile_hash,
            shap_background_path, ref_prediction_hash,
            approval_status
        ) VALUES (
            :tag, :path, :sha,
            :manifest, :prep, :schema,
            :mtype, CAST(:params AS jsonb), CAST(:metrics AS jsonb),
            :commit, :lock,
            :shap_bg, :ref_hash,
            'NOT_APPROVED'
        ) RETURNING id
    """), {
        "tag": version_tag,
        "path": str(artefact_path),
        "sha": artefact_sha256,
        "manifest": dataset_manifest_ref,
        "prep": PREPROCESSING_VERSION,
        "schema": FEATURE_SCHEMA_VERSION,
        "mtype": model_type,
        "params": json.dumps(parameters),
        "metrics": json.dumps(metrics),
        "commit": code_commit,
        "lock": lockfile_hash,
        "shap_bg": str(shap_background_path) if shap_background_path else None,
        "ref_hash": reference_prediction_hash,
    })
    release_id = str(row.scalar())
    db.commit()
    return release_id


# ── Loading ───────────────────────────────────────────────────────────────────

class ModelUnavailableError(Exception):
    """Raised when no approved model is available. Caller MUST route to manual assessment."""
    pass


class ChecksumMismatchError(Exception):
    """Raised when artefact checksum does not match the registry. Never load the file."""
    pass


class VersionMismatchError(Exception):
    """Raised when schema or preprocessing version does not match the loaded model."""
    pass


def load_approved_model(db: Session) -> tuple[Any, dict]:
    """
    Load the most recently APPROVED model release.

    1. Queries for the latest approved, non-retired release.
    2. Verifies artefact SHA-256 BEFORE loading (joblib/pickle can exec code).
    3. Verifies feature_schema_version and preprocessing_version match constants.
    4. Returns (pipeline, release_metadata).

    Raises:
        ModelUnavailableError: if no approved model exists. Caller must NOT fabricate
                               a prediction — route application to PENDING_MANUAL_ASSESSMENT.
        ChecksumMismatchError: artefact tampered or corrupted. Do not load.
        VersionMismatchError: model was trained with a different schema/preprocessing.
    """
    row = db.execute(text("""
        SELECT id, artefact_path, artefact_sha256, feature_schema_version,
               preprocessing_version, model_type, metrics, version_tag,
               shap_background_path, ref_prediction_hash
        FROM model_releases
        WHERE approval_status = 'APPROVED'
        ORDER BY approved_at DESC
        LIMIT 1
    """)).first()

    if row is None:
        raise ModelUnavailableError(
            "No approved model found in registry. "
            "A model must be explicitly approved before it can produce predictions. "
            "Route application to PENDING_MANUAL_ASSESSMENT."
        )

    release_id, artefact_path, stored_sha, schema_ver, prep_ver, model_type, \
        metrics, version_tag, shap_bg_path, ref_hash = row

    # ── Checksum verification (before ANY file read) ──────────────────────────
    path = Path(artefact_path)
    if not path.is_absolute() and not path.exists():
        # Resolve relative to repo root when invoked from backend/ cwd
        repo_path = Path(__file__).resolve().parents[2] / path
        if repo_path.exists():
            path = repo_path
    if not path.exists():
        raise ModelUnavailableError(
            f"Artefact file not found: {artefact_path}. "
            "Route to PENDING_MANUAL_ASSESSMENT."
        )
    actual_sha = _sha256(path)
    if actual_sha != stored_sha:
        raise ChecksumMismatchError(
            f"Artefact SHA-256 mismatch for release {version_tag}. "
            f"Registry: {stored_sha}. File: {actual_sha}. "
            "File may have been tampered with or corrupted. Do not load."
        )

    # ── Version compatibility ──────────────────────────────────────────────────
    if schema_ver != FEATURE_SCHEMA_VERSION:
        raise VersionMismatchError(
            f"Model was trained with feature schema '{schema_ver}', "
            f"but current schema is '{FEATURE_SCHEMA_VERSION}'. "
            "Redeploy or retrain."
        )
    if prep_ver != PREPROCESSING_VERSION:
        raise VersionMismatchError(
            f"Model was trained with preprocessing '{prep_ver}', "
            f"but current preprocessing is '{PREPROCESSING_VERSION}'. "
            "Retrain with the current preprocessing pipeline."
        )

    # ── Load ──────────────────────────────────────────────────────────────────
    pipeline = joblib.load(path)

    metadata = {
        "release_id": str(release_id),
        "version_tag": version_tag,
        "model_type": model_type,
        "feature_schema_version": schema_ver,
        "preprocessing_version": prep_ver,
        "metrics": metrics,
        "shap_background_path": shap_bg_path,
        "reference_prediction_hash": ref_hash,
    }
    return pipeline, metadata


# ── Reference prediction reproduction ─────────────────────────────────────────

def verify_reference_prediction(pipeline: Any, expected_hash: str, include_ext: bool = False) -> bool:
    """
    Re-run the pipeline on the fixed synthetic reference input and verify the hash.
    Returns True if hashes match; False if the model's output has drifted.
    This check runs at registration and can be re-run at any time.
    """
    import pandas as pd
    ref_input = pd.DataFrame([{
        "NAME_CONTRACT_TYPE": "Cash loans", "AMT_CREDIT": 250000.0,
        "AMT_INCOME_TOTAL": 135000.0, "AMT_ANNUITY": 15000.0,
        "AMT_GOODS_PRICE": 220000.0, "FLAG_OWN_CAR": "N", "FLAG_OWN_REALTY": "Y",
        "OWN_CAR_AGE": None, "CNT_CHILDREN": 0, "CNT_FAM_MEMBERS": 2.0,
        "NAME_FAMILY_STATUS": "Married", "NAME_INCOME_TYPE": "Working",
        "DAYS_EMPLOYED": -1800.0, "OCCUPATION_TYPE": "Laborers",
        "ORGANIZATION_TYPE": "Business Entity Type 3",
        "NAME_EDUCATION_TYPE": "Secondary / secondary special",
        "NAME_HOUSING_TYPE": "House / apartment", "DAYS_ID_PUBLISH": -2000.0,
        "FLAG_WORK_PHONE": 1, "FLAG_PHONE": 0, "FLAG_EMAIL": 0,
        "REGION_RATING_CLIENT": 2, "REG_CITY_NOT_WORK_CITY": 0,
        "LIVE_CITY_NOT_WORK_CITY": 0, "CREDIT_INCOME_RATIO": 250000 / 135000,
        "ANNUITY_INCOME_RATIO": 15000 / 135000, "CREDIT_GOODS_RATIO": 250000 / 220000,
    }])
    if include_ext:
        ref_input["EXT_SOURCE_1"] = 0.5
        ref_input["EXT_SOURCE_2"] = 0.5
        ref_input["EXT_SOURCE_3"] = 0.5
    prob = float(pipeline.predict_proba(ref_input)[:, 1][0])
    actual_hash = hashlib.sha256(
        json.dumps({"prob": prob}, sort_keys=True).encode()
    ).hexdigest()
    return actual_hash == expected_hash
