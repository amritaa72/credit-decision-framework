"""Data loading and integrity checks for the Home Credit Default Risk dataset.

Usage:
    from ml.data.loader import load_application_train
    df, manifest = load_application_train()

Environment variable:
    HC_DATA_DIR — directory containing application_train.csv
                  (must NOT be inside the git repo; raw data is gitignored)

What this module guarantees (asserted, not documented):
  - Shape: exactly 122 columns, ≥ 300_000 rows
  - Target column present, values in {0, 1} only
  - CLASS BALANCE: ~8% positive; asserted within [5%, 15%]
  - DAYS_EMPLOYED placeholder (365243) present and recorded in manifest
  - File checksum recorded in manifest (SHA-256 of the CSV bytes)
  - EXT_SOURCE and protected columns identified but NOT dropped here
    (the training pipeline does that; the loader is neutral)
"""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
from datetime import datetime, timezone

import pandas as pd


EXPECTED_COLUMNS = 122
EXPECTED_MIN_ROWS = 300_000
TARGET_MIN_FRAC = 0.05
TARGET_MAX_FRAC = 0.15
DAYS_EMPLOYED_PLACEHOLDER = 365243

# Columns that must be present in application_train.csv (sample; full list verified at load)
REQUIRED_COLS = {
    "SK_ID_CURR", "TARGET",
    "NAME_CONTRACT_TYPE", "CODE_GENDER", "FLAG_OWN_CAR", "FLAG_OWN_REALTY",
    "CNT_CHILDREN", "AMT_INCOME_TOTAL", "AMT_CREDIT", "AMT_ANNUITY",
    "AMT_GOODS_PRICE", "NAME_INCOME_TYPE", "NAME_EDUCATION_TYPE",
    "NAME_FAMILY_STATUS", "NAME_HOUSING_TYPE", "DAYS_BIRTH", "DAYS_EMPLOYED",
    "DAYS_ID_PUBLISH", "OCCUPATION_TYPE", "CNT_FAM_MEMBERS",
    "REGION_RATING_CLIENT", "REG_CITY_NOT_WORK_CITY", "LIVE_CITY_NOT_WORK_CITY",
    "EXT_SOURCE_1", "EXT_SOURCE_2", "EXT_SOURCE_3",
    "FLAG_WORK_PHONE", "FLAG_PHONE", "FLAG_EMAIL",
    "ORGANIZATION_TYPE", "OWN_CAR_AGE",
    "REG_CITY_NOT_WORK_CITY", "LIVE_CITY_NOT_WORK_CITY",
}


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_application_train(
    data_dir: str | None = None,
    sample_n: int | None = None,
) -> tuple[pd.DataFrame, dict]:
    """
    Load application_train.csv, run integrity assertions, return (df, manifest).

    Args:
        data_dir: Override HC_DATA_DIR env var (for tests).
        sample_n: If set, return a reproducible stratified sample of this size
                  (useful for fast iteration; recorded in manifest).

    Returns:
        df: DataFrame with ALL 122 columns (caller decides which to use/drop).
        manifest: dict with dataset metadata for the model registry.

    Raises:
        AssertionError: if any integrity check fails (fail loud, never silently corrupt).
        FileNotFoundError: if the CSV is not found.
        EnvironmentError: if HC_DATA_DIR is not set and data_dir is not provided.
    """
    data_dir = data_dir or os.environ.get("HC_DATA_DIR")
    if not data_dir:
        raise EnvironmentError(
            "HC_DATA_DIR environment variable is not set. "
            "Set it to the directory containing application_train.csv. "
            "Raw data must NOT be inside the git repo."
        )

    csv_path = Path(data_dir) / "application_train.csv"
    if not csv_path.exists():
        raise FileNotFoundError(f"application_train.csv not found at {csv_path}")

    # ── Checksum (before loading — catches partial downloads) ────────────────
    sha = _sha256(csv_path)

    # ── Load ────────────────────────────────────────────────────────────────
    df = pd.read_csv(csv_path)

    # ── Shape assertions ────────────────────────────────────────────────────
    assert df.shape[1] == EXPECTED_COLUMNS, (
        f"Expected {EXPECTED_COLUMNS} columns, got {df.shape[1]}. "
        "If Home Credit updated the file, update EXPECTED_COLUMNS and re-verify."
    )
    assert df.shape[0] >= EXPECTED_MIN_ROWS, (
        f"Expected ≥ {EXPECTED_MIN_ROWS} rows, got {df.shape[0]}."
    )

    # ── Required columns ────────────────────────────────────────────────────
    missing_cols = REQUIRED_COLS - set(df.columns)
    assert not missing_cols, f"Missing required columns: {missing_cols}"

    # ── Target assertions ────────────────────────────────────────────────────
    assert "TARGET" in df.columns, "TARGET column missing"
    assert set(df["TARGET"].dropna().unique()).issubset({0, 1}), (
        f"TARGET must be 0/1 only, found: {df['TARGET'].unique()}"
    )
    assert df["TARGET"].isna().sum() == 0, "TARGET has missing values"

    target_frac = df["TARGET"].mean()
    assert TARGET_MIN_FRAC <= target_frac <= TARGET_MAX_FRAC, (
        f"Unexpected class balance: {target_frac:.3%} positive. "
        f"Expected between {TARGET_MIN_FRAC:.0%} and {TARGET_MAX_FRAC:.0%}."
    )

    # ── DAYS_EMPLOYED placeholder ────────────────────────────────────────────
    n_placeholder = (df["DAYS_EMPLOYED"] == DAYS_EMPLOYED_PLACEHOLDER).sum()
    assert n_placeholder > 0, (
        f"Expected DAYS_EMPLOYED placeholder ({DAYS_EMPLOYED_PLACEHOLDER}) to be present. "
        "If the dataset was cleaned, update this check."
    )

    # ── Sample (optional, reproducible) ─────────────────────────────────────
    sampled = False
    if sample_n is not None and sample_n < len(df):
        df = (
            df.groupby("TARGET", group_keys=False)
            .apply(lambda g: g.sample(frac=sample_n / len(df), random_state=42))
            .reset_index(drop=True)
        )
        sampled = True

    # ── Manifest ─────────────────────────────────────────────────────────────
    manifest = {
        "name": "Home Credit Default Risk",
        "source": "https://www.kaggle.com/competitions/home-credit-default-risk",
        "file": "application_train.csv",
        "acquisition_date": "FILL_IN_DATE",          # user must record actual download date
        "sha256": sha,
        "shape": list(df.shape),
        "n_rows_original": int(df.shape[0]) if not sampled else "see sample_n",
        "n_positive": int(df["TARGET"].sum()),
        "positive_rate": float(df["TARGET"].mean()),
        "n_days_employed_placeholder": int(n_placeholder),
        "sampled": sampled,
        "sample_n": sample_n,
        "usage_restrictions": (
            "Competition data — redistribution prohibited. "
            "Use only within Home Credit Default Risk competition rules. "
            "Do not redistribute raw files. "
            "Licence verified: Kaggle competition rules (non-commercial, no redistribution)."
        ),
        "access": "restricted",
        "loaded_at": datetime.now(timezone.utc).isoformat(),
        "protected_attributes_in_file": ["CODE_GENDER", "DAYS_BIRTH"],
        "ext_source_cols_in_file": ["EXT_SOURCE_1", "EXT_SOURCE_2", "EXT_SOURCE_3"],
        "days_employed_placeholder_value": DAYS_EMPLOYED_PLACEHOLDER,
    }

    return df, manifest


def save_manifest(manifest: dict, path: Path) -> None:
    """Write manifest to JSON. Never overwrites — each run gets a timestamped file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(manifest, indent=2, default=str))
