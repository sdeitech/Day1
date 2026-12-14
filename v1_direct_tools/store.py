"""A tiny JSON-file "database" shared by all domains.

Every booking/order is one record: {"id": "APT-0001", "domain": "clinic", "status": "confirmed", ...}
"""
import json
import threading
from pathlib import Path

DATA_FILE = Path(__file__).parent / "data" / "bookings.json"
_lock = threading.Lock()


def _load() -> dict:
    if not DATA_FILE.exists():
        return {"counters": {}, "records": []}
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def _save(db: dict) -> None:
    DATA_FILE.parent.mkdir(exist_ok=True)
    DATA_FILE.write_text(json.dumps(db, indent=2), encoding="utf-8")


def add(domain: str, prefix: str, fields: dict) -> dict:
    """Save a new record and give it an id like APT-0001."""
    with _lock:
        db = _load()
        number = db["counters"].get(prefix, 0) + 1
        db["counters"][prefix] = number
        record = {"id": f"{prefix}-{number:04d}", "domain": domain, "status": "confirmed", **fields}
        db["records"].append(record)
        _save(db)
        return record


def get(record_id: str) -> dict | None:
    wanted = str(record_id).strip().upper()
    return next((r for r in _load()["records"] if r["id"] == wanted), None)


def update(record_id: str, **changes) -> dict | None:
    wanted = str(record_id).strip().upper()
    with _lock:
        db = _load()
        for record in db["records"]:
            if record["id"] == wanted:
                record.update(changes)
                _save(db)
                return record
    return None


def list_records(domain: str, **filters) -> list[dict]:
    """All records of a domain, optionally filtered, e.g. list_records("clinic", status="confirmed")."""
    return [
        r for r in _load()["records"]
        if r["domain"] == domain and all(r.get(k) == v for k, v in filters.items())
    ]
