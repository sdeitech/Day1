"""Central configuration. Every value can be overridden via environment variables (.env supported)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")


def _env(name: str, default: str) -> str:
    value = os.getenv(name, "").strip()
    return value or default


@dataclass(frozen=True)
class Settings:
    clinic_name: str = _env("CLINIC_NAME", "CityCare Clinic")
    clinic_phone: str = _env("CLINIC_PHONE", "+91-80-4000-1234")
    clinic_address: str = _env("CLINIC_ADDRESS", "12 MG Road, Bengaluru")
    timezone: ZoneInfo = field(default_factory=lambda: ZoneInfo(_env("CLINIC_TIMEZONE", "Asia/Kolkata")))
    emergency_number: str = _env("EMERGENCY_NUMBER", "112")

    model: str = _env("AGENT_MODEL", "claude-opus-5-5")
    effort: str = _env("AGENT_EFFORT", "medium")  # low | medium | high
    max_tokens: int = int(_env("AGENT_MAX_TOKENS", "16000"))
    max_agent_steps: int = int(_env("AGENT_MAX_STEPS", "12"))
    use_fallbacks: bool = _env("AGENT_USE_FALLBACKS", "true").lower() == "true"
    request_timeout_s: float = float(_env("AGENT_TIMEOUT_SECONDS", "120"))
    mock_mode: bool = _env("AGENT_MOCK", "false").lower() == "true"  # scripted, offline; no API calls

    web_host: str = _env("WEB_HOST", "127.0.0.1")
    web_port: int = int(_env("WEB_PORT", "8000"))

    db_path: Path = Path(_env("CLINIC_DB_PATH", str(PROJECT_ROOT / "data" / "clinic.db")))
    audit_log_path: Path = Path(_env("AUDIT_LOG_PATH", str(PROJECT_ROOT / "logs" / "audit.log")))

    slot_minutes: int = 30
    booking_horizon_days: int = 60          # how far ahead patients may book
    min_notice_minutes: int = 60            # no bookings starting sooner than this
    max_search_days: int = 14               # max window for one availability search
    max_slots_returned: int = 20
    max_active_appointments: int = 3        # per patient, anti-abuse
    max_verification_attempts: int = 3      # per session, anti brute-force
    max_user_message_chars: int = 2000
    max_messages_per_minute: int = 10       # per session, rate guard (cost + abuse)
    max_turns_per_session: int = 60         # per session, hard cap


settings = Settings()
