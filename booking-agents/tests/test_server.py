"""API tests with a fake model: website chat, WhatsApp webhook, demo, auth."""
import hashlib
import hmac
import importlib
import json

import pytest
from fastapi.testclient import TestClient


class EchoProvider:
    name = "claude"

    def turn(self, history, system, tools, user_text, context, run_tool):
        history += [{"role": "user", "content": user_text}, {"role": "assistant", "content": "echo: " + user_text}]
        return "echo: " + user_text


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("BOOKING_DB", str(tmp_path / "s.db"))
    import shutil, booking_agents.registry as r0
    shutil.copytree(r0.ROOT / "config", tmp_path / "cfg")
    monkeypatch.setattr(r0, "CONFIG_DIR", tmp_path / "cfg")
    monkeypatch.setenv("DEMO_MODE", "1")
    monkeypatch.setenv("ADMIN_TOKEN", "admintok")
    monkeypatch.setenv("WHATSAPP_VERIFY_TOKEN", "verifyme")
    monkeypatch.setenv("WHATSAPP_APP_SECRET", "appsecret")
    monkeypatch.setenv("WHATSAPP_TOKEN", "watok")
    import booking_agents.providers as prov
    monkeypatch.setattr(prov, "get_provider", lambda *a, **k: EchoProvider())
    import booking_agents.registry as reg
    monkeypatch.setattr(reg, "get_provider", lambda *a, **k: EchoProvider())
    import booking_agents.server as server
    server = importlib.reload(server)
    return server


def test_web_and_demo_chat(app):
    c = TestClient(app.app)
    assert c.post("/web/flowers/chat", json={"session_id": "web:1", "message": "hi"}).json()["reply"] == "echo: hi"
    assert c.post("/web/flowers/chat", json={"session_id": "whatsapp:1", "message": "hi"}).status_code == 400
    d = c.post("/demo/api/clinic/chat", json={"session_id": "web:2", "message": "chest pain"}).json()
    assert d["guardrail"] == "emergency"
    assert c.get("/v1/clinic/records").status_code == 401
    assert c.get("/v1/clinic/records", headers={"Authorization": "Bearer admintok"}).status_code == 200


def test_whatsapp_verify_and_message(app, monkeypatch):
    c = TestClient(app.app)
    r = c.get("/whatsapp/clinic/webhook", params={"hub.mode": "subscribe", "hub.verify_token": "verifyme", "hub.challenge": "42"})
    assert r.text == "42"
    sent = []
    monkeypatch.setattr(app.whatsapp, "send_text", lambda pnid, to, body: sent.append((pnid, to, body)))
    payload = {"entry": [{"changes": [{"value": {"metadata": {"phone_number_id": "PN1"},
               "messages": [{"id": "wamid.1", "from": "919876543210", "type": "text", "text": {"body": "hello"}}]}}]}]}
    body = json.dumps(payload).encode()
    bad = c.post("/whatsapp/clinic/webhook", content=body, headers={"X-Hub-Signature-256": "sha256=bad", "Content-Type": "application/json"})
    assert bad.status_code == 401
    sig = "sha256=" + hmac.new(b"appsecret", body, hashlib.sha256).hexdigest()
    for _ in range(2):  # duplicate delivery is ignored
        assert c.post("/whatsapp/clinic/webhook", content=body,
                      headers={"X-Hub-Signature-256": sig, "Content-Type": "application/json"}).status_code == 200
    assert sent == [("PN1", "919876543210", "echo: hello")]


def test_shared_whatsapp_webhook_routes_by_number(app, monkeypatch):
    monkeypatch.setenv("WHATSAPP_NUMBERS", "PNC:clinic,PNF:flowers")
    sent = []
    monkeypatch.setattr(app.whatsapp, "send_text", lambda pnid, to, body: sent.append((pnid, to, body)))
    c = TestClient(app.app)
    payload = {"entry": [{"changes": [{"value": {"metadata": {"phone_number_id": "PNF"},
               "messages": [{"id": "wamid.9", "from": "919800000000", "type": "text", "text": {"body": "roses"}}]}}]}]}
    body = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(b"appsecret", body, hashlib.sha256).hexdigest()
    assert c.post("/whatsapp/webhook", content=body, headers={"X-Hub-Signature-256": sig,
                  "Content-Type": "application/json"}).status_code == 200
    assert sent == [("PNF", "919800000000", "echo: roses")]
    msgs = app.REGISTRY.agents["flowers"].store.load_messages("flowers", "claude:whatsapp:919800000000")
    assert msgs and msgs[-1]["content"] == "echo: roses"


def test_setup_api_save_then_chat(app):
    c = TestClient(app.app)
    h = {"Authorization": "Bearer admintok"}
    assert c.get("/setup/api/state").status_code == 401
    st = c.get("/setup/api/state", headers=h).json()
    salon = next(t for t in st["templates"] if t["id"] == "salon")["config"]
    bad = c.post("/setup/api/save", json={**salon, "key": "Bad Key"}, headers=h)
    assert bad.status_code == 422
    assert c.post("/setup/api/save", json={**salon, "key": "glow"}, headers=h).json()["key"] == "glow"
    assert "glow" in [b["key"] for b in c.get("/setup/api/state", headers=h).json()["businesses"]]
    assert c.post("/web/glow/chat", json={"session_id": "web:z", "message": "hi"}).json()["reply"] == "echo: hi"
    assert c.delete("/setup/api/config/glow", headers=h).status_code == 200
    assert c.post("/web/glow/chat", json={"session_id": "web:z", "message": "hi"}).status_code == 404
    assert c.get("/setup").status_code == 200
