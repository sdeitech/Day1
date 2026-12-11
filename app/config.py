"""Application settings, read from environment variables and an optional `.env` file."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

load_dotenv(BASE_DIR / ".env")

APP_NAME = "Harbor Concierge"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_CLAUDE_MODEL = "claude-opus-5-5"
AGENT_MODES = {"auto", "claude", "gemini", "mock"}
EFFORTS = {"low", "medium", "high", "xhigh", "max"}


def _resolve(path: str) -> str:
    p = Path(path)
    return str(p if p.is_absolute() else BASE_DIR / p)


def _claude_credentials_present() -> bool:
    """API key, auth token, or a profile saved by `ant auth login`."""
    if os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN") or os.getenv("ANTHROPIC_PROFILE"):
        return True
    return (Path.home() / ".config" / "anthropic").is_dir()


@dataclass
class Settings:
    # Claude (Anthropic) - tried first in auto mode
    anthropic_api_key: str | None = None
    claude_credentials: bool = False
    claude_model: str = DEFAULT_CLAUDE_MODEL
    claude_effort: str = "medium"
    # Gemini - tried next
    gemini_api_key: str | None = None
    gemini_model: str = DEFAULT_GEMINI_MODEL
    agent_mode: str = "auto"  # auto | claude | gemini | mock
    db_path: str = str(BASE_DIR / "data" / "harbor.db")
    businesses_config_path: str = str(BASE_DIR / "businesses.json")

    @classmethod
    def from_env(cls) -> "Settings":
        mode = (os.getenv("AGENT_MODE") or "auto").strip().lower()
        effort = (os.getenv("CLAUDE_EFFORT") or "medium").strip().lower()
        return cls(
            anthropic_api_key=(os.getenv("ANTHROPIC_API_KEY") or "").strip() or None,
            claude_credentials=_claude_credentials_present(),
            claude_model=(os.getenv("CLAUDE_MODEL") or "").strip() or DEFAULT_CLAUDE_MODEL,
            claude_effort=effort if effort in EFFORTS else "medium",
            gemini_api_key=(os.getenv("GEMINI_API_KEY") or "").strip() or None,
            gemini_model=(os.getenv("GEMINI_MODEL") or "").strip() or DEFAULT_GEMINI_MODEL,
            agent_mode=mode if mode in AGENT_MODES else "auto",
            db_path=_resolve(os.getenv("DB_PATH") or "data/harbor.db"),
            businesses_config_path=_resolve(os.getenv("BUSINESSES_CONFIG_PATH") or "businesses.json"),
        )
