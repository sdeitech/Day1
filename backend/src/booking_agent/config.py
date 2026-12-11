"""Runtime configuration loaded from environment variables.

The agent runs on any LLM provider supported by LiteLLM (Anthropic,
OpenAI, Google Gemini, Azure OpenAI, Cohere, Groq, Mistral, and more),
via the OpenAI Agents SDK's LiteLLM model extension (see `agent.py`).
`LLM_MODEL` is a LiteLLM model string: `"<provider>/<model-name>"`,
e.g. `"anthropic/claude-sonnet-5-5"`, `"openai/gpt-5"`,
`"gemini/gemini-2.5-flash"`. LiteLLM itself reads the matching
provider-specific API key from the environment (ANTHROPIC_API_KEY,
OPENAI_API_KEY, GEMINI_API_KEY, ...); `LLM_API_KEY` is only needed to
override that auto-detection (e.g. a non-standard key variable name or
a provider proxy).
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()

DEFAULT_LLM_MODEL = "anthropic/claude-sonnet-5-5"
DEFAULT_MAX_ITERATIONS = 8
DEFAULT_DOMAIN = "clinic"

# Common provider-specific key names LiteLLM recognizes, used only to
# give a clear startup error when none are set — not an exhaustive list
# of every provider LiteLLM supports.
_KNOWN_PROVIDER_KEY_VARS = (
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "AZURE_API_KEY",
    "COHERE_API_KEY",
    "GROQ_API_KEY",
    "MISTRAL_API_KEY",
    "XAI_API_KEY",
    "DEEPSEEK_API_KEY",
)


DEFAULT_SESSION_TTL_SECONDS = 1800
DEFAULT_MAX_SESSIONS = 500
DEFAULT_RATE_LIMIT_PER_MINUTE = 30


def _parse_csv_env(name: str) -> tuple[str, ...]:
    raw = os.getenv(name, "")
    return tuple(item.strip() for item in raw.split(",") if item.strip())


@dataclass(frozen=True)
class Settings:
    llm_model: str
    llm_api_key: str | None
    max_iterations: int
    domain: str
    api_keys: tuple[str, ...] = ()
    cors_allow_origins: tuple[str, ...] = ()
    session_ttl_seconds: int = DEFAULT_SESSION_TTL_SECONDS
    max_sessions: int = DEFAULT_MAX_SESSIONS
    rate_limit_per_minute: int = DEFAULT_RATE_LIMIT_PER_MINUTE

    @property
    def auth_required(self) -> bool:
        """True if the web API must reject requests with no/unknown API key.

        Deliberately opt-in rather than opt-out: `BOOKING_AGENT_API_KEYS`
        must be explicitly set for auth to be enforced, so local/CLI
        usage and existing tests are unaffected unless an operator asks
        for it. Enterprise/clinical deployments MUST set this.
        """
        return len(self.api_keys) > 0

    @property
    def has_llm_credential(self) -> bool:
        """True if an explicit key or any recognized provider key is set.

        This is a best-effort startup check, not exhaustive: LiteLLM
        supports more providers/key names than are listed here, and a
        provider not in the list still works if its key is set — this
        check only exists to fail fast with a clear message in the
        common case of no key being configured at all.
        """
        if self.llm_api_key:
            return True
        if self.llm_model.startswith("ollama"):
            # Local/on-premises models served by Ollama need no API key.
            return True
        return any(os.getenv(var) for var in _KNOWN_PROVIDER_KEY_VARS)


def load_settings() -> Settings:
    return Settings(
        llm_model=os.getenv("LLM_MODEL", DEFAULT_LLM_MODEL),
        llm_api_key=os.getenv("LLM_API_KEY"),
        max_iterations=int(os.getenv("BOOKING_AGENT_MAX_ITERATIONS", DEFAULT_MAX_ITERATIONS)),
        domain=os.getenv("BOOKING_AGENT_DOMAIN", DEFAULT_DOMAIN),
        api_keys=_parse_csv_env("BOOKING_AGENT_API_KEYS"),
        cors_allow_origins=_parse_csv_env("BOOKING_AGENT_CORS_ORIGINS"),
        session_ttl_seconds=int(os.getenv("BOOKING_AGENT_SESSION_TTL_SECONDS", DEFAULT_SESSION_TTL_SECONDS)),
        max_sessions=int(os.getenv("BOOKING_AGENT_MAX_SESSIONS", DEFAULT_MAX_SESSIONS)),
        rate_limit_per_minute=int(
            os.getenv("BOOKING_AGENT_RATE_LIMIT_PER_MINUTE", DEFAULT_RATE_LIMIT_PER_MINUTE)
        ),
    )
