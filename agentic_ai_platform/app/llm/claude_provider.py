"""Anthropic Claude provider.

Uses structured outputs (`messages.parse`) and server-side
refusal fallbacks (beta), so a request a safety classifier declines is retried on a fallback model."""
from __future__ import annotations

from contextlib import contextmanager

import anthropic

from .base_provider import LLMError, LLMProvider, LLMRefusalError, T

FALLBACK_BETA = "server-side-fallback-2026-07-01"


@contextmanager
def _as_llm_errors():
    """Turn SDK exceptions into LLMError so callers handle one error type."""
    try:
        yield
    except anthropic.RateLimitError as e:
        raise LLMError(f"Claude rate limited: {e}") from e
    except anthropic.APIStatusError as e:
        raise LLMError(f"Claude API error {e.status_code}: {e.message}") from e
    except anthropic.APIConnectionError as e:
        raise LLMError(f"Claude connection error: {e}") from e
    except TypeError as e:  # the SDK raises this when no credentials are configured
        raise LLMError("Claude credentials not configured (set ANTHROPIC_API_KEY or run `ant auth login`)") from e


class ClaudeProvider(LLMProvider):
    name = "claude"

    def __init__(self, model: str, api_key: str | None = None, effort: str = "low", timeout: float = 60.0):
        # With no key, the client also picks up `ant auth login` credentials.
        self.client = anthropic.Anthropic(api_key=api_key, timeout=timeout) if api_key else anthropic.Anthropic(timeout=timeout)
        self.model = model
        self.effort = effort

    def _args(self, system: str, messages: list[dict], max_tokens: int) -> dict:
        return dict(model=self.model, max_tokens=max_tokens, system=system, messages=messages,
                    output_config={"effort": self.effort}, betas=[FALLBACK_BETA], fallbacks="default")

    @staticmethod
    def _check(resp) -> None:
        if resp.stop_reason == "refusal":
            raise LLMRefusalError("Claude declined the request")

    def generate_text(self, system: str, messages: list[dict], max_tokens: int = 4096) -> str:
        with _as_llm_errors():
            resp = self.client.beta.messages.create(**self._args(system, messages, max_tokens))
        self._check(resp)
        text = "".join(b.text for b in resp.content if b.type == "text").strip()
        if not text:
            raise LLMError("Claude returned no text")
        return text

    def generate_structured(self, system: str, messages: list[dict], schema: type[T]) -> T:
        with _as_llm_errors():
            resp = self.client.beta.messages.parse(**self._args(system, messages, 4096), output_format=schema)
        self._check(resp)
        if resp.parsed_output is None:
            raise LLMError("Claude returned no structured output")
        return resp.parsed_output

