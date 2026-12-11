from functools import lru_cache

from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

# Export .env into os.environ so provider SDKs find their keys (GROQ_API_KEY, OPENAI_API_KEY, ...).
load_dotenv()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # LLM: any provider supported by langchain's init_chat_model
    llm_provider: str = "groq"
    llm_model: str = "openai/gpt-oss-120b"
    llm_temperature: float | None = 0

    database_url: str = "postgresql://clinic:clinic@localhost:5433/clinic"

    clinic_timezone: str = "Asia/Kolkata"
    cors_origins: str = "http://localhost:5173"

    slot_days_ahead: int = 7
    max_slots_per_doctor: int = 12

    @property
    def sqlalchemy_url(self) -> str:
        return self.database_url.replace("postgresql://", "postgresql+psycopg://", 1)


@lru_cache
def get_settings() -> Settings:
    return Settings()
