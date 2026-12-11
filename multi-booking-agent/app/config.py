"""Application settings (environment variables / .env)."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_DEV_JWT_SECRET = "dev-only-insecure-secret-change-me"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "dev"  # dev | test | production
    database_url: str = "postgresql://booking:booking_dev_pw@localhost:5433/booking"

    jwt_secret: str = DEFAULT_DEV_JWT_SECRET
    jwt_ttl_minutes: int = 720

    anthropic_api_key: str | None = None
    llm_model: str = "claude-opus-5-5"
    llm_effort_understand: str = "medium"
    llm_use_fallbacks: bool = True
    llm_timeout_seconds: float = 60.0
    llm_max_calls_per_turn: int = 4

    enabled_domains: str = "florist,doctor"
    confirmation_ttl_seconds: int = 600
    reconcile_max_attempts: int = 4
    reconcile_first_delay_seconds: int = 3
    provider_call_timeout_seconds: float = 8.0

    @property
    def sqlalchemy_url(self) -> str:
        return self.database_url.replace("postgresql://", "postgresql+psycopg://", 1)

    @property
    def llm_mode(self) -> str:
        return "claude" if self.anthropic_api_key else "offline"

    @property
    def domain_ids(self) -> list[str]:
        return [d.strip() for d in self.enabled_domains.split(",") if d.strip()]

    @property
    def is_dev(self) -> bool:
        return self.app_env in ("dev", "test")


@lru_cache
def get_settings() -> Settings:
    return Settings()


def validate_startup(settings: Settings, mock_providers_loaded: bool) -> None:
    """Fail fast on unsafe production configuration."""
    if settings.app_env == "production":
        if settings.jwt_secret == DEFAULT_DEV_JWT_SECRET:
            raise RuntimeError("Refusing to start: default JWT secret in production.")
        if mock_providers_loaded:
            raise RuntimeError("Refusing to start: mock providers cannot run in production.")
