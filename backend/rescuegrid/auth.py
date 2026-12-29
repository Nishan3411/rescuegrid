"""Accounts, sessions and roles."""

from __future__ import annotations

import hashlib
import secrets
import time
from collections import defaultdict, deque

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from .store import Store

RIGHTS = {
    "observer": {"view"},
    "operator": {"view", "verify", "plan", "start"},
    "commander": {"view", "verify", "plan", "start", "approve", "configure"},
    "admin": {"view", "users"},
}
DEMO_USERS = {"observer": "observer", "operator": "operator", "commander": "commander", "admin": "admin"}


class AuthError(Exception):
    pass


class TooManyAttempts(AuthError):
    pass


class Auth:
    MAX_FAILS, WINDOW = 6, 300.0

    def __init__(self, store: Store, session_hours: float):
        self.store, self.ttl = store, session_hours * 3600
        self.ph = PasswordHasher()
        self._dummy = self.ph.hash(secrets.token_hex(8))
        self._fails: dict[str, deque[float]] = defaultdict(deque)

    def bootstrap(self, password: str = "") -> dict[str, str]:
        """Create the demo accounts on first run. Returns their passwords once."""
        if self.store.one("SELECT 1 FROM users LIMIT 1"):
            return {}
        out = {}
        for name, role in DEMO_USERS.items():
            out[name] = password or secrets.token_urlsafe(9)
            self.create(name, out[name], role, actor="system")
        return out

    def create(self, username: str, password: str, role: str, actor: str) -> None:
        if role not in RIGHTS:
            raise ValueError("unknown role")
        if not (3 <= len(username) <= 40 and username.replace("-", "").replace("_", "").isalnum()):
            raise ValueError("username must be 3-40 letters, digits, - or _")
        if not 10 <= len(password) <= 200:
            raise ValueError("password must be 10-200 characters")
        if self.store.one("SELECT 1 FROM users WHERE username=?", (username,)):
            raise ValueError("username already exists")
        with self.store.tx():
            self.store.run("INSERT INTO users(username,role,pw_hash) VALUES(?,?,?)", (username, role, self.ph.hash(password)))
            self.store.audit(actor, "user.create", username, role=role)

    def login(self, username: str, password: str, client: str) -> str:
        key, now = f"{client}|{username.lower()}", time.monotonic()
        q = self._fails[key]
        while q and now - q[0] > self.WINDOW:
            q.popleft()
        if len(q) >= self.MAX_FAILS:
            raise TooManyAttempts("too many failed sign-ins; wait five minutes")
        u = self.store.one("SELECT * FROM users WHERE username=? AND disabled=0", (username,))
        try:
            # Verify against a dummy hash for unknown users to keep timing similar.
            self.ph.verify(u["pw_hash"] if u else self._dummy, password)
            if not u:
                raise VerifyMismatchError
        except (VerifyMismatchError, InvalidHashError):
            q.append(now)
            raise AuthError("wrong username or password") from None
        self._fails.pop(key, None)
        token = secrets.token_urlsafe(32)
        with self.store.tx():
            self.store.run("DELETE FROM sessions WHERE expires < ?", (time.time(),))
            self.store.run("INSERT INTO sessions VALUES(?,?,?)", (_digest(token), u["id"], time.time() + self.ttl))
            self.store.audit(u["username"], "login", u["username"])
        return token

    def user(self, token: str | None) -> dict | None:
        if not token:
            return None
        return self.store.one(
            "SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id=s.user_id "
            "WHERE s.token_hash=? AND s.expires>? AND u.disabled=0", (_digest(token), time.time()))

    def logout(self, token: str) -> None:
        self.store.run("DELETE FROM sessions WHERE token_hash=?", (_digest(token),))

    def disable(self, username: str, actor: str) -> None:
        with self.store.tx():
            u = self.store.one("SELECT id FROM users WHERE username=?", (username,))
            if not u:
                raise ValueError("no such user")
            self.store.run("UPDATE users SET disabled=1 WHERE id=?", (u["id"],))
            self.store.run("DELETE FROM sessions WHERE user_id=?", (u["id"],))
            self.store.audit(actor, "user.disable", username)


def can(role: str, right: str) -> bool:
    return right in RIGHTS.get(role, set())


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
