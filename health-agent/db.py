"""SQLite storage and demo data. Everything stays in one local file."""

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS medicines (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, dose TEXT NOT NULL, purpose TEXT NOT NULL,
    instructions TEXT NOT NULL, times TEXT NOT NULL, start_at TEXT NOT NULL, stopped_at TEXT
);
CREATE TABLE IF NOT EXISTS doses_taken (
    medicine_id INTEGER NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL, taken_at TEXT NOT NULL,
    PRIMARY KEY (medicine_id, date, time)
);
CREATE TABLE IF NOT EXISTS vitals (
    date TEXT NOT NULL, kind TEXT NOT NULL, value REAL NOT NULL, PRIMARY KEY (date, kind)
);
CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY, hospital_id TEXT NOT NULL, hospital TEXT NOT NULL, date TEXT NOT NULL,
    slot TEXT NOT NULL, fee INTEGER NOT NULL, UNIQUE (hospital_id, date, slot)
);
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY, domain TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, date TEXT NOT NULL,
    patient TEXT, level TEXT, text TEXT NOT NULL
);
"""

# name, dose, purpose, instructions, times, days ago on which each time was missed
DEMO_MEDICINES = [
    ("Metformin", "500 mg, 1 tablet", "Blood sugar", "After food", "08:00,20:00", {"20:00": {1, 4, 6}}),
    ("Telmisartan", "40 mg, 1 tablet", "Blood pressure", "Same time every day", "09:00", {"09:00": {2, 4}}),
    ("Atorvastatin", "10 mg, 1 tablet", "Cholesterol", "At night", "21:30", {"21:30": {3}}),
]

# Oldest day first, 14 days ending today.
DEMO_VITALS = {
    "bp_systolic": [128, 131, 127, 130, 129, 132, 128, 133, 132, 146, 134, 144, 135, 134],
    "bp_diastolic": [82, 83, 81, 84, 82, 83, 81, 84, 84, 93, 85, 91, 86, 85],
    "sugar_fasting": [112, 115, 110, 118, 114, 116, 113, 128, 121, 132, 124, 122, 131, 126],
    "sleep_hours": [7.1, 6.8, 7.2, 6.9, 7.0, 6.6, 7.3, 6.1, 5.8, 5.5, 6.2, 5.9, 5.4, 6.0],
    "steps": [6200, 5900, 7100, 6400, 5800, 6600, 7000, 4800, 4300, 3900, 5200, 4100, 4600, 2100],
}


@contextmanager
def connect():
    path = os.getenv("HEALTH_DB") or str(Path(__file__).parent / "health.db")
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        with con:
            yield con
    finally:
        con.close()


def init():
    """Create the tables, and fill them with demo data on the first run."""
    with connect() as con:
        con.executescript(SCHEMA)
        empty = not con.execute("SELECT 1 FROM medicines LIMIT 1").fetchone()
    if empty:
        reset_demo()


def reset_demo(now: datetime | None = None):
    """Replace ALL stored data with a fresh 14-day demo history ending today."""
    now = now or datetime.now()
    all_times = {t for med in DEMO_MEDICINES for t in med[4].split(",")}
    latest = max((t for t in all_times if t <= f"{now:%H:%M}"), default=None)
    start = (now - timedelta(days=13)).replace(hour=0, minute=0, second=0, microsecond=0)
    with connect() as con:
        for table in ("medicines", "doses_taken", "vitals", "bookings", "documents"):
            con.execute(f"DELETE FROM {table}")
        for name, dose, purpose, instructions, times, missed in DEMO_MEDICINES:
            med_id = con.execute(
                "INSERT INTO medicines (name, dose, purpose, instructions, times, start_at) VALUES (?,?,?,?,?,?)",
                (name, dose, purpose, instructions, times, start.isoformat()),
            ).lastrowid
            for days_ago in range(14):
                day = (now - timedelta(days=days_ago)).date()
                for time in times.split(","):
                    at = datetime.fromisoformat(f"{day}T{time}")
                    # Leave the latest dose of today open, so the demo has one to act on.
                    is_open = days_ago == 0 and time == latest
                    if at > now or is_open or days_ago in missed.get(time, ()):
                        continue
                    con.execute("INSERT INTO doses_taken VALUES (?,?,?,?)", (med_id, str(day), time, at.isoformat()))
        for kind, values in DEMO_VITALS.items():
            for i, value in enumerate(values):
                day = (now - timedelta(days=13 - i)).date()
                con.execute("INSERT INTO vitals VALUES (?,?,?)", (str(day), kind, value))
