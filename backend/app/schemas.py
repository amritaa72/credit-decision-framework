"""Pydantic schema for Home Credit operational features (v1).

Generated from ml/schemas/operational_v1.json — that file is the SINGLE SOURCE OF TRUTH.
Do not add fields here manually; regenerate from the JSON schema.
See ml/schemas/build_schema.py for the generator.

FEATURE_SCHEMA_VERSION must match the version field in operational_v1.json.
extra='forbid' means:
  - Protected attributes (CODE_GENDER, DAYS_BIRTH) → rejected 422
  - EXT_SOURCE_1/2/3 → rejected 422
  - Derived fields (CREDIT_INCOME_RATIO, etc.) → rejected 422
  - Any unknown field → rejected 422
"""
from __future__ import annotations
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, EmailStr, Field

FEATURE_SCHEMA_VERSION = "operational-v1"


class ApplicationData(BaseModel):
    """Operational feature schema — Home Credit Default Risk, v1.

    This is not the full application_train.csv column set. It contains only:
      - Fields an applicant can plausibly supply and verify (applicant_suppliable=true)
      - Fields not in the protected_attributes list (CODE_GENDER, DAYS_BIRTH excluded)
      - Fields not in the ext_source_exclusion list (EXT_SOURCE_1/2/3 excluded)
    Derived fields (CREDIT_INCOME_RATIO, ANNUITY_INCOME_RATIO, CREDIT_GOODS_RATIO)
    are computed server-side by ml/features/derived.py and must NOT be submitted.

    Prototype: this produces a risk estimate, not a lending decision.
    """
    model_config = ConfigDict(extra="forbid")

    # ── Loan characteristics ───────────────────────────────────────────────
    NAME_CONTRACT_TYPE: Literal["Cash loans", "Revolving loans"] = Field(
        description="Whether the loan is a cash loan or revolving credit."
    )
    AMT_CREDIT: float = Field(gt=0, le=10_000_000, description="Credit amount requested.")
    AMT_INCOME_TOTAL: float = Field(gt=0, le=10_000_000, description="Declared annual income.")
    AMT_ANNUITY: Optional[float] = Field(default=None, ge=0, le=1_000_000,
                                          description="Monthly annuity payment. May be null.")
    AMT_GOODS_PRICE: Optional[float] = Field(default=None, ge=0, le=10_000_000,
                                              description="Goods price (consumer loans). Null for cash loans.")

    # ── Assets ─────────────────────────────────────────────────────────────
    FLAG_OWN_CAR: Literal["Y", "N"] = Field(description="Whether client owns a car.")
    FLAG_OWN_REALTY: Literal["Y", "N"] = Field(description="Whether client owns a house or flat.")
    OWN_CAR_AGE: Optional[float] = Field(default=None, ge=0, le=100,
                                          description="Car age in years. Null if FLAG_OWN_CAR=N.")

    # ── Family ─────────────────────────────────────────────────────────────
    CNT_CHILDREN: int = Field(ge=0, le=20, description="Number of children.")
    CNT_FAM_MEMBERS: Optional[float] = Field(default=None, ge=1, le=20,
                                              description="Total family members including client.")
    NAME_FAMILY_STATUS: Literal[
        "Single / not married", "Married", "Civil marriage",
        "Widow", "Separated", "Unknown"
    ] = Field(description="Marital / family status. Proxy risk: high (gender-correlated).")

    # ── Employment ─────────────────────────────────────────────────────────
    NAME_INCOME_TYPE: Literal[
        "Working", "State servant", "Commercial associate", "Pensioner",
        "Unemployed", "Student", "Businessman", "Maternity leave"
    ] = Field(description="Income type. Proxy risk: high (Maternity leave is gender-correlated).")
    DAYS_EMPLOYED: Optional[float] = Field(
        default=None, ge=-30000, le=0,
        description=(
            "Days before application person started current employment (negative). "
            "365243 in raw data means unemployed/pensioner — submit as null. "
            "0 or positive values are invalid and rejected."
        ),
    )
    OCCUPATION_TYPE: Optional[Literal[
        "Laborers", "Core staff", "Accountants", "Managers", "Drivers",
        "Sales staff", "Cleaning staff", "Cooking staff", "Private service staff",
        "Medicine staff", "Security staff", "High skill tech staff",
        "Waiters/barmen staff", "Low-skill Laborers", "Realty agents",
        "Secretaries", "IT staff", "HR staff"
    ]] = Field(default=None, description="Occupation type. May be null if not provided.")
    ORGANIZATION_TYPE: Literal[
        "Business Entity Type 3", "School", "Government", "Religion",
        "Other", "XNA", "Electricity", "Medicine", "Business Entity Type 2",
        "Self-employed", "Transport: type 2", "Construction",
        "Housing", "Kindergarten", "Trade: type 7", "Industry: type 11",
        "Military", "Services", "Security Ministries", "Transport: type 4",
        "Trade: type 3", "Industry: type 9", "Industry: type 3",
        "Security", "Trade: type 6", "Industry: type 2", "Transport: type 3",
        "Industry: type 7", "Postal", "Industry: type 4", "Agriculture",
        "Restaurant", "Culture", "Hotel", "Industry: type 1", "Police",
        "Industry: type 10", "Emergency", "Legal Services", "Advertising",
        "Trade: type 1", "Cleaning", "Industry: type 5", "Telecom",
        "Industry: type 12", "Trade: type 2", "Bank", "Insurance",
        "Trade: type 4", "Realtor", "Mobile", "Industry: type 6",
        "Industry: type 8", "Transport: type 1", "Trade: type 5",
        "Industry: type 13"
    ] = Field(description="Organisation type. Proxy risk: high.")

    # ── Education & Housing ─────────────────────────────────────────────────
    NAME_EDUCATION_TYPE: Literal[
        "Lower secondary", "Secondary / secondary special",
        "Incomplete higher", "Higher education", "Academic degree"
    ] = Field(description="Highest education level. Proxy risk: high.")
    NAME_HOUSING_TYPE: Literal[
        "House / apartment", "Rented apartment", "With parents",
        "Municipal apartment", "Office apartment", "Co-op apartment"
    ] = Field(description="Housing situation.")

    # ── Contact / identity ──────────────────────────────────────────────────
    DAYS_ID_PUBLISH: float = Field(ge=-30000, le=0,
                                   description="Days before application client changed ID document (negative).")
    FLAG_WORK_PHONE: Literal[0, 1] = Field(description="Provided work phone (1=yes).")
    FLAG_PHONE: Literal[0, 1] = Field(description="Provided home phone (1=yes).")
    FLAG_EMAIL: Literal[0, 1] = Field(description="Provided email (1=yes).")

    # ── Region ─────────────────────────────────────────────────────────────
    REGION_RATING_CLIENT: Literal[1, 2, 3] = Field(
        description="Regional rating (1=best, 3=worst). Proxy risk: medium."
    )
    REG_CITY_NOT_WORK_CITY: Literal[0, 1] = Field(
        description="Registration city ≠ work city."
    )
    LIVE_CITY_NOT_WORK_CITY: Literal[0, 1] = Field(
        description="Living city ≠ work city."
    )


# ── Auth schemas (unchanged from Stage 1) ─────────────────────────────────────

class RegisterIn(BaseModel):
    model_config = ConfigDict(extra="forbid")  # a client-supplied 'role' is rejected, not ignored
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)


class LoginIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(max_length=128)


class AdminCreateUserIn(RegisterIn):
    role: Literal["applicant", "officer", "admin"]
