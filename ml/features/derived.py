"""Derived feature computation — computed server-side from submitted fields.

These features MUST NOT be accepted from the client (extra='forbid' in ApplicationData).
They are computed here and appended to the feature dict before the model sees it.

Version: hc-preproc-v1
"""
from __future__ import annotations
import math


def compute_derived(data: dict) -> dict:
    """
    Compute derived features from raw submitted fields.
    Returns a NEW dict (original is not mutated) containing all original fields
    plus computed derived fields.

    Derived fields:
      CREDIT_INCOME_RATIO    = AMT_CREDIT / AMT_INCOME_TOTAL
      ANNUITY_INCOME_RATIO   = AMT_ANNUITY / AMT_INCOME_TOTAL  (None if AMT_ANNUITY is None)
      CREDIT_GOODS_RATIO     = AMT_CREDIT / AMT_GOODS_PRICE    (None if AMT_GOODS_PRICE is None or 0)
    """
    out = dict(data)
    income = data.get("AMT_INCOME_TOTAL")
    credit = data.get("AMT_CREDIT")
    annuity = data.get("AMT_ANNUITY")
    goods = data.get("AMT_GOODS_PRICE")

    out["CREDIT_INCOME_RATIO"] = (
        credit / income if (income and income > 0 and credit is not None) else None
    )
    out["ANNUITY_INCOME_RATIO"] = (
        annuity / income if (income and income > 0 and annuity is not None) else None
    )
    out["CREDIT_GOODS_RATIO"] = (
        credit / goods if (goods and goods > 0 and credit is not None) else None
    )
    return out


def preprocess_days_employed(value) -> float | None:
    """
    365243 is the Home Credit placeholder for 'not employed / pensioner'.
    Treat it as missing (None). Any positive value is also invalid; treat as None.
    Verified against HomeCredit_columns_description.csv and data inspection.
    """
    if value is None:
        return None
    try:
        v = float(value)
    except (TypeError, ValueError):
        return None
    if v >= 0:   # 365243 placeholder OR invalid positive → missing
        return None
    return v
