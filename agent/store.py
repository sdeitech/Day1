"""Tiny JSON-file store so bookings and orders survive between runs."""

import json
import os
import threading
from pathlib import Path

_DATA_DIR = Path(os.environ.get("AGENT_DATA_DIR", Path(__file__).resolve().parent.parent / "data"))
_lock = threading.Lock()


def data_dir() -> Path:
    _DATA_DIR.mkdir(parents=True, exist_ok=True)
    return _DATA_DIR


def _path(name: str) -> Path:
    return data_dir() / f"{name}.json"


def load(name: str) -> list[dict]:
    p = _path(name)
    if not p.exists():
        return []
    return json.loads(p.read_text())


def save(name: str, rows: list[dict]) -> None:
    with _lock:
        _path(name).write_text(json.dumps(rows, indent=2))


def next_id(rows: list[dict], prefix: str) -> str:
    return f"{prefix}-{len(rows) + 1:04d}"
