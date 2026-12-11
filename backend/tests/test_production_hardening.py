"""Tests for the production-hardening layer added to the web API:
opt-in API-key auth, rate limiting, session capacity, and the health
endpoint. Uses the same scripted-fake-model approach as
test_web_api.py so no live LLM call is involved.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from .fake_llm import ScriptedModel, text_turn


@pytest.fixture
def make_client(monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test-key-not-real")
    import booking_agent.core.agent as agent_module

    monkeypatch.setattr(
        agent_module,
        "LitellmModel",
        lambda **_kwargs: ScriptedModel(responses=[text_turn("Hello! How can I help?")]),
    )

    def _build():
        from booking_agent.web import create_app

        return TestClient(create_app())

    return _build


def test_healthz_is_unauthenticated_and_reports_session_count(make_client):
    client = make_client()
    response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
    assert response.json()["active_sessions"] == 0


def test_auth_not_enforced_when_no_api_keys_configured(make_client, monkeypatch):
    monkeypatch.delenv("BOOKING_AGENT_API_KEYS", raising=False)
    client = make_client()
    response = client.get("/api/domains")
    assert response.status_code == 200


def test_auth_rejects_missing_or_wrong_key_when_configured(make_client, monkeypatch):
    monkeypatch.setenv("BOOKING_AGENT_API_KEYS", "secret-key-1,secret-key-2")
    client = make_client()

    no_key = client.get("/api/domains")
    assert no_key.status_code == 401

    wrong_key = client.get("/api/domains", headers={"X-API-Key": "not-a-real-key"})
    assert wrong_key.status_code == 401


def test_auth_accepts_any_configured_key(make_client, monkeypatch):
    monkeypatch.setenv("BOOKING_AGENT_API_KEYS", "secret-key-1,secret-key-2")
    client = make_client()

    response = client.get("/api/domains", headers={"X-API-Key": "secret-key-2"})
    assert response.status_code == 200


def test_rate_limit_blocks_after_configured_threshold(make_client, monkeypatch):
    monkeypatch.setenv("BOOKING_AGENT_RATE_LIMIT_PER_MINUTE", "2")
    client = make_client()

    first = client.get("/api/domains")
    second = client.get("/api/domains")
    third = client.get("/api/domains")

    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 429


def test_session_capacity_limit_returns_503_once_full(make_client, monkeypatch):
    monkeypatch.setenv("BOOKING_AGENT_MAX_SESSIONS", "1")
    monkeypatch.setenv("BOOKING_AGENT_RATE_LIMIT_PER_MINUTE", "100")
    client = make_client()

    first = client.post("/api/sessions", json={"domain": "clinic"})
    assert first.status_code == 200

    second = client.post("/api/sessions", json={"domain": "clinic"})
    assert second.status_code == 503


def test_response_includes_security_headers(make_client):
    client = make_client()
    response = client.get("/healthz")
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert "X-Request-ID" in response.headers
