"""Loads settings from the .env file (and the process environment)."""

import os
import sys
from dataclasses import dataclass

from dotenv import load_dotenv

VALID_EFFORTS = {"low", "medium", "high", "xhigh", "max"}


@dataclass(frozen=True)
class Settings:
    api_key: str
    model: str
    effort: str
    show_tool_calls: bool


def load_settings() -> Settings:
    # Values already set in the shell win over the .env file.
    load_dotenv()

    api_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    if not api_key:
        sys.exit(
            "ANTHROPIC_API_KEY is not set.\n"
            "Copy .env.example to .env and put your key in it."
        )

    effort = os.getenv("CLAUDE_EFFORT", "medium").strip().lower()
    if effort not in VALID_EFFORTS:
        sys.exit(f"CLAUDE_EFFORT must be one of {sorted(VALID_EFFORTS)}, got '{effort}'.")

    return Settings(
        api_key=api_key,
        model=os.getenv("CLAUDE_MODEL", "claude-opus-5-5").strip(),
        effort=effort,
        show_tool_calls=os.getenv("SHOW_TOOL_CALLS", "false").strip().lower() in {"1", "true", "yes"},
    )
