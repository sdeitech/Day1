"""Claude mode, and the automatic fallback to the offline parser."""
from __future__ import annotations

import pytest

from app.agent import graph as graph_module
from app.agent import llm
from app.agent.llm import LLMUnavailable, _to_parse_result
from app.agent.offline_parser import ParseResult
from app.config import get_settings


@pytest.fixture
def claude_enabled(monkeypatch):
    """Pretend an Anthropic key is configured for this test."""
    monkeypatch.setattr(get_settings(), "llm_provider", "auto")
    monkeypatch.setattr(get_settings(), "anthropic_api_key", "sk-ant-test-key")
    monkeypatch.setattr(graph_module.llm, "claude_available", lambda: True)


def test_offline_mode_is_reported_without_a_key(client, user_headers):
    body = client.post("/api/chat", headers=user_headers,
                       json={"message": "hello"}).json()
    assert body["ai_mode"] == "offline"
    assert body["fallback_notice"] is None


def test_claude_mode_is_used_when_available(client, user_headers, monkeypatch, claude_enabled):
    monkeypatch.setattr(
        graph_module.llm, "parse_with_claude",
        lambda *a, **k: ParseResult(
            intent="book_flower", domain="flower",
            slots={"flower_type": "rose", "quantity": 12, "recipient_name": "Priya",
                   "delivery_date": "2030-01-01"},
            confidence=0.95, source="claude",
        ),
    )
    body = client.post("/api/chat", headers=user_headers,
                       json={"message": "a dozen roses for Priya on new year's day"}).json()
    assert body["ai_mode"] == "claude"
    assert body["intent"] == "book_flower"
    assert body["missing_slots"] == ["delivery_address"]


def test_claude_failure_falls_back_and_tells_the_user(client, user_headers, monkeypatch, claude_enabled):
    def boom(*args, **kwargs):
        raise LLMUnavailable("Anthropic rate limit reached")

    monkeypatch.setattr(graph_module.llm, "parse_with_claude", boom)

    body = client.post("/api/chat", headers=user_headers,
                       json={"message": "Send 12 red roses to Priya tomorrow"}).json()
    assert body["ai_mode"] == "offline"
    assert "offline mode" in (body["fallback_notice"] or "")
    # The offline parser still understood the request.
    assert body["intent"] == "book_flower"
    assert body["missing_slots"] == ["delivery_address"]


def test_claude_fallback_never_books_anything(client, user_headers, monkeypatch, db, claude_enabled):
    from app.models import Booking

    monkeypatch.setattr(
        graph_module.llm, "parse_with_claude",
        lambda *a, **k: (_ for _ in ()).throw(LLMUnavailable("network down")),
    )
    client.post("/api/chat", headers=user_headers, json={"message": "yes confirm it"})
    assert db.query(Booking).count() == 0


def test_claude_requires_a_key(monkeypatch):
    monkeypatch.setattr(get_settings(), "llm_provider", "auto")
    monkeypatch.setattr(get_settings(), "anthropic_api_key", None, raising=False)
    assert llm.claude_available() is False
    with pytest.raises(LLMUnavailable):
        llm.parse_with_claude("hello", today_iso="2030-01-01")


def test_tool_payload_is_mapped_to_slots():
    result = _to_parse_result({
        "intent": "book_doctor", "domain": "doctor", "specialization": "cardiologist",
        "city": "Bengaluru", "appointment_date": "2030-02-03", "slot_time": "10:30",
        "patient_name": "Asha", "quantity": None, "flower_type": None,
        "recipient_name": None, "delivery_address": None, "delivery_date": None,
        "booking_reference": "bk-aabbccddee",
    })
    assert result.intent == "book_doctor"
    assert result.domain == "doctor"
    assert result.slots == {
        "specialization": "cardiologist", "city": "Bengaluru",
        "appointment_date": "2030-02-03", "slot_time": "10:30", "patient_name": "Asha",
    }
    assert result.target_reference == "BK-AABBCCDDEE"
    assert result.source == "claude"


def test_out_of_range_quantity_from_the_model_is_dropped():
    result = _to_parse_result({
        "intent": "book_flower", "domain": "flower", "quantity": 100000,
        "flower_type": "rose", "recipient_name": None, "delivery_address": None,
        "delivery_date": None, "specialization": None, "city": None,
        "appointment_date": None, "slot_time": None, "patient_name": None,
        "booking_reference": None,
    })
    assert "quantity" not in result.slots
    assert result.slots == {"flower_type": "rose"}


def test_api_key_is_never_exposed_by_any_endpoint(client, user_headers, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-secret-value-do-not-leak")
    for path in ["/healthz", "/", "/api/auth/me", "/api/test-tools/scenarios"]:
        text = client.get(path, headers=user_headers).text
        assert "sk-ant" not in text
    body = client.post("/api/chat", headers=user_headers, json={"message": "hello"}).text
    assert "sk-ant" not in body
