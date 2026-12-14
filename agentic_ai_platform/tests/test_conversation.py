import httpx

from app import create_app
from app.memory.conversation_memory import InMemoryStore

from .conftest import FakeLLM, http_handler, ir


def test_health(client):
    r = client.get("/api/v1/health")
    assert r.status_code == 200 and r.get_json()["status"] == "ok"


def test_create_and_fetch_conversation(client):
    r = client.post("/api/v1/conversations", json={"user_id": "u1"})
    assert r.status_code == 201
    cid = r.get_json()["conversation_id"]
    assert client.get(f"/api/v1/conversations/{cid}?user_id=u1").status_code == 200
    # other users get 404, not 403, so IDs can't be probed
    assert client.get(f"/api/v1/conversations/{cid}?user_id=u2").status_code == 404


def test_chat_into_unknown_conversation_404(client):
    r = client.post("/api/v1/agent/chat", json={"conversation_id": "conv_nope", "user_id": "u", "message": "hi"})
    assert r.status_code == 404


def test_validation_error_400(client):
    r = client.post("/api/v1/agent/chat", json={"user_id": "u", "message": ""})
    assert r.status_code == 400 and r.get_json()["error"] == "invalid_request"


def _secured_app(fake, **cfg):
    base = {"TESTING": True, "LLM_PROVIDER": "fake", "LLM_FALLBACK_PROVIDER": "", "STATE_BACKEND": "memory",
            "API_KEYS": {"secret-key"}, "RATE_LIMIT_PER_MINUTE": 0,
            "DATABASE_URL": "sqlite://"}
    base.update(cfg)
    return create_app(base, store=InMemoryStore(), llm_overrides={"fake": fake},
                      http_transport=httpx.MockTransport(http_handler)).test_client()


def test_api_key_required_when_configured():
    c = _secured_app(FakeLLM())
    assert c.get("/api/v1/agent/tools").status_code == 401
    assert c.get("/api/v1/agent/tools", headers={"X-API-Key": "wrong"}).status_code == 401
    assert c.get("/api/v1/agent/tools", headers={"X-API-Key": "secret-key"}).status_code == 200


def test_rate_limit():
    c = _secured_app(FakeLLM(), RATE_LIMIT_PER_MINUTE=2)
    h = {"X-API-Key": "secret-key"}
    codes = [c.get("/api/v1/agent/tools", headers=h).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


def test_history_persists_across_turns(chat, fake_llm):
    fake_llm.queue(ir("general_question"), ir("general_question"))
    r = chat("hi")
    chat("and again", r["conversation_id"])
    _, msgs = fake_llm.text_calls[-1]
    assert [m["content"] for m in msgs] == ["hi", "FAKE ANSWER", "and again"]


def test_openapi_spec_lists_every_endpoint(client):
    spec = client.get("/api/v1/openapi.json").get_json()
    assert set(spec["paths"]) == {"/api/v1/agent/chat", "/api/v1/agent/execute", "/api/v1/agent/status/{task_id}",
                                  "/api/v1/agent/tools", "/api/v1/conversations",
                                  "/api/v1/conversations/{conversation_id}", "/api/v1/health"}
    schemas = spec["components"]["schemas"]
    assert "AgentResponse" in schemas and "ExecutionStatus" in schemas
    assert client.get("/api/docs").status_code == 200
