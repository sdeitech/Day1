"""Application configuration, loaded from environment variables only.

Secrets (database password, Anthropic API key) are never logged or returned by
any API route. ``Settings`` is cached so the environment is read once.
"""
from functools import lru_cache
from typing import Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "Multi-Domain Booking Agent (TEST SYSTEM)"
    environment: str = "development"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg2://booking:booking@db:5432/booking"
    test_database_url: str = "postgresql+psycopg2://booking:booking@db:5432/booking_test"

    # Dev-only auth: a display name is exchanged for an HMAC-signed token.
    auth_secret: str = "dev-only-insecure-secret-change-me"
    token_ttl_seconds: int = 60 * 60 * 24 * 7

    # AI agent. Two backends are supported; whichever key is present is used.
    # "auto" prefers Anthropic, then Groq, then the offline keyword parser.
    llm_provider: str = "auto"  # auto | anthropic | groq | offline
    anthropic_api_key: Optional[str] = None
    llm_model: str = "claude-opus-5-5"
    groq_api_key: Optional[str] = None
    groq_model: str = "llama-3.3-70b-versatile"
    groq_base_url: str = "https://api.groq.com/openai/v1"
    llm_max_tokens: int = 1024
    llm_timeout_seconds: float = 20.0

    # Mock provider behaviour
    provider_latency_ms: int = 0
    provider_timeout_seconds: float = 5.0
    confirmation_ttl_seconds: int = 15 * 60
    reconcile_grace_seconds: int = 30

    # Background worker
    worker_interval_seconds: int = 10

    cors_origins: str = "http://localhost:5180,http://127.0.0.1:5180"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
