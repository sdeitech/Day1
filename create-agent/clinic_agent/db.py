"""SQLite persistence: schema, connection helper and demo seed data.

Double-booking is prevented at the database level by partial UNIQUE indexes,
so correctness never depends on the LLM. All queries elsewhere are parameterised.
"""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS doctors (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    specialty   TEXT NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1
);

-- Weekly working hours. weekday: 0=Monday .. 6=Sunday. Times are 'HH:MM' clinic-local.
CREATE TABLE IF NOT EXISTS doctor_schedules (
    id          INTEGER PRIMARY KEY,
    doctor_id   INTEGER NOT NULL REFERENCES doctors(id),
    weekday     INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    start_time  TEXT NOT NULL,
    end_time    TEXT NOT NULL
);

-- Dates a doctor is unavailable (leave, conferences, holidays). date = 'YYYY-MM-DD'.
CREATE TABLE IF NOT EXISTS doctor_time_off (
    doctor_id   INTEGER NOT NULL REFERENCES doctors(id),
    date        TEXT NOT NULL,
    PRIMARY KEY (doctor_id, date)
);

CREATE TABLE IF NOT EXISTS patients (
    id              INTEGER PRIMARY KEY,
    full_name       TEXT NOT NULL,
    phone           TEXT NOT NULL UNIQUE,
    date_of_birth   TEXT NOT NULL,
    email           TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS appointments (
    id              INTEGER PRIMARY KEY,
    patient_id      INTEGER NOT NULL REFERENCES patients(id),
    doctor_id       INTEGER NOT NULL REFERENCES doctors(id),
    start_time      TEXT NOT NULL,          -- 'YYYY-MM-DD HH:MM' clinic-local
    end_time        TEXT NOT NULL,
    reason          TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
    created_at      TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_doctor_slot
    ON appointments(doctor_id, start_time) WHERE status = 'booked';
CREATE UNIQUE INDEX IF NOT EXISTS ux_patient_slot
    ON appointments(patient_id, start_time) WHERE status = 'booked';
CREATE INDEX IF NOT EXISTS ix_appointments_patient ON appointments(patient_id, status);

-- Requests for a human staff member to call the patient back.
CREATE TABLE IF NOT EXISTS handoff_requests (
    id              INTEGER PRIMARY KEY,
    session_id      TEXT NOT NULL,
    patient_id      INTEGER REFERENCES patients(id),
    callback_phone  TEXT,
    summary         TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'open',
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);
"""

SEED_DOCTORS = [
    (1, "Dr. Ananya Rao", "General Medicine"),
    (2, "Dr. Vikram Mehta", "General Medicine"),
    (3, "Dr. Priya Nair", "Pediatrics"),
    (4, "Dr. Arjun Sharma", "Cardiology"),
    (5, "Dr. Meera Iyer", "Dermatology"),
    (6, "Dr. Rahul Verma", "Orthopedics"),
]

# (doctor_id, weekday, start, end)
SEED_SCHEDULES = [
    *[(1, d, "09:00", "13:00") for d in range(0, 6)],      # Mon-Sat mornings
    *[(2, d, "14:00", "18:00") for d in range(0, 5)],      # Mon-Fri afternoons
    *[(3, d, "10:00", "14:00") for d in range(0, 5)],      # Mon-Fri
    *[(4, d, "10:00", "13:00") for d in (0, 2, 4)],        # Mon/Wed/Fri
    *[(5, d, "15:00", "19:00") for d in (1, 3, 5)],        # Tue/Thu/Sat
    *[(6, d, "09:00", "12:00") for d in (0, 1, 3, 4)],     # Mon/Tue/Thu/Fri
]


def connect(db_path: Path) -> sqlite3.Connection:
    """Open the database. Autocommit mode; writes use explicit BEGIN IMMEDIATE transactions."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    is_new = not db_path.exists()
    conn = sqlite3.connect(db_path, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA journal_mode = WAL")
    if is_new:
        os.chmod(db_path, 0o600)  # patient data: owner read/write only
    return conn


def init_db(conn: sqlite3.Connection, seed: bool = True) -> None:
    conn.executescript(SCHEMA)
    if seed and conn.execute("SELECT COUNT(*) FROM doctors").fetchone()[0] == 0:
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.executemany("INSERT INTO doctors (id, name, specialty) VALUES (?, ?, ?)", SEED_DOCTORS)
            conn.executemany(
                "INSERT INTO doctor_schedules (doctor_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)",
                SEED_SCHEDULES,
            )
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
