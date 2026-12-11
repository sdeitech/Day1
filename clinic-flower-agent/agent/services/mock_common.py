"""Mock common services: location, clock, notifications, and a file-backed preference store."""

from __future__ import annotations

import json
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from . import mock_data
from ..storage import NullStore
from .base import ServiceError
from .util import Clock, FailureInjector, resolve_tz, with_failures

CHANNELS = {"sms", "email", "push", "whatsapp"}


class PreferenceStore:
    """Long-term user memory: one JSON file per user under state_dir/preferences/."""

    def __init__(self, state_dir: Path):
        self.dir = Path(state_dir) / "preferences"
        self._lock = threading.Lock()

    def _path(self, user_id: str) -> Path:
        safe = "".join(ch for ch in user_id if ch.isalnum() or ch in "-_") or "default"
        return self.dir / f"{safe}.json"

    def load(self, user_id: str) -> dict[str, Any]:
        path = self._path(user_id)
        if not path.exists():
            return {}
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}

    def merge(self, user_id: str, prefs: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            current = self.load(user_id)
            for key, value in prefs.items():
                if value is None:
                    current.pop(key, None)  # null deletes a preference
                else:
                    current[key] = value
            self.dir.mkdir(parents=True, exist_ok=True)
            self._path(user_id).write_text(json.dumps(current, indent=2, sort_keys=True), encoding="utf-8")
            return current


class MockCommonProvider:
    def __init__(self, clock: Clock, prefs: PreferenceStore, failures: FailureInjector | None = None,
                 store: Any = None):
        self.clock = clock
        self.store = store or NullStore()
        self.prefs = prefs
        self.failures = failures or FailureInjector(0)
        # sent + scheduled notifications (inspectable in tests), oldest first
        self.outbox: list[dict[str, Any]] = [r["data"] for r in reversed(self.store.all("notification"))]

    @with_failures("get_user_location")
    def get_user_location(self, user_id):
        saved = self.prefs.load(user_id).get("home_location")
        if isinstance(saved, dict) and {"lat", "lng"} <= saved.keys():
            return {**saved, "source": "saved_preference"}
        return dict(mock_data.DEFAULT_USER_LOCATION)

    def get_current_datetime(self, timezone=None):
        tz = resolve_tz(timezone) if timezone else self.clock.tz
        now = self.clock.now().astimezone(tz)
        return {
            "iso": now.isoformat(), "date": now.date().isoformat(), "time": now.strftime("%H:%M"),
            "weekday": now.strftime("%A"), "timezone": timezone or self.clock.tz_name,
        }

    @with_failures("send_notification")
    def send_notification(self, user_id, channel, message, subject=None, send_at=None, related_id=None):
        channel = channel.lower()
        if channel not in CHANNELS:
            raise ServiceError(f"Unsupported channel '{channel}'. Options: {sorted(CHANNELS)}.",
                               code="invalid_argument")
        status = "sent"
        if send_at:
            try:
                when = datetime.fromisoformat(send_at)
            except ValueError:
                raise ServiceError("send_at must be ISO-8601, e.g. 2026-12-12T09:00:00+05:30.",
                                   code="invalid_argument")
            if when.tzinfo is None:
                when = when.replace(tzinfo=self.clock.tz)
            if when > self.clock.now():
                status = "scheduled"
            send_at = when.isoformat()
        record = {
            "notification_id": f"NTF-{uuid.uuid4().hex[:8].upper()}", "user_id": user_id, "channel": channel,
            "subject": subject, "message": message, "status": status,
            "send_at": send_at or self.clock.now().isoformat(), "related_id": related_id,
        }
        self.outbox.append(record)
        self.store.put("notification", record["notification_id"], record, user_id)
        return record

    def save_user_preferences(self, user_id, preferences):
        if not isinstance(preferences, dict) or not preferences:
            raise ServiceError("preferences must be a non-empty object.", code="invalid_argument")
        return {"saved": True, "preferences": self.prefs.merge(user_id, preferences)}

    def get_user_preferences(self, user_id):
        return self.prefs.load(user_id)
