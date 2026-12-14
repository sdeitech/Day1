"""Groq backend: provider selection, tool-call parsing and fallback."""
from __future__ import annotations

import json

import httpx
import pytest

from app.agent import groq_llm, llm
from app.agent.llm import INTENT_TOOL, SYSTEM_PROMPT, LLMUnavailable, _to_parse_result
from app.config import get_settings


@pytest.fixture
def settings():
    return get_settings()


def _groq_response(tool_arguments: dict | str | None, status: int = 200, name: str = "record_intent"):
    if tool_arguments is None:
        message = {"role": "assistant", "content": "I cannot help", "tool_calls": []}
    else:
        args = tool_arguments if isinstance(tool_arguments, str) else json.dumps(tool_arguments)
        message = {
            "role": "assistant",
            "tool_calls": [{"id": "c1", "type": "function",
                            "function": {"name": name, "arguments": args}}],
        }
    return httpx.Response(status, json={"choices": [{"message": message}]})


def call_groq(monkeypatch, response, message="Send 12 red roses to Priya tomorrow"):
    captured: dict = {}

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["headers"] = kwargs.get("headers", {})
        captured["json"] = kwargs.get("json", {})
        if isinstance(response, Exception):
            raise response
        return response

    monkeypatch.setattr(groq_llm.httpx, "post", fake_post)
    result = groq_llm.parse_with_groq(
        message,
        system_prompt=SYSTEM_PROMPT,
        intent_tool=INTENT_TOOL,
        to_parse_result=_to_parse_result,
        today_iso="2030-01-01",
    )
    return result, captured


# ------------------------------------------------------------ provider choice
def test_offline_when_no_key_is_set(settings, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", None)
    monkeypatch.setattr(settings, "groq_api_key", None)
    monkeypatch.setattr(settings, "llm_provider", "auto")
    assert llm.active_provider() is None


def test_groq_is_selected_when_only_a_groq_key_is_set(settings, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", None)
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    monkeypatch.setattr(settings, "llm_provider", "auto")
    assert llm.active_provider() == "groq"


def test_anthropic_wins_when_both_keys_are_set(settings, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", "sk-ant-test")
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    monkeypatch.setattr(settings, "llm_provider", "auto")
    assert llm.active_provider() == "claude"


def test_provider_can_be_pinned(settings, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", "sk-ant-test")
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    monkeypatch.setattr(settings, "llm_provider", "groq")
    assert llm.active_provider() == "groq"
    monkeypatch.setattr(settings, "llm_provider", "offline")
    assert llm.active_provider() is None


# ------------------------------------------------------------- request shape
def test_request_carries_the_key_tool_and_context(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_unit_test_key")
    _, captured = call_groq(monkeypatch, _groq_response({
        "intent": "book_flower", "domain": "flower", "flower_type": "rose", "quantity": 12,
        "recipient_name": "Priya", "delivery_date": "2030-01-02",
    }))

    assert captured["url"].endswith("/chat/completions")
    assert captured["headers"]["Authorization"] == "Bearer gsk_unit_test_key"
    body = captured["json"]
    assert body["model"] == settings.groq_model
    assert body["tool_choice"] == "auto"
    assert body["tools"][0]["function"]["name"] == "record_intent"
    assert "Today's date is 2030-01-01." in body["messages"][0]["content"]
    # Union types are flattened for Groq's schema validator.
    props = body["tools"][0]["function"]["parameters"]["properties"]
    assert all(isinstance(p.get("type"), str) for p in props.values())


def test_tool_call_is_mapped_to_slots(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    result, _ = call_groq(monkeypatch, _groq_response({
        "intent": "book_doctor", "domain": "doctor", "specialization": "cardiologist",
        "city": "Bengaluru", "appointment_date": "2030-01-06",
    }))
    assert result.intent == "book_doctor"
    assert result.source == "groq"
    assert result.slots["specialization"] == "cardiologist"
    assert result.slots["city"] == "Bengaluru"


def test_confirm_attempt_is_passed_through(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    result, _ = call_groq(monkeypatch, _groq_response({"intent": "confirm_attempt"}), "yes")
    assert result.intent == "confirm_attempt"


# ------------------------------------------------------------------ failures
@pytest.mark.parametrize(
    "response,expected",
    [
        (httpx.Response(401, json={"error": "bad key"}), "rejected the API key"),
        (httpx.Response(429, json={"error": "slow down"}), "rate limit"),
        (httpx.Response(500, json={"error": "boom"}), "status 500"),
    ],
)
def test_http_errors_raise_unavailable(settings, monkeypatch, response, expected):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    with pytest.raises(groq_llm.GroqUnavailable, match=expected):
        call_groq(monkeypatch, response)


def test_timeout_raises_unavailable(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    with pytest.raises(groq_llm.GroqUnavailable, match="timed out"):
        call_groq(monkeypatch, httpx.TimeoutException("too slow"))


def test_connection_error_raises_unavailable(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    with pytest.raises(groq_llm.GroqUnavailable, match="Could not reach"):
        call_groq(monkeypatch, httpx.ConnectError("no route"))


def test_missing_tool_call_raises_unavailable(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    with pytest.raises(groq_llm.GroqUnavailable, match="no structured intent"):
        call_groq(monkeypatch, _groq_response(None))


def test_malformed_arguments_raise_unavailable(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    with pytest.raises(groq_llm.GroqUnavailable, match="malformed"):
        call_groq(monkeypatch, _groq_response("{not json"))


def test_missing_key_raises_unavailable(settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", None)
    with pytest.raises(groq_llm.GroqUnavailable, match="not configured"):
        groq_llm.parse_with_groq(
            "hello", system_prompt=SYSTEM_PROMPT, intent_tool=INTENT_TOOL,
            to_parse_result=_to_parse_result, today_iso="2030-01-01",
        )


def test_dispatcher_wraps_groq_errors(settings, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", None)
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    monkeypatch.setattr(settings, "llm_provider", "auto")
    monkeypatch.setattr(groq_llm, "parse_with_groq",
                        lambda *a, **k: (_ for _ in ()).throw(groq_llm.GroqUnavailable("down")))
    with pytest.raises(LLMUnavailable, match="down"):
        llm.parse_with_llm("hello", today_iso="2030-01-01")


# -------------------------------------------------------------- integration
def test_chat_uses_groq_and_reports_the_mode(client, user_headers, settings, monkeypatch):
    monkeypatch.setattr(settings, "anthropic_api_key", None)
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    monkeypatch.setattr(settings, "llm_provider", "auto")
    monkeypatch.setattr(
        groq_llm, "parse_with_groq",
        lambda *a, **k: _to_parse_result({
            "intent": "book_flower", "domain": "flower", "flower_type": "rose",
            "quantity": 12, "recipient_name": "Priya", "delivery_date": "2030-01-02",
        }),
    )
    body = client.post("/api/chat", headers=user_headers,
                       json={"message": "a dozen roses for Priya"}).json()
    assert body["ai_mode"] == "groq"
    assert body["missing_slots"] == ["delivery_address"]


def test_chat_falls_back_when_groq_is_down(client, user_headers, settings, monkeypatch, db):
    from app.models import Booking

    monkeypatch.setattr(settings, "anthropic_api_key", None)
    monkeypatch.setattr(settings, "groq_api_key", "gsk_test")
    monkeypatch.setattr(settings, "llm_provider", "auto")
    monkeypatch.setattr(groq_llm, "parse_with_groq",
                        lambda *a, **k: (_ for _ in ()).throw(groq_llm.GroqUnavailable("rate limit")))

    body = client.post("/api/chat", headers=user_headers,
                       json={"message": "Send 12 red roses to Priya tomorrow"}).json()
    assert body["ai_mode"] == "offline"
    assert "offline mode" in (body["fallback_notice"] or "")
    assert body["intent"] == "book_flower"  # offline parser still understood it
    assert db.query(Booking).count() == 0


def test_groq_key_is_never_exposed(client, user_headers, settings, monkeypatch):
    monkeypatch.setattr(settings, "groq_api_key", "gsk_super_secret_value")
    for path in ["/healthz", "/", "/api/auth/me", "/api/test-tools/scenarios"]:
        assert "gsk_" not in client.get(path, headers=user_headers).text
    assert "gsk_" not in client.post("/api/chat", headers=user_headers,
                                     json={"message": "hello"}).text
