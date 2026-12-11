"""Tests for the FastAPI web layer.

A scripted fake `Model` (`tests/fake_llm.py`) stands in for a real LLM
provider so the full request -> agent -> response path, including the
real OpenAI Agents SDK `Runner` loop, is exercised without a live
LLM_API_KEY/ANTHROPIC_API_KEY/etc. It is a test double for the network
call only, not a mock of our own code — not a claim that any live
provider has been verified end-to-end (see docs/Known_Limitations.md).
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from .fake_llm import ScriptedModel, text_turn


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "test-key-not-real")
    import booking_agent.core.agent as agent_module

    monkeypatch.setattr(
        agent_module,
        "LitellmModel",
        lambda **_kwargs: ScriptedModel(responses=[text_turn("Hello! How can I help?")]),
    )

    from booking_agent.web import create_app

    return TestClient(create_app())


def test_list_domains_returns_all_four(client):
    response = client.get("/api/domains")
    assert response.status_code == 200
    keys = {d["key"] for d in response.json()}
    assert keys == {"clinic", "hotel", "florist", "food"}


def test_create_session_and_send_message(client):
    created = client.post("/api/sessions", json={"domain": "clinic"})
    assert created.status_code == 200
    body = created.json()
    assert body["domain"] == "clinic"
    session_id = body["session_id"]

    message = client.post(f"/api/sessions/{session_id}/messages", json={"message": "I want an appointment"})
    assert message.status_code == 200
    reply_body = message.json()
    assert reply_body["reply"] == "Hello! How can I help?"
    assert "missing_fields" in reply_body["state"]


def test_create_session_unknown_domain_returns_400(client):
    response = client.post("/api/sessions", json={"domain": "not_a_domain"})
    assert response.status_code == 400


def test_message_to_unknown_session_returns_404(client):
    response = client.post("/api/sessions/does-not-exist/messages", json={"message": "hi"})
    assert response.status_code == 404


def test_empty_message_rejected(client):
    created = client.post("/api/sessions", json={"domain": "hotel"})
    session_id = created.json()["session_id"]
    response = client.post(f"/api/sessions/{session_id}/messages", json={"message": "   "})
    assert response.status_code == 400


def test_session_creation_without_any_llm_credential_returns_500(monkeypatch):
    for var in [
        "LLM_API_KEY",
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
    ]:
        monkeypatch.delenv(var, raising=False)

    from booking_agent.web import create_app

    local_client = TestClient(create_app())
    response = local_client.post("/api/sessions", json={"domain": "florist"})
    assert response.status_code == 500
