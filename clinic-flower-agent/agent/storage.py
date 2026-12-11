"""Persistent storage: one SQLite file (Python's built-in sqlite3, no server needed).

Each record is a JSON document keyed by (kind, id), e.g. ("appointment", "APT-1A2B3C4D"),
("order", "FLR-..."), ("cart", "<user_id>"), ("stock", "FL002"), ("notification", "NTF-..."),
("conversation", "<uuid>"). Default location: .agent_state/data.db
"""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS records (
    kind       TEXT NOT NULL,
    id         TEXT NOT NULL,
    user_id    TEXT,
    data       TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (kind, id)
);
CREATE INDEX IF NOT EXISTS idx_records_kind_user ON records (kind, user_id);
"""


class Store:
    def __init__(self, path: Path | str):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._db = sqlite3.connect(self.path, check_same_thread=False)
        self._db.executescript(SCHEMA)
        self._db.commit()

    def put(self, kind: str, id: str, data: Any, user_id: str | None = None) -> None:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock:
            self._db.execute(
                "INSERT INTO records (kind, id, user_id, data, updated_at) VALUES (?, ?, ?, ?, ?) "
                "ON CONFLICT(kind, id) DO UPDATE SET user_id=excluded.user_id, data=excluded.data, "
                "updated_at=excluded.updated_at",
                (kind, id, user_id, json.dumps(data, default=str, ensure_ascii=False), now))
            self._db.commit()

    def get(self, kind: str, id: str) -> Any | None:
        with self._lock:
            row = self._db.execute("SELECT data FROM records WHERE kind=? AND id=?", (kind, id)).fetchone()
        return json.loads(row[0]) if row else None

    def all(self, kind: str, user_id: str | None = None) -> list[dict[str, Any]]:
        """Records of one kind, newest first, as {"id", "user_id", "updated_at", "data"}."""
        sql, args = "SELECT id, user_id, updated_at, data FROM records WHERE kind=?", [kind]
        if user_id is not None:
            sql, args = sql + " AND user_id=?", args + [user_id]
        with self._lock:
            rows = self._db.execute(sql + " ORDER BY updated_at DESC", args).fetchall()
        return [{"id": r[0], "user_id": r[1], "updated_at": r[2], "data": json.loads(r[3])} for r in rows]

    def delete(self, kind: str, id: str) -> None:
        with self._lock:
            self._db.execute("DELETE FROM records WHERE kind=? AND id=?", (kind, id))
            self._db.commit()

    def clear(self) -> None:
        with self._lock:
            self._db.execute("DELETE FROM records")
            self._db.commit()

    def close(self) -> None:
        with self._lock:
            self._db.close()


class NullStore:
    """Keeps nothing; used when persistence is switched off (e.g. AGENT_PERSIST=false)."""

    def put(self, *a, **k): pass
    def get(self, *a, **k): return None
    def all(self, *a, **k): return []
    def delete(self, *a, **k): pass
    def clear(self): pass
    def close(self): pass
