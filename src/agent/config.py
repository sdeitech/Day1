"""Agent configuration, read from environment variables at construction time."""
from __future__ import annotations

from dataclasses import dataclass

from utils.env import env_bool, env_int, env_str

VALID_EFFORTS = {"low", "medium", "high", "xhigh", "max"}


@dataclass(frozen=True)
class AgentConfig:
    model: str = "claude-opus-5-5"
    effort: str = "medium"
    max_tokens: int = 16000
    timeout_seconds: int = 60
    max_retries: int = 2
    fallbacks: str = "default"          # "default" | "off"
    strict_tools: bool = True
    thinking_display: str = "summarized"  # "summarized" | "omitted"
    max_iterations: int = 10            # model calls per user turn
    max_tool_calls: int = 20            # tool executions per user turn
    max_input_chars: int = 2000
    max_turns_per_session: int = 60
    max_pending_bookings: int = 3
    tool_retry_attempts: int = 2        # extra attempts for idempotent tools on transient errors
    tool_retry_backoff_seconds: float = 0.3

    @classmethod
    def from_env(cls) -> "AgentConfig":
        effort = env_str("CLAUDE_EFFORT", "medium").lower()
        display = env_str("CLAUDE_THINKING_DISPLAY", "summarized").lower()
        return cls(
            model=env_str("CLAUDE_MODEL", "claude-opus-5-5"),
            effort=effort if effort in VALID_EFFORTS else "medium",
            max_tokens=env_int("CLAUDE_MAX_TOKENS", 16000, minimum=1024),
            timeout_seconds=env_int("CLAUDE_TIMEOUT_SECONDS", 60, minimum=5),
            max_retries=env_int("CLAUDE_MAX_RETRIES", 2, minimum=0),
            fallbacks="off" if env_str("CLAUDE_FALLBACKS", "default").lower() == "off" else "default",
            strict_tools=env_bool("CLAUDE_STRICT_TOOLS", True),
            thinking_display=display if display in {"summarized", "omitted"} else "summarized",
            max_iterations=env_int("AGENT_MAX_ITERATIONS", 10, minimum=2),
            max_tool_calls=env_int("AGENT_MAX_TOOL_CALLS", 20, minimum=1),
            max_input_chars=env_int("AGENT_MAX_INPUT_CHARS", 2000, minimum=50),
            max_turns_per_session=env_int("AGENT_MAX_TURNS_PER_SESSION", 60, minimum=1),
        )
