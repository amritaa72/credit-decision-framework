import hashlib, secrets, threading, time
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, InvalidHashError

_ph = PasswordHasher()  # Argon2id, library defaults
_DUMMY = _ph.hash("dummy-password-for-timing")


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(pw: str, stored: str | None) -> bool:
    """Always performs one Argon2 verification, even for unknown users (timing parity)."""
    try:
        return _ph.verify(stored or _DUMMY, pw) and stored is not None
    except (VerifyMismatchError, InvalidHashError):
        return False


def new_token() -> tuple[str, str]:
    t = secrets.token_urlsafe(32)
    return t, token_hash(t)


def token_hash(t: str) -> str:
    # Only the SHA-256 of the session token is stored, so a DB leak does not yield live sessions.
    return hashlib.sha256(t.encode()).hexdigest()


class LoginLimiter:
    """In-memory sliding window per (client, email). LIMITATION: per-process; use a shared
    store (Redis/DB) if the backend is ever run with more than one worker."""
    def __init__(self):
        self._f: dict[str, list[float]] = {}
        self._l = threading.Lock()

    def _prune(self, k, window):
        now = time.monotonic()
        self._f[k] = [t for t in self._f.get(k, []) if now - t < window]

    def blocked(self, k, maxn, window) -> bool:
        with self._l:
            self._prune(k, window)
            return len(self._f[k]) >= maxn

    def fail(self, k, window):
        with self._l:
            self._prune(k, window)
            self._f[k].append(time.monotonic())

    def reset(self):
        with self._l:
            self._f.clear()


limiter = LoginLimiter()
