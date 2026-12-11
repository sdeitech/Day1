"""LLM provider chain: Claude -> Gemini -> offline, with fake clients (no network, no cost)."""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient
from google.genai import types

from app.main import create_app

ROOT = Path(__file__).resolve().parent.parent
ORDER_ARGS = {"customer_name": "Kim Park", "item_name": "tulips", "delivery_address": "1 Main St",
              "delivery_date": "2027-05-01", "quantity": 2}


class FakeClaude:
    """Mimics client.beta.messages.create: first asks for place_order, then answers with the reference."""

    def __init__(self, fail: Exception | None = None, refuse: bool = False):
        self.fail, self.refuse, self.calls = fail, refuse, []
        self.beta = NS(messages=NS(create=self.create))

    def create(self, **kwargs):
        self.calls.append({**kwargs, "messages": list(kwargs["messages"])})  # snapshot: the list keeps growing
        if self.fail:
            raise self.fail
        if self.refuse:
            return NS(stop_reason="refusal", content=[])
        last = kwargs["messages"][-1]["content"]
        if isinstance(last, str):
            block = NS(type="tool_use", id="toolu_1", name="place_order", input=ORDER_ARGS)
            return NS(stop_reason="tool_use", content=[NS(type="thinking", thinking=""), block])
        result = json.loads(last[0]["content"])
        text = f"Done! Your order {result['order']['order_ref']} totals ${result['order']['total_price']:.2f}."
        return NS(stop_reason="end_turn", content=[NS(type="text", text=text)])


class FakeGemini:
    def __init__(self, fail: Exception | None = None):
        self.fail, self.calls = fail, 0
        self.models = NS(generate_content=self.generate_content)

    def generate_content(self, model, contents, config):
        self.calls += 1
        if self.fail:
            raise self.fail
        return NS(function_calls=None, text="Hello from Gemini")


@pytest.fixture
def make_client(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)

    def build(claude=None, gemini=None, mode="auto"):
        config = tmp_path / "businesses.json"
        shutil.copy(ROOT / "businesses.json", config)
        app = create_app(db_path=str(tmp_path / f"{id(claude)}-{id(gemini)}.db"), config_path=str(config),
                         agent_mode=mode, claude_client=claude, gemini_client=gemini)
        return TestClient(app)

    return build


def chat(client, message="Send 2 tulips to 1 Main St on 2027-05-01, I'm Kim Park"):
    res = client.post("/api/chat", json={"session_id": "llm", "message": message})
    assert res.status_code == 200, res.text
    return res.json()


def test_claude_tool_loop(make_client):
    claude, gemini = FakeClaude(), FakeGemini()
    client = make_client(claude, gemini)
    health = client.get("/api/health").json()
    assert (health["mode"], health["model"], health["providers"]) == ("claude", "claude-opus-5-5",
                                                                      ["claude", "gemini", "mock"])

    r = chat(client)
    assert r["mode"] == "claude" and "fallback_reason" not in r
    assert r["tool_calls"] == [{"name": "place_order", "business": "florist", "args": ORDER_ARGS, "ok": True}]
    assert "$59.98" in r["reply"]
    assert gemini.calls == 0

    first, second = claude.calls
    assert first["model"] == "claude-opus-5-5"
    assert first["fallbacks"] == "default" and first["betas"] == ["server-side-fallback-2026-07-01"]
    assert first["output_config"] == {"effort": "medium"}
    assert len(first["tools"]) == 10 and "Evergreen Wellness Center" in first["system"]
    assert {t["name"] for t in first["tools"]} >= {"book_appointment", "place_order"}
    tool_result = second["messages"][-1]["content"][0]
    assert tool_result["tool_use_id"] == "toolu_1" and tool_result["is_error"] is False

    order = client.get("/api/florist/orders").json()["orders"][0]
    assert (order["item_name"], order["total_price"]) == ("Spring Tulip Medley", 59.98)


def test_claude_failure_falls_back_to_gemini(make_client):
    claude, gemini = FakeClaude(fail=RuntimeError("overloaded")), FakeGemini()
    r = chat(make_client(claude, gemini), "hello")
    assert r["mode"] == "gemini" and r["reply"] == "Hello from Gemini"
    assert "Claude request failed" in r["fallback_reason"]


def test_both_fail_falls_back_offline(make_client):
    client = make_client(FakeClaude(fail=RuntimeError("down")), FakeGemini(fail=RuntimeError("quota")))
    r = chat(client, "Show me the doctors")
    assert r["mode"] == "mock" and r["tool_calls"][0]["name"] == "list_providers"
    assert "Claude request failed" in r["fallback_reason"] and "Gemini request failed" in r["fallback_reason"]


def test_refusal_is_answered_not_rerouted(make_client):
    gemini = FakeGemini()
    r = chat(make_client(FakeClaude(refuse=True), gemini), "something off-topic")
    assert r["mode"] == "claude" and "can't help" in r["reply"]
    assert gemini.calls == 0


def test_forced_claude_without_credentials(make_client, monkeypatch):
    import app.config as config

    monkeypatch.setattr(config.Path, "home", lambda: Path("Z:/nonexistent"))
    client = make_client(mode="claude")
    r = chat(client, "Show me the doctors")
    assert r["mode"] == "mock" and "AGENT_MODE=claude" in r["fallback_reason"]
