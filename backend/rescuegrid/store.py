"""SQLite persistence.

The approval rule is enforced twice: in the service layer, which returns useful
errors, and here by triggers, so that no code path (or bug) can activate a
mission that a second person has not approved in its current form.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

# Tables that only add something do not raise the version: an older program can still open the file.
SCHEMA_VERSION = 1

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK(role IN ('observer','operator','commander','admin')),
  pw_hash TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires REAL NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS teams(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('vehicle','boat')),
  seats INTEGER NOT NULL, kits INTEGER NOT NULL, base_name TEXT NOT NULL,
  x REAL NOT NULL, y REAL NOT NULL);
CREATE TABLE IF NOT EXISTS clips(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('synthetic','real','upload')),
  video TEXT NOT NULL, telemetry TEXT, credit TEXT NOT NULL DEFAULT '', hour REAL NOT NULL, stage REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('ready','processing','done','failed')),
  stats TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS detections(
  id INTEGER PRIMARY KEY, clip_id INTEGER NOT NULL REFERENCES clips(id), track INTEGER NOT NULL,
  score REAL NOT NULL, mean_score REAL NOT NULL, sightings INTEGER NOT NULL,
  t_first REAL NOT NULL, t_last REAL NOT NULL, t_best REAL NOT NULL, box TEXT NOT NULL, trail TEXT NOT NULL,
  x REAL, y REAL, radius95 REAL, location_source TEXT NOT NULL CHECK(location_source IN ('projected','operator','none')),
  water_depth REAL, crop BLOB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','rejected')),
  reviewed_by TEXT, reviewed_at TEXT, note TEXT NOT NULL DEFAULT '', incident_id INTEGER REFERENCES incidents(id));
CREATE TABLE IF NOT EXISTS incidents(
  id INTEGER PRIMARY KEY, x REAL NOT NULL, y REAL NOT NULL, radius95 REAL, people INTEGER NOT NULL CHECK(people > 0),
  exposure TEXT NOT NULL, vulnerability TEXT NOT NULL, first_seen_hour REAL NOT NULL, source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','assigned','on_board','delivered','closed')),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS missions(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('rescue','survey')), team_id TEXT REFERENCES teams(id),
  title TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN
    ('pending','approved','rejected','cancelled','active','completed','aborted')),
  plan TEXT NOT NULL, plan_hash TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  approved_by TEXT, approved_at TEXT, approved_hash TEXT, decision_note TEXT NOT NULL DEFAULT '',
  started_by TEXT, started_at TEXT, finished_at TEXT, elapsed REAL NOT NULL DEFAULT 0, held TEXT);
CREATE TABLE IF NOT EXISTS audit(
  seq INTEGER PRIMARY KEY, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, subject TEXT NOT NULL,
  detail TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS track(
  mission_id INTEGER NOT NULL REFERENCES missions(id) ON DELETE CASCADE, hour REAL NOT NULL, elapsed REAL NOT NULL,
  held INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS track_mission ON track(mission_id, hour);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, audience TEXT NOT NULL, channel TEXT NOT NULL, body TEXT NOT NULL,
  x REAL, y REAL, radius REAL, hour REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','approved','withdrawn')),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT);

CREATE TRIGGER IF NOT EXISTS mission_starts_pending BEFORE INSERT ON missions
WHEN NEW.status <> 'pending' OR NEW.approved_by IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a mission must be created as pending'); END;

CREATE TRIGGER IF NOT EXISTS mission_needs_approval BEFORE UPDATE ON missions
WHEN NEW.status IN ('active','completed') AND (
  OLD.status NOT IN ('approved','active') OR NEW.approved_by IS NULL
  OR NEW.approved_by = NEW.created_by OR NEW.approved_hash IS NOT NEW.plan_hash)
BEGIN SELECT RAISE(ABORT, 'mission has no valid approval'); END;

CREATE TRIGGER IF NOT EXISTS mission_plan_frozen BEFORE UPDATE OF plan, plan_hash, created_by ON missions
WHEN NEW.plan <> OLD.plan OR NEW.plan_hash <> OLD.plan_hash OR NEW.created_by <> OLD.created_by
BEGIN SELECT RAISE(ABORT, 'a submitted plan cannot be edited'); END;

CREATE TRIGGER IF NOT EXISTS detection_starts_pending BEFORE INSERT ON detections
WHEN NEW.status <> 'pending' OR NEW.incident_id IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'a detection must start unverified'); END;

CREATE TRIGGER IF NOT EXISTS detection_needs_reviewer BEFORE UPDATE ON detections
WHEN NEW.status <> 'pending' AND NEW.reviewed_by IS NULL
BEGIN SELECT RAISE(ABORT, 'a decision needs a reviewer'); END;

CREATE TRIGGER IF NOT EXISTS message_starts_draft BEFORE INSERT ON messages
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'a message must start as a draft'); END;

CREATE TRIGGER IF NOT EXISTS message_needs_second_person BEFORE UPDATE ON messages
WHEN NEW.status = 'approved' AND (
  OLD.status <> 'draft' OR NEW.decided_by IS NULL OR NEW.decided_by = OLD.created_by
  OR NEW.body <> OLD.body OR NEW.created_by <> OLD.created_by)
BEGIN SELECT RAISE(ABORT, 'message has no valid approval'); END;

CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit
BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit
BEGIN SELECT RAISE(ABORT, 'the audit log is append-only'); END;
"""

# These pairs reference each other, so rows are inserted with NULL links first.
JSON_COLUMNS = {"plan", "stats", "box", "trail", "detail"}


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def plan_digest(plan_json: str) -> str:
    return hashlib.sha256(plan_json.encode()).hexdigest()


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.db = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self._depth = 0
        self.db.executescript("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;")
        version = self.db.execute("PRAGMA user_version").fetchone()[0]
        if version > SCHEMA_VERSION:
            raise RuntimeError(f"database schema {version} is newer than this program ({SCHEMA_VERSION})")
        self.db.executescript(SCHEMA)
        self.db.execute(f"PRAGMA user_version={SCHEMA_VERSION}")

    @contextmanager
    def tx(self):
        """Serialised write transaction; nested use joins the outer one."""
        with self.lock:
            if self._depth == 0:
                self.db.execute("BEGIN IMMEDIATE")
            self._depth += 1
            try:
                yield self
            except BaseException:
                self._depth -= 1
                if self._depth == 0:
                    self.db.execute("ROLLBACK")
                raise
            self._depth -= 1
            if self._depth == 0:
                self.db.execute("COMMIT")

    def all(self, sql: str, args=()) -> list[dict]:
        with self.lock:
            return [_row(r) for r in self.db.execute(sql, args).fetchall()]

    def one(self, sql: str, args=()) -> dict | None:
        with self.lock:
            r = self.db.execute(sql, args).fetchone()
        return _row(r) if r else None

    def run(self, sql: str, args=()) -> int:
        with self.lock:
            return self.db.execute(sql, args).lastrowid

    def get(self, key: str, default=None):
        r = self.one("SELECT value FROM settings WHERE key=?", (key,))
        return json.loads(r["value"]) if r else default

    def put(self, key: str, value) -> None:
        self.run("INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                 (key, json.dumps(value)))

    def audit(self, actor: str, action: str, subject: str, **detail) -> None:
        with self.tx():
            last = self.one("SELECT hash FROM audit ORDER BY seq DESC LIMIT 1")
            prev = last["hash"] if last else "0" * 64
            body = (now_iso(), actor, action, subject, json.dumps(detail, sort_keys=True))
            digest = hashlib.sha256("\x1f".join((prev, *body)).encode()).hexdigest()
            self.run("INSERT INTO audit(at,actor,action,subject,detail,prev,hash) VALUES(?,?,?,?,?,?,?)",
                     (*body, prev, digest))

    def verify_audit(self) -> bool:
        """Recompute the hash chain. Detects edits, not truncation of the tail."""
        prev = "0" * 64
        with self.lock:
            for r in self.db.execute("SELECT * FROM audit ORDER BY seq"):
                body = (r["at"], r["actor"], r["action"], r["subject"], r["detail"])
                if r["prev"] != prev or hashlib.sha256("\x1f".join((prev, *body)).encode()).hexdigest() != r["hash"]:
                    return False
                prev = r["hash"]
        return True

    def close(self) -> None:
        with self.lock:
            self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            self.db.close()


def _row(r: sqlite3.Row) -> dict:
    d = dict(r)
    for k in JSON_COLUMNS & d.keys():
        if isinstance(d[k], str):
            d[k] = json.loads(d[k])
    return d
