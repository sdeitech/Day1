"""Test setup: a dedicated Postgres schema (migrated with Alembic + seeded) and Redis DB 15."""
from __future__ import annotations

import os

os.environ["DB_SCHEMA"] = "clinic_voice_test"
os.environ["REDIS_URL"] = "redis://localhost:6379/15"
os.environ["ENVIRONMENT"] = "test"
os.environ["OPENAI_API_KEY"] = ""
os.environ["LOG_LEVEL"] = "WARNING"
os.environ["VOICE_MODE"] = "cascade"

import subprocess  # noqa: E402
import sys  # noqa: E402
from pathlib import Path  # noqa: E402

import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.ai.providers import factory  # noqa: E402
from app.db.session import dispose_engine, get_sessionmaker  # noqa: E402
from app.sessions.store import close_redis, get_redis  # noqa: E402

BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session", autouse=True)
async def database():
    async with get_sessionmaker()() as db:
        await db.execute(text('DROP SCHEMA IF EXISTS "clinic_voice_test" CASCADE'))
        await db.commit()
    await dispose_engine()
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, check=True, env=os.environ.copy(),
                   capture_output=True)
    from scripts.seed import main as seed

    await seed()
    await get_redis().flushdb()
    yield
    await close_redis()
    await dispose_engine()


@pytest.fixture(autouse=True)
def reset_providers():
    yield
    for kind in ("llm", "stt", "tts"):
        factory.override(kind, None)


@pytest.fixture
async def db():
    async with get_sessionmaker()() as session:
        yield session
