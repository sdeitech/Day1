"""The neutral wrapper: provider switching, bounded retry, permanent versus transient errors, timeout, fallback, cancellation."""

import asyncio

import pytest
from conftest import FakeProvider, fail, no_sleep, ok

from ai.config import build_gateway, providers
from ai.contracts import AIRequest, Capability, Document, ErrorKind
from ai.gateway import AIGateway, OutputRejected, RetryPolicy, Routing

pytestmark = pytest.mark.anyio
GOOD = '{"x": 1}'


def req(task="pharmacy_invoice", capability=Capability.DOCUMENT_EXTRACTION):
    return AIRequest("cid-12345678", capability, task, document=Document(b"%PDF-1.4", "application/pdf"))


def gateway(fakes, order, attempts=3, timeout=5.0):
    return AIGateway({f.name: f for f in fakes}, Routing(order[0], order[1:]), RetryPolicy(max_attempts=attempts, attempt_timeout=timeout), sleep=no_sleep)


def as_json(response):
    import json
    try:
        return json.loads(response.text)
    except ValueError:
        raise OutputRejected("invalid_json", "not JSON") from None


async def test_provider_is_chosen_by_configuration():
    a, b = FakeProvider("a", [ok("a", GOOD)]), FakeProvider("b", [ok("b", GOOD)])
    assert (await gateway([a, b], ["b", "a"]).execute(req())).provider == "b"
    assert (await gateway([a, b], ["a", "b"]).execute(req())).provider == "a"
    per_task = AIGateway({"a": a, "b": b}, Routing("a", [], {"contract": ["b"]}), sleep=no_sleep)
    assert (await per_task.execute(req("contract"))).provider == "b"


def test_only_configured_providers_are_registered():
    env = {"OPENAI_API_KEY": "sk-x", "OPENAI_MODEL": "m", "GEMINI_API_KEY": "g", "AI_LOCAL_OCR": "off"}  # gemini has no model
    assert set(providers(env, client=None)) == {"local", "openai"}
    built = build_gateway({"AI_PROVIDER": "openai", "AI_FALLBACKS": "gemini, local", "AI_MAX_ATTEMPTS": "9"})
    assert built.routing.order("x") == ["openai", "gemini", "local"] and built.retry.max_attempts == 5  # capped
    legacy = build_gateway({"ANTHROPIC_API_KEY": "k", "MODEL_ID": "m"})
    assert legacy.routing.primary == "anthropic"  # old .env files keep working the same way


async def test_retry_is_bounded():
    a = FakeProvider("a", [fail("a", ErrorKind.TRANSIENT)])
    result = await gateway([a], ["a"], attempts=3).execute(req())
    assert not result.ok and a.calls == 3
    assert result.error["attempts"] == 3 and result.error["retried"] is True and result.error["error_kind"] == "transient"
    assert result.error["provider"] == "a" and "error_code" in result.error and "error_message" in result.error


@pytest.mark.parametrize("kind", [ErrorKind.AUTH, ErrorKind.BAD_REQUEST, ErrorKind.QUOTA, ErrorKind.REFUSED])
async def test_permanent_errors_are_not_retried(kind):
    a = FakeProvider("a", [fail("a", kind)])
    result = await gateway([a], ["a"]).execute(req())
    assert a.calls == 1 and result.error["retried"] is False


async def test_transient_then_success_on_same_provider():
    a = FakeProvider("a", [fail("a", ErrorKind.RATE_LIMITED), ok("a", GOOD)])
    result = await gateway([a], ["a"]).execute(req())
    assert result.ok and a.calls == 2 and not result.fallback_used


async def test_timeout_is_retried_then_falls_back():
    slow, b = FakeProvider("slow", [1.0]), FakeProvider("b", [ok("b", GOOD)])
    result = await gateway([slow, b], ["slow", "b"], attempts=2, timeout=0.02).execute(req())
    assert slow.calls == 2 and result.ok and result.provider == "b" and result.fallback_used
    assert [x.error["error_code"] for x in result.attempts if x.provider == "slow"] == ["attempt_timeout"] * 2


async def test_fallback_after_permanent_failure():
    a, b = FakeProvider("a", [fail("a", ErrorKind.AUTH)]), FakeProvider("b", [ok("b", GOOD)])
    result = await gateway([a, b], ["a", "b"]).execute(req())
    assert result.ok and result.provider == "b" and result.fallback_used and a.calls == 1


async def test_fallback_skips_providers_without_the_capability():
    a = FakeProvider("a", [fail("a", ErrorKind.TRANSIENT)])
    no_ocr = FakeProvider("b", [ok("b", GOOD)], capabilities=frozenset({Capability.TEXT_PROCESSING}))
    c = FakeProvider("c", [ok("c", GOOD)])
    result = await gateway([a, no_ocr, c], ["a", "b", "c"], attempts=1).execute(req())
    assert result.provider == "c" and no_ocr.calls == 0
    assert any(x.provider == "b" and x.outcome == "skipped" for x in result.attempts)


async def test_fallback_failure_gives_structured_error():
    a, b = FakeProvider("a", [fail("a", ErrorKind.TRANSIENT)]), FakeProvider("b", [fail("b", ErrorKind.AUTH)])
    result = await gateway([a, b], ["a", "b"], attempts=2).execute(req())
    assert not result.ok and result.error["providers_tried"] == ["a", "b"] and result.error["provider"] == "b"
    assert [x.provider for x in result.attempts] == ["a", "a", "b"]


async def test_no_fallback_loop():
    a = FakeProvider("a", [fail("a", ErrorKind.AUTH)])
    routing = Routing("a", ["a", "b", "a", "b"])
    assert routing.order("t") == ["a", "b"]
    result = await AIGateway({"a": a}, routing, sleep=no_sleep).execute(req())
    assert a.calls == 1 and not result.ok  # b is not configured, a is never tried twice


async def test_invalid_json_goes_to_fallback_without_retry():
    a, b = FakeProvider("a", [ok("a", "not json at all")]), FakeProvider("b", [ok("b", GOOD)])
    result = await gateway([a, b], ["a", "b"]).execute(req(), as_json)
    assert a.calls == 1 and result.ok and result.value == {"x": 1} and result.fallback_used
    assert result.attempts[0].outcome == "rejected_output"


async def test_unknown_adapter_bug_is_contained():
    class Broken(FakeProvider):
        async def execute(self, request):
            raise KeyError("boom")
    result = await gateway([Broken("a", []), FakeProvider("b", [ok("b", GOOD)])], ["a", "b"]).execute(req())
    assert result.ok and result.attempts[0].error["error_code"] == "adapter_error"


async def test_cancellation_stops_without_fallback():
    slow, b = FakeProvider("slow", [5.0]), FakeProvider("b", [ok("b", GOOD)])
    task = asyncio.create_task(gateway([slow, b], ["slow", "b"], timeout=30).execute(req()))
    await asyncio.sleep(0.02)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert b.calls == 0


async def test_no_compatible_provider():
    only_text = FakeProvider("a", [ok("a", GOOD)], capabilities=frozenset({Capability.TEXT_PROCESSING}))
    result = await gateway([only_text], ["a"]).execute(req())
    assert not result.ok and result.error["error_code"] == "no_provider"


def test_backoff_grows_and_is_capped():
    policy = RetryPolicy(base_delay=0.5, multiplier=2, max_delay=4, jitter=False)
    assert [policy.delay(n) for n in (1, 2, 3, 4, 5)] == [0.5, 1.0, 2.0, 4.0, 4.0]
    assert policy.delay(1, hint=3) == 3 and policy.delay(1, hint=60) == 4  # Retry-After is followed but capped
