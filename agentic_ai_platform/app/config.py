"""Application configuration. All secrets come from the environment, never source code."""
import os


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def _csv(name: str) -> set[str]:
    return {v.strip() for v in _env(name).split(",") if v.strip()}


class Config:
    DEBUG = _env("FLASK_DEBUG", "false").lower() == "true"
    PORT = int(_env("PORT", "5000"))

    # LLM
    LLM_PROVIDER = _env("LLM_PROVIDER", "claude")
    LLM_FALLBACK_PROVIDER = _env("LLM_FALLBACK_PROVIDER", "")
    ANTHROPIC_API_KEY = _env("ANTHROPIC_API_KEY")
    CLAUDE_MODEL = _env("CLAUDE_MODEL", "claude-opus-5-5")
    CLAUDE_EFFORT = _env("CLAUDE_EFFORT", "low")
    OPENAI_API_KEY = _env("OPENAI_API_KEY")
    OPENAI_MODEL = _env("OPENAI_MODEL", "gpt-5.4-mini")
    # Deterministic output: temperature 0 + fixed seed. gpt-5.x only accepts temperature 0 with
    # reasoning effort "none". Set OPENAI_TEMPERATURE= (empty) to use the model's default sampling.
    OPENAI_REASONING_EFFORT = _env("OPENAI_REASONING_EFFORT", "none")
    OPENAI_TEMPERATURE = _env("OPENAI_TEMPERATURE", "0")
    OPENAI_SEED = _env("OPENAI_SEED", "42")

    # State
    STATE_BACKEND = _env("STATE_BACKEND", "memory")
    REDIS_URL = _env("REDIS_URL", "redis://localhost:6379/0")
    HISTORY_WINDOW = int(_env("HISTORY_WINDOW", "12"))

    # Security
    API_KEYS = _csv("API_KEYS")
    RATE_LIMIT_PER_MINUTE = int(_env("RATE_LIMIT_PER_MINUTE", "60"))

    # Database (audit records and bookings). Production: MySQL or PostgreSQL, e.g.
    # postgresql+psycopg://user:pass@host/db  or  mysql+pymysql://user:pass@host/db
    DATABASE_URL = _env("DATABASE_URL", "sqlite:///agentic.db")

    # Integrations
    NEWS_API_KEY = _env("NEWS_API_KEY")                       # newsapi.org
    NEWS_DEFAULT_COUNTRY = _env("NEWS_DEFAULT_COUNTRY", "in")  # top headlines when no topic is given
    DEFAULT_TIMEZONE = _env("DEFAULT_TIMEZONE", "Asia/Kolkata")
    HTTP_TIMEOUT_SECONDS = float(_env("HTTP_TIMEOUT_SECONDS", "10"))
    HTTP_MAX_RETRIES = int(_env("HTTP_MAX_RETRIES", "2"))
