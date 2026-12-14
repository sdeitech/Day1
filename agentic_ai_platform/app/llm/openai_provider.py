"""OpenAI provider: Chat Completions for text and structured output."""
from __future__ import annotations

import openai

from .base_provider import LLMError, LLMProvider, LLMRefusalError, T


class OpenAIProvider(LLMProvider):
    name = "openai"

    def __init__(self, model: str, api_key: str | None = None, reasoning_effort: str | None = None,
                 temperature: float | None = None, seed: int | None = None, timeout: float = 60.0):
        self.client = openai.OpenAI(api_key=api_key or None, timeout=timeout)
        self.model = model
        self.effort = reasoning_effort  # for reasoning models (gpt-5*, o*); None for others
        # Repeatable output: temperature 0 + a fixed seed. gpt-5.x accepts temperature 0 only with
        # reasoning_effort "none". OpenAI treats the seed as best effort, not a hard guarantee.
        self.temperature = temperature
        self.seed = seed

    def _chat_args(self, system: str, messages: list[dict]) -> dict:
        args = {"model": self.model, "messages": [{"role": "system", "content": system}, *messages]}
        if self.effort:
            args["reasoning_effort"] = self.effort
        if self.temperature is not None:
            args["temperature"] = self.temperature
        if self.seed is not None:
            args["seed"] = self.seed
        return args

    def generate_text(self, system: str, messages: list[dict], max_tokens: int = 4096) -> str:
        try:
            resp = self.client.chat.completions.create(**self._chat_args(system, messages), max_completion_tokens=max_tokens)
        except openai.APIError as e:
            raise LLMError(f"OpenAI error: {e}") from e
        msg = resp.choices[0].message
        if msg.refusal:
            raise LLMRefusalError(msg.refusal)
        if not msg.content:
            raise LLMError("OpenAI returned no text")
        return msg.content.strip()

    def generate_structured(self, system: str, messages: list[dict], schema: type[T]) -> T:
        try:
            resp = self.client.chat.completions.parse(**self._chat_args(system, messages), response_format=schema)
        except openai.APIError as e:
            raise LLMError(f"OpenAI error: {e}") from e
        msg = resp.choices[0].message
        if msg.refusal:
            raise LLMRefusalError(msg.refusal)
        if msg.parsed is None:
            raise LLMError("OpenAI returned no structured output")
        return msg.parsed

