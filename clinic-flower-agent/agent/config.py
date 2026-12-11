"""Central configuration, read from environment variables (see .env.example)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    # --- LLM ---
    model: str = field(default_factory=lambda: os.getenv("AGENT_MODEL", "claude-opus-5-5"))
    # Claude Opus 5.5 defaults to "medium" effort; set explicitly so behaviour is predictable.
    effort: str = field(default_factory=lambda: os.getenv("AGENT_EFFORT", "medium"))
    max_tokens: int = field(default_factory=lambda: int(os.getenv("AGENT_MAX_TOKENS", "16000")))
    # Server-side refusal fallback (beta). Turn off on platforms that don't offer it.
    enable_fallbacks: bool = field(default_factory=lambda: _env_bool("AGENT_ENABLE_FALLBACKS", True))
    # Show summarized reasoning between tool calls (useful for demos / debugging).
    show_thinking: bool = field(default_factory=lambda: _env_bool("AGENT_SHOW_THINKING", True))
    # Hard stop for one user turn, so a confused loop can't run forever.
    max_iterations: int = field(default_factory=lambda: int(os.getenv("AGENT_MAX_ITERATIONS", "25")))

    # --- Tool execution ---
    tool_max_retries: int = field(default_factory=lambda: int(os.getenv("TOOL_MAX_RETRIES", "3")))
    tool_retry_base_delay: float = field(
        default_factory=lambda: float(os.getenv("TOOL_RETRY_BASE_DELAY", "0.5"))
    )
    tool_parallelism: int = field(default_factory=lambda: int(os.getenv("TOOL_PARALLELISM", "4")))

    # --- Providers (swap "mock" for a real adapter name when one exists) ---
    clinic_provider: str = field(default_factory=lambda: os.getenv("CLINIC_PROVIDER", "mock"))
    flourish_provider: str = field(default_factory=lambda: os.getenv("FLOURISH_PROVIDER", "mock"))
    # Fraction of mock API calls that fail with a transient error (to exercise retries).
    mock_failure_rate: float = field(default_factory=lambda: float(os.getenv("MOCK_FAILURE_RATE", "0")))

    # --- User / locale ---
    user_id: str = field(default_factory=lambda: os.getenv("AGENT_USER_ID", "user_demo"))
    timezone: str = field(default_factory=lambda: os.getenv("AGENT_TIMEZONE", "Asia/Kolkata"))

    # --- Persistence ---
    state_dir: Path = field(
        default_factory=lambda: Path(os.getenv("AGENT_STATE_DIR", Path(__file__).resolve().parent.parent / ".agent_state"))
    )


def get_settings() -> Settings:
    return Settings()
