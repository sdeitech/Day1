"""Application configuration, loaded from environment variables / the project-root .env file."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(PROJECT_ROOT / ".env", Path(__file__).resolve().parents[2] / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Clinic Voice Agent"
    environment: str = "development"
    log_level: str = "INFO"
    log_json: bool = False

    # Database: postgresql://user:pass@host:5432/db ; tables live in `db_schema`.
    database_url: str
    db_schema: str = "clinic_voice"
    db_pool_size: int = 10
    redis_url: str = "redis://localhost:6379/0"

    # Security
    secret_key: str = Field(min_length=16)
    staff_api_key: str = Field(min_length=8)
    cors_origins: str = "http://localhost:5173"
    session_token_ttl_seconds: int = 60 * 60 * 2
    rate_limit_per_minute: int = 30

    # AI providers ("openai" or "gemini"; models below are interpreted by the chosen provider)
    openai_api_key: str = ""
    gemini_api_key: str = ""
    gemini_api_version: str = "v1beta"
    gemini_thinking_level: str | None = "low"
    llm_provider: str = "openai"
    llm_model: str = "gpt-4.1-mini"
    llm_base_url: str | None = None
    llm_temperature: float = 0.3
    llm_max_tool_rounds: int = 6
    stt_provider: str = "openai"
    stt_model: str = "gpt-4o-mini-transcribe"
    stt_base_url: str | None = None
    stt_language: str | None = "en"
    tts_provider: str = "openai"
    tts_model: str = "gpt-4o-mini-tts"
    tts_voice: str = "alloy"
    tts_base_url: str | None = None
    # Replies are synthesized in sentence groups of at least this many characters (fewer, larger TTS calls).
    tts_chunk_chars: int = 40
    tts_instructions: str = (
        "Speak as a warm, calm, professional clinic receptionist. Moderate pace, clear diction."
    )

    # Voice mode: "live" = Gemini Live speech-to-speech streaming (lowest latency);
    # "cascade" = STT -> LLM -> TTS pipeline using the providers above.
    voice_mode: str = "live"
    live_model: str = "gemini-3.1-flash-live-preview"
    live_silence_ms: int = 700

    # Clinic / booking rules
    clinic_code: str = "main"
    default_country_code: str = "91"
    slot_horizon_days: int = 30
    min_booking_lead_minutes: int = 60
    max_slots_returned: int = 8
    max_audio_seconds: int = 60

    # Conversation / privacy
    session_idle_ttl_seconds: int = 60 * 30
    transcript_retention_days: int = 30
    max_history_messages: int = 40

    @field_validator("stt_language", "llm_base_url", "stt_base_url", "tts_base_url", "gemini_thinking_level", mode="before")
    @classmethod
    def _empty_to_none(cls, v):
        return v or None

    @property
    def ai_configured(self) -> bool:
        providers = {self.llm_provider, self.stt_provider, self.tts_provider}
        return ("openai" not in providers or bool(self.openai_api_key)) and (
            "gemini" not in providers or bool(self.gemini_api_key)
        )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @field_validator("db_schema")
    @classmethod
    def _safe_schema(cls, v: str) -> str:
        if not v.replace("_", "").isalnum():
            raise ValueError("DB_SCHEMA must be alphanumeric/underscore")
        return v

    @property
    def async_database_url(self) -> str:
        """Convert the libpq-style URL into an asyncpg SQLAlchemy URL."""
        parts = urlsplit(self.database_url)
        query = [(k, v) for k, v in parse_qsl(parts.query) if k != "schema"]
        scheme = "postgresql+asyncpg"
        return urlunsplit((scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
