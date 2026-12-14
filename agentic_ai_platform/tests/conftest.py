from __future__ import annotations

from datetime import timedelta

import httpx
import pytest

from app import create_app
from app.llm.base_provider import LLMError, LLMProvider
from app.agent.intent_detector import ExtractedEntity, IntentResult
from app.memory.conversation_memory import InMemoryStore
from app.validators.request_validator import today

TZ = "Asia/Kolkata"


def tomorrow() -> str:
    return (today(TZ) + timedelta(days=1)).isoformat()


def ir(intent: str, cont: bool = False, sel: str | None = None, dec: str = "none", **entities) -> IntentResult:
    return IntentResult(
        intent=intent, confidence=0.9, continues_active_task=cont, selected_option_id=sel, user_decision=dec,
        entities=[ExtractedEntity(name=k, value=str(v)) for k, v in entities.items()],
    )


class FakeLLM(LLMProvider):
    """Returns queued IntentResults for structured calls and a canned string for text calls."""

    name = "fake"

    def __init__(self):
        self.intents: list[IntentResult] = []
        self.text = "FAKE ANSWER"
        self.fail = False
        self.fail_text = False
        self.text_calls: list[tuple[str, list]] = []

    def queue(self, *results: IntentResult) -> None:
        self.intents.extend(results)

    def generate_text(self, system, messages, max_tokens=4096):
        if self.fail or self.fail_text:
            raise LLMError("down")
        self.text_calls.append((system, messages))
        return self.text

    def generate_structured(self, system, messages, schema):
        if self.fail:
            raise LLMError("down")
        assert self.intents, "FakeLLM: no queued intent result"
        return self.intents.pop(0)


def http_handler(request: httpx.Request) -> httpx.Response:
    host, params = request.url.host, dict(request.url.params)
    if host == "geocoding-api.open-meteo.com":
        if params["name"].lower() == "atlantisx":
            return httpx.Response(200, json={})
        return httpx.Response(200, json={"results": [{"name": params["name"].title(), "country": "India", "admin1": "Punjab",
                                                      "latitude": 30.7, "longitude": 76.8, "timezone": TZ}]})
    if host == "api.open-meteo.com":
        return httpx.Response(200, json={
            "timezone": TZ,
            "current": {"time": "2026-12-11T12:00", "temperature_2m": 21.5, "apparent_temperature": 20.9,
                        "relative_humidity_2m": 40, "weather_code": 1, "wind_speed_10m": 6.1, "precipitation": 0},
            "daily": {"temperature_2m_max": [23.0], "temperature_2m_min": [9.0], "precipitation_probability_max": [5]},
        })
    if host == "newsapi.org":
        if request.headers.get("X-Api-Key") != "test-news-key":
            return httpx.Response(401, json={"status": "error", "code": "apiKeyInvalid"})
        return httpx.Response(200, json={"status": "ok", "articles": [
            {"title": "Monsoon session begins", "source": {"name": "Example Times"}, "publishedAt": "2026-12-14T05:00:00Z",
             "url": "https://example.com/a", "description": "Parliament opens."},
            {"title": "[Removed]", "source": {"name": "x"}, "url": "https://example.com/removed"},
            {"title": "Markets rally", "source": {"name": "Example Biz"}, "publishedAt": "2026-12-14T04:00:00Z",
             "url": "https://example.com/b", "description": ""},
        ]})
    if host == "api.frankfurter.dev":
        return httpx.Response(200, json={"amount": 1.0, "base": params["base"], "date": "2026-12-10",
                                         "rates": {params["symbols"]: 84.5}})
    return httpx.Response(404)


@pytest.fixture
def fake_llm() -> FakeLLM:
    return FakeLLM()


@pytest.fixture
def app(fake_llm):
    cfg = {"TESTING": True, "LLM_PROVIDER": "fake", "LLM_FALLBACK_PROVIDER": "", "DEFAULT_TIMEZONE": TZ,
           "API_KEYS": set(), "RATE_LIMIT_PER_MINUTE": 0, "STATE_BACKEND": "memory", "HTTP_MAX_RETRIES": 1,
           "DATABASE_URL": "sqlite://", "NEWS_API_KEY": "test-news-key"}
    return create_app(cfg, store=InMemoryStore(), llm_overrides={"fake": fake_llm},
                      http_transport=httpx.MockTransport(http_handler))


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def chat(client):
    """chat(msg, conv_id=None) -> response json"""
    def _chat(message: str, conversation_id: str | None = None, user_id: str = "user_1"):
        body = {"message": message, "user_id": user_id}
        if conversation_id:
            body["conversation_id"] = conversation_id
        r = client.post("/api/v1/agent/chat", json=body)
        assert r.status_code == 200, r.get_json()
        return r.get_json()
    return _chat
