"""Pytest fixtures.

Tests run against a SEPARATE database (``booking_test``) so they can truncate
freely. The environment is configured before the application package is
imported, because settings are cached on first use.
"""
from __future__ import annotations

import os
from datetime import date, timedelta

TEST_DB_URL = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg2://booking:booking@localhost:5433/booking_test"
)
os.environ["DATABASE_URL"] = TEST_DB_URL
os.environ["TEST_DATABASE_URL"] = TEST_DB_URL
os.environ["AUTH_SECRET"] = "test-secret-not-used-anywhere-else"
os.environ["RECONCILE_GRACE_SECONDS"] = "0"
os.environ["PROVIDER_LATENCY_MS"] = "0"
# The suite must be hermetic: no test may reach a real model provider, even
# when the surrounding environment (e.g. docker compose) supplies a key.
os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ.pop("GROQ_API_KEY", None)
os.environ["LLM_PROVIDER"] = "offline"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services.seed import seed_catalogue  # noqa: E402

TABLES = [
    "booking_events", "booking_items", "provider_transactions", "idempotency_records",
    "bookings", "messages", "langgraph_checkpoints", "conversations", "fault_settings",
    "provider_records", "users", "mock_flower_providers", "mock_doctor_providers",
]


@pytest.fixture(scope="session", autouse=True)
def _schema():
    Base.metadata.create_all(bind=engine)
    yield
    engine.dispose()


@pytest.fixture(autouse=True)
def _clean_database(_schema):
    """Truncate everything and re-seed the mock catalogues before each test."""
    with engine.begin() as conn:
        conn.execute(text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
    db = SessionLocal()
    try:
        seed_catalogue(db)
    finally:
        db.close()
    yield


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def auth(client):
    """Log a user in and return a helper carrying their auth header."""

    def _login(display_name: str = "Tester"):
        response = client.post("/api/auth/login", json={"display_name": display_name})
        assert response.status_code == 200, response.text
        body = response.json()
        return {
            "token": body["token"],
            "user": body["user"],
            "headers": {"Authorization": f"Bearer {body['token']}"},
        }

    return _login


@pytest.fixture
def user_headers(auth):
    return auth("Tester")["headers"]


@pytest.fixture
def tomorrow() -> str:
    return (date.today() + timedelta(days=1)).isoformat()


@pytest.fixture
def next_week() -> str:
    return (date.today() + timedelta(days=7)).isoformat()


def idem_header(key: str = "test-idem-key-0001") -> dict[str, str]:
    return {"Idempotency-Key": key}
