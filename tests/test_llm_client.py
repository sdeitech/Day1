"""The Claude client wrapper: request shape and error translation (no network)."""
from __future__ import annotations

from types import SimpleNamespace

import anthropic
import httpx2
import pytest

from agent.config import AgentConfig
from agent.llm_client import FALLBACK_BETA, AnthropicLLMClient
from utils.errors import LLMServiceError

REQ = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
OK = SimpleNamespace(content=[], stop_reason="end_turn", model="claude-opus-5-5",
                     usage=SimpleNamespace(input_tokens=1, output_tokens=1,
                                           cache_read_input_tokens=0))


class FakeMessages:
    def __init__(self, outcome):
        self.outcome, self.kwargs = outcome, None

    def create(self, **kwargs):
        self.kwargs = kwargs
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


def make_client(outcome, **cfg):
    messages, beta_messages = FakeMessages(outcome), FakeMessages(outcome)
    fake = SimpleNamespace(messages=messages, beta=SimpleNamespace(messages=beta_messages))
    return AnthropicLLMClient(AgentConfig(**cfg), client=fake), messages, beta_messages


def call(client):
    return client.create_message(system=[{"type": "text", "text": "s"}], tools=[],
                                 messages=[{"role": "user", "content": "hi"}])


def test_request_uses_opus_adaptive_thinking_effort_and_fallback():
    client, plain, beta = make_client(OK)
    call(client)
    assert plain.kwargs is None
    kw = beta.kwargs
    assert kw["model"] == "claude-opus-5-5"
    assert kw["thinking"] == {"type": "adaptive", "display": "summarized"}
    assert kw["output_config"] == {"effort": "medium"}
    assert kw["betas"] == [FALLBACK_BETA] and kw["fallbacks"] == "default"
    assert "temperature" not in kw and "tool_choice" not in kw


def test_fallbacks_can_be_disabled():
    client, plain, beta = make_client(OK, fallbacks="off", effort="high")
    call(client)
    assert beta.kwargs is None and plain.kwargs["output_config"] == {"effort": "high"}
    assert "betas" not in plain.kwargs


@pytest.mark.parametrize("exc,retryable", [
    (anthropic.AuthenticationError("bad key", response=httpx2.Response(401, request=REQ),
                                   body=None), False),
    (anthropic.RateLimitError("slow down", response=httpx2.Response(429, request=REQ),
                              body=None), True),
    (anthropic.InternalServerError("oops", response=httpx2.Response(500, request=REQ),
                                   body=None), True),
    (anthropic.APIConnectionError(request=REQ), True),
    (anthropic.APITimeoutError(request=REQ), True),
])
def test_sdk_errors_become_user_safe_errors(exc, retryable):
    client, _, _ = make_client(exc)
    with pytest.raises(LLMServiceError) as info:
        call(client)
    assert info.value.retryable is retryable
    assert "key" not in info.value.user_message.lower()


def test_config_from_env(monkeypatch):
    monkeypatch.setenv("CLAUDE_EFFORT", "bogus")
    monkeypatch.setenv("CLAUDE_FALLBACKS", "off")
    monkeypatch.setenv("AGENT_MAX_ITERATIONS", "1")
    cfg = AgentConfig.from_env()
    assert cfg.effort == "medium" and cfg.fallbacks == "off" and cfg.max_iterations == 2


def test_missing_credentials_become_config_error(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    exc = TypeError('"Could not resolve authentication method. Expected one of api_key, '
                    'auth_token, or credentials to be set."')
    client, _, _ = make_client(exc)
    with pytest.raises(LLMServiceError) as info:
        call(client)
    assert info.value.retryable is False and "credentials" in info.value.user_message
