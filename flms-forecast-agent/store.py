"""Where each tenant's data lives, and who may open it.

Every tenant has its own folder with two database files:
- approved.db: projects, baselines, costs and PM forecasts. The agent opens it read-only.
- ai.db: everything the agent produces. AI numbers never go into approved.db.
"""

import hashlib
import json
import os
import re
import sqlite3
from datetime import date
from pathlib import Path

import pandas as pd

HERE = Path(__file__).parent
DATA = HERE / "data"
TODAY = date(2026, 12, 18)  # the "night" the agent runs on, fixed so results can be repeated
DATES = ["start_date", "actual_finish", "planned_finish", "approved_on", "planned_start", "planned_end", "actual_start",
         "actual_end", "date", "as_of", "forecast_finish", "finish_date", "low_finish", "high_finish", "decided_at", "forecast_day", "pm_as_of", "ai_start", "ai_end", "ai_finish", "pm_finish", "first_seen", "last_seen"]


def tenant_folder(key: str) -> Path:
    if not re.fullmatch(r"[a-z0-9_]{1,30}", key or ""):
        raise PermissionError("Unknown tenant")
    return DATA / "tenants" / key


def tenants() -> list[str]:
    folder = DATA / "tenants"
    return sorted(p.name for p in folder.iterdir() if (p / "approved.db").exists()) if folder.exists() else []


def protect_baselines(db: sqlite3.Connection) -> None:
    """An approved baseline can never be changed or deleted. A revision is a new row with a new version."""
    db.executescript("""
        CREATE TRIGGER baseline_no_update BEFORE UPDATE ON baselines
        BEGIN SELECT RAISE(ABORT, 'Approved baselines cannot be changed. Add a new version instead.'); END;
        CREATE TRIGGER baseline_no_delete BEFORE DELETE ON baselines
        BEGIN SELECT RAISE(ABORT, 'Approved baselines cannot be deleted.'); END;
    """)


def plain(frame: pd.DataFrame) -> pd.DataFrame:
    """Dates as ISO text, so SQLite stores them the same way on every computer."""
    frame = frame.copy()
    for column in frame.columns:
        if column in DATES:
            frame[column] = pd.to_datetime(frame[column]).dt.strftime("%Y-%m-%d")
    return frame


def typed(frame: pd.DataFrame) -> pd.DataFrame:
    for column in frame.columns:
        if column in DATES:
            frame[column] = pd.to_datetime(frame[column])
    return frame


# ---------- users ----------
def _hash(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 200_000).hex()


def save_users(users: list[dict], password: str) -> None:
    for user in users:
        salt = os.urandom(16)
        user["salt"], user["password_hash"] = salt.hex(), _hash(password, salt)
    DATA.mkdir(exist_ok=True)
    (DATA / "users.json").write_text(json.dumps(users, indent=2))


def login(username: str, password: str) -> dict | None:
    users = json.loads((DATA / "users.json").read_text())
    user = next((u for u in users if u["username"] == username.strip().lower()), None)
    if user and _hash(password, bytes.fromhex(user["salt"])) == user["password_hash"]:
        return {k: user[k] for k in ("username", "name", "tenant", "role")}
    return None


# ---------- one tenant ----------
class Tenant:
    """Opens only the files of one tenant. Built from the logged-in user, never from a name typed in a request."""

    def __init__(self, key: str):
        self.key = key
        self.folder = tenant_folder(key)
        if not (self.folder / "approved.db").exists():
            raise PermissionError("Unknown tenant")

    def approved(self) -> sqlite3.Connection:
        """Read-only. Any attempt to write raises an error."""
        return sqlite3.connect(f"file:{self.folder / 'approved.db'}?mode=ro", uri=True)

    def ai(self) -> sqlite3.Connection:
        return sqlite3.connect(self.folder / "ai.db")

    def name(self) -> str:
        with self.approved() as db:
            return db.execute("SELECT name FROM tenant").fetchone()[0]

    def load(self) -> dict[str, pd.DataFrame]:
        tables = ["bus", "projects", "baselines", "milestones", "activities", "expenditures", "progress_reports", "pm_forecasts", "risks"]
        with self.approved() as db:
            return {t: typed(pd.read_sql(f"SELECT * FROM {t}", db)) for t in tables}

    def ai_table(self, name: str) -> pd.DataFrame:
        if not (self.folder / "ai.db").exists():
            return pd.DataFrame()
        with self.ai() as db:
            found = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()
            return typed(pd.read_sql(f"SELECT * FROM {name}", db)) if found else pd.DataFrame()

    def save_pm_forecast(self, row: dict) -> None:
        """Used by the dashboard when a PM enters a forecast. The agent never calls this."""
        with sqlite3.connect(self.folder / "approved.db") as db:
            plain(pd.DataFrame([row])).to_sql("pm_forecasts", db, if_exists="append", index=False)
