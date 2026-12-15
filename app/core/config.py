"""Environment-based configuration for the AI Agent Framework."""

from __future__ import annotations

import os
from dataclasses import dataclass
from zoneinfo import ZoneInfo


@dataclass(frozen=True)
class Settings:
    """Application settings loaded from environment variables."""

    app_name: str = "Modular AI Agent Framework"
    host: str = "0.0.0.0"
    port: int = int(os.environ.get("PORT", "8001"))
    timezone: str = os.environ.get("AGENT_TIMEZONE", "Asia/Kolkata")
    llm_provider: str = os.environ.get("LLM_PROVIDER", "heuristic")
    gemini_api_key: str = os.environ.get("GEMINI_API_KEY", "")
    gemini_model: str = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash")
    max_planning_iterations: int = int(os.environ.get("MAX_PLANNING_ITERATIONS", "5"))
    max_tool_invocations: int = int(os.environ.get("MAX_TOOL_INVOCATIONS", "15"))
    rate_limit_per_minute: int = int(os.environ.get("RATE_LIMIT_PER_MINUTE", "60"))
    long_term_memory_enabled: bool = os.environ.get("LONG_TERM_MEMORY_ENABLED", "false").lower() == "true"

    @property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)


def get_settings() -> Settings:
    """Return a fresh Settings instance reflecting current environment variables."""
    return Settings()
