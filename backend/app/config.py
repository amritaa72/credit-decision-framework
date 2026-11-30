"""Settings come only from the environment. There are deliberately NO defaults for secrets:
the app refuses to start without them (fail closed rather than run with a guessable key)."""
from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

# .env lives at the repo root (one level above backend/)
_ENV_FILE = Path(__file__).parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=str(_ENV_FILE), extra="ignore")
    database_url: str                 # runtime role cdf_app (restricted grants)
    audit_hmac_key: str               # HMAC key for the audit chain; keep outside the DB
    session_ttl_minutes: int = 30
    login_max_failures: int = 5
    login_window_seconds: int = 900


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if len(s.audit_hmac_key) < 32:
        raise RuntimeError("AUDIT_HMAC_KEY must be at least 32 characters")
    return s
