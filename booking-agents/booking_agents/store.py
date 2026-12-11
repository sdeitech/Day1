"""Storage for conversations, appointments and orders.

- No DATABASE_URL: a local SQLite file (BOOKING_DB, default bookings.db). Good for one server.
- DATABASE_URL=postgresql://...: PostgreSQL. Use this to run many app servers at once.

A unique index on (business, slot_key) for confirmed records means two
servers can never book the same doctor slot, even at the same instant.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from typing import Any

SCHEMA = [
    """CREATE TABLE IF NOT EXISTS conversations (
        business   TEXT NOT NULL,
        session_id TEXT NOT NULL,
        messages   TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (business, session_id))""",
    """CREATE TABLE IF NOT EXISTS records (
        id         TEXT PRIMARY KEY,
        business   TEXT NOT NULL,
        kind       TEXT NOT NULL,
        status     TEXT NOT NULL,
        phone      TEXT NOT NULL,
        slot_key   TEXT,
        data       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL)""",
    "CREATE INDEX IF NOT EXISTS records_phone ON records (business, phone)",
    "CREATE INDEX IF NOT EXISTS records_status ON records (business, status)",
    """CREATE UNIQUE INDEX IF NOT EXISTS records_slot ON records (business, slot_key)
        WHERE status = 'confirmed' AND slot_key IS NOT NULL""",
]

COLS = ["id", "business", "kind", "status", "phone", "slot_key", "data", "created_at", "updated_at"]


class SlotTaken(Exception):
    """Another confirmed record already holds this slot."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def normalize_phone(phone: str) -> str:
    digits = "".join(c for c in phone if c.isdigit())
    return digits[-10:] if len(digits) >= 10 else digits


class Store:
    def __init__(self, path: str | None = None, url: str | None = None):
        self.url = url if url is not None else (None if path else os.environ.get("DATABASE_URL"))
        self.path = path or os.environ.get("BOOKING_DB", "bookings.db")
        self.pg = bool(self.url and self.url.startswith(("postgres://", "postgresql://")))
        self._local = threading.local()
        self._lock = threading.Lock()  # SQLite only
        if self.pg:
            import psycopg  # noqa: F401  (fail early if missing)
            self._integrity = __import__("psycopg").errors.UniqueViolation
        else:
            self._sqlite = sqlite3.connect(self.path, check_same_thread=False)
            self._integrity = sqlite3.IntegrityError
        for stmt in SCHEMA:
            self._exec(stmt)

    # ---- low level -------------------------------------------------------
    def _conn(self):
        if not self.pg:
            return self._sqlite
        conn = getattr(self._local, "conn", None)
        if conn is None or conn.closed:
            import psycopg
            conn = psycopg.connect(self.url, autocommit=True)
            self._local.conn = conn
        return conn

    def _exec(self, sql: str, args: tuple | list = (), fetch: bool = False):
        if self.pg:
            sql = sql.replace("?", "%s")
            with self._conn().cursor() as cur:
                cur.execute(sql, args)
                return cur.fetchall() if fetch else None
        with self._lock:
            cur = self._sqlite.execute(sql, args)
            rows = cur.fetchall() if fetch else None
            self._sqlite.commit()
            return rows

    # ---- conversations -------------------------------------------------
    def load_messages(self, business: str, session_id: str) -> list[dict]:
        rows = self._exec("SELECT messages FROM conversations WHERE business=? AND session_id=?",
                          (business, session_id), fetch=True)
        return json.loads(rows[0][0]) if rows else []

    def save_messages(self, business: str, session_id: str, messages: list[dict]) -> None:
        self._exec(
            "INSERT INTO conversations (business, session_id, messages, updated_at) VALUES (?,?,?,?) "
            "ON CONFLICT (business, session_id) DO UPDATE SET messages=excluded.messages, updated_at=excluded.updated_at",
            (business, session_id, json.dumps(messages), _now()))

    def reset_session(self, business: str, session_id: str) -> None:
        self._exec("DELETE FROM conversations WHERE business=? AND session_id=?", (business, session_id))

    # ---- bookings / orders ---------------------------------------------
    def create_record(self, business: str, kind: str, phone: str, data: dict[str, Any],
                      slot_key: str | None = None) -> dict:
        rid = f"{'APT' if kind == 'appointment' else 'ORD'}-{uuid.uuid4().hex[:6].upper()}"
        now = _now()
        try:
            self._exec(f"INSERT INTO records ({','.join(COLS)}) VALUES (?,?,?,?,?,?,?,?,?)",
                       (rid, business, kind, "confirmed", normalize_phone(phone), slot_key,
                        json.dumps(data), now, now))
        except self._integrity:
            raise SlotTaken(slot_key)
        return self.get_record(business, rid)  # type: ignore[return-value]

    def get_record(self, business: str, rid: str) -> dict | None:
        rows = self._exec(f"SELECT {','.join(COLS)} FROM records WHERE business=? AND id=?",
                          (business, rid.strip().upper()), fetch=True)
        return self._row(rows[0]) if rows else None

    def find_records(self, business: str, phone: str | None = None, status: str | None = None,
                     kind: str | None = None, limit: int = 500) -> list[dict]:
        sql, args = f"SELECT {','.join(COLS)} FROM records WHERE business=?", [business]
        for col, val in (("phone", normalize_phone(phone) if phone else None), ("status", status), ("kind", kind)):
            if val:
                sql += f" AND {col}=?"
                args.append(val)
        sql += f" ORDER BY created_at DESC LIMIT {int(limit)}"
        return [self._row(r) for r in self._exec(sql, args, fetch=True)]

    def taken_slots(self, business: str, prefix: str) -> set[str]:
        rows = self._exec("SELECT slot_key FROM records WHERE business=? AND status='confirmed' AND slot_key LIKE ?",
                          (business, prefix + "%"), fetch=True)
        return {r[0] for r in rows}

    def update_record(self, business: str, rid: str, *, status: str | None = None,
                      data: dict | None = None, slot_key: str | None = None) -> dict | None:
        rec = self.get_record(business, rid)
        if not rec:
            return None
        new_data = {**rec["data"], **(data or {})}
        new_slot = slot_key if slot_key is not None else rec["slot_key"]
        try:
            self._exec("UPDATE records SET status=?, slot_key=?, data=?, updated_at=? WHERE id=?",
                       (status or rec["status"], new_slot, json.dumps(new_data), _now(), rec["id"]))
        except self._integrity:
            raise SlotTaken(new_slot)
        return self.get_record(business, rid)

    @staticmethod
    def _row(row) -> dict:
        d = dict(zip(COLS, row))
        d["data"] = json.loads(d["data"])
        return d
