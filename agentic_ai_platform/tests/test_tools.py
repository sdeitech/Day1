import httpx
import pytest
from pydantic import BaseModel

from app.integrations.base_integration import BaseIntegration, IntegrationError
from app.memory.conversation_memory import InMemoryStore
from app.tools.tool_executor import ToolExecutor
from app.tools.tool_registry import Tool, ToolContext, ToolRegistry


class _In(BaseModel):
    n: int


class CountingBookTool(Tool):
    name = "fake_book"
    description = "test"
    input_model = _In
    side_effect = True
    requires_confirmation = True

    def __init__(self):
        self.calls = 0

    def run(self, params, ctx):
        self.calls += 1
        return {"booked": params.n, "provider": "fake"}


def _ctx(**kw):
    return ToolContext(user_id="u", conversation_id="c", task_id="t", **kw)


@pytest.fixture
def setup():
    reg = ToolRegistry()
    tool = CountingBookTool()
    reg.register(tool)
    return ToolExecutor(reg, InMemoryStore()), tool


def test_registry_rejects_unconfirmed_side_effect_tool():
    class Bad(CountingBookTool):
        name = "bad"
        requires_confirmation = False

    with pytest.raises(ValueError):
        ToolRegistry().register(Bad())


def test_unregistered_tool_is_refused(setup):
    ex, _ = setup
    r = ex.execute("rm_rf", {}, _ctx())
    assert not r.success and "not registered" in r.error


def test_invalid_input_is_refused(setup):
    ex, tool = setup
    r = ex.execute("fake_book", {"n": "abc"}, _ctx(confirmed=True, idempotency_key="k"))
    assert not r.success and "Invalid input" in r.error and tool.calls == 0


def test_side_effect_requires_confirmation(setup):
    ex, tool = setup
    r = ex.execute("fake_book", {"n": 1}, _ctx(confirmed=False, idempotency_key="k"))
    assert not r.success and "confirmation" in r.error and tool.calls == 0


def test_side_effect_requires_idempotency_key(setup):
    ex, tool = setup
    r = ex.execute("fake_book", {"n": 1}, _ctx(confirmed=True))
    assert not r.success and tool.calls == 0


def test_idempotent_replay_does_not_execute_twice(setup):
    ex, tool = setup
    a = ex.execute("fake_book", {"n": 1}, _ctx(confirmed=True, idempotency_key="k1"))
    b = ex.execute("fake_book", {"n": 1}, _ctx(confirmed=True, idempotency_key="k1"))
    assert a.success and b.success and a.data == b.data
    assert tool.calls == 1


def test_http_retries_transient_then_succeeds(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda s: None)
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(503) if calls["n"] == 1 else httpx.Response(200, json={"ok": True})

    integ = BaseIntegration(max_retries=2, transport=httpx.MockTransport(handler))
    assert integ.get_json("https://x.test/") == {"ok": True}
    assert calls["n"] == 2


def test_http_timeout_raises_integration_error(monkeypatch):
    monkeypatch.setattr("time.sleep", lambda s: None)

    def handler(req):
        raise httpx.ReadTimeout("slow", request=req)

    integ = BaseIntegration(max_retries=1, transport=httpx.MockTransport(handler))
    with pytest.raises(IntegrationError) as e:
        integ.get_json("https://x.test/")
    assert e.value.transient


def test_http_4xx_not_retried(monkeypatch):
    calls = {"n": 0}

    def handler(req):
        calls["n"] += 1
        return httpx.Response(400, text="bad")

    with pytest.raises(IntegrationError):
        BaseIntegration(max_retries=3, transport=httpx.MockTransport(handler)).get_json("https://x.test/")
    assert calls["n"] == 1


def test_tools_endpoint_lists_registered_tools(client):
    tools = {t["name"]: t for t in client.get("/api/v1/agent/tools").get_json()["tools"]}
    assert {"weather_current", "currency_exchange_rate", "restaurant_book", "clinic_book"} <= set(tools)
    assert tools["restaurant_book"]["requires_confirmation"] is True
    assert tools["weather_current"]["side_effect"] is False


# ---------------- registry metadata (plan section 3.3)

def test_registered_tools_describe_every_required_field(client):
    tools = client.get("/api/v1/agent/tools").get_json()["tools"]
    assert {t["name"] for t in tools} >= {"weather_current", "currency_exchange_rate", "news_latest",
                                          "restaurant_search", "restaurant_book", "clinic_search", "clinic_book"}
    for t in tools:
        for key in ("name", "description", "input_schema", "output", "auth", "execution", "error_handling", "permissions"):
            assert t[key], (t["name"], key)
    book = next(t for t in tools if t["name"] == "restaurant_book")
    assert "confirmation" in book["permissions"] and "never retried" in book["error_handling"]


def test_news_tool_drops_removed_articles_and_keeps_key_out_of_url():
    from app.integrations.news_api import NewsAPI
    from .conftest import http_handler
    seen = []

    def spy(req):
        seen.append(str(req.url))
        return http_handler(req)

    out = NewsAPI("test-news-key", "in", transport=httpx.MockTransport(spy)).headlines()
    assert [a["title"] for a in out["articles"]] == ["Monsoon session begins", "Markets rally"]
    assert "test-news-key" not in seen[0] and "country=in" in seen[0]


def test_news_without_key_is_not_configured():
    from app.integrations.news_api import NewsAPI
    with pytest.raises(IntegrationError, match="not configured"):
        NewsAPI("", "in").headlines()
