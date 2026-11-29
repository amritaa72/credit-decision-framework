from typing import Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field

FEATURE_SCHEMA_VERSION = "operational-v0-provisional"


class ApplicationData(BaseModel):
    """Operational feature schema (PROVISIONAL, Stage 1). Category codes come from the project
    brief; numeric ranges from the Statlog documentation as recalled -- both MUST be verified
    against the real dataset in Stage 2. extra='forbid' means the excluded protected attributes
    (personal_status_sex, foreign_worker, age, age_group) and any derived field cannot even be
    submitted: they are rejected with 422 rather than silently ignored."""
    model_config = ConfigDict(extra="forbid")
    duration: int = Field(ge=1, le=120, description="months")
    credit_amount: int = Field(gt=0, le=1_000_000)
    installment_rate: int = Field(ge=1, le=4)
    residents_since: int = Field(ge=1, le=4)
    existing_credits: int = Field(ge=1, le=4)
    maintenance_dependents: int = Field(ge=1, le=2)
    checking_status: Literal["A11", "A12", "A13", "A14"]
    credit_history: Literal["A30", "A31", "A32", "A33", "A34"]
    purpose: Literal["A40", "A41", "A42", "A43", "A44", "A45", "A46", "A48", "A49", "A410"]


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
