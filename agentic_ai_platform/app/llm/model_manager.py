"""Picks the configured LLM provider, with an optional fallback provider if the first one fails."""
from __future__ import annotations

import logging

from .base_provider import LLMError, LLMProvider, T

log = logging.getLogger(__name__)


def build_provider(name: str, cfg) -> LLMProvider:
    if name == "claude":
        from .claude_provider import ClaudeProvider
        return ClaudeProvider(model=cfg["CLAUDE_MODEL"], api_key=cfg.get("ANTHROPIC_API_KEY") or None,
                              effort=cfg["CLAUDE_EFFORT"])
    if name == "openai":
        from .openai_provider import OpenAIProvider
        temperature, seed = cfg.get("OPENAI_TEMPERATURE", ""), cfg.get("OPENAI_SEED", "")
        return OpenAIProvider(model=cfg["OPENAI_MODEL"], api_key=cfg.get("OPENAI_API_KEY") or None,
                              reasoning_effort=cfg.get("OPENAI_REASONING_EFFORT") or None,
                              temperature=float(temperature) if temperature != "" else None,
                              seed=int(seed) if seed != "" else None)
    raise LLMError(f"Unknown LLM provider '{name}'")


class FallbackProvider(LLMProvider):
    """Tries each provider in order. LLM calls have no side effects, so retrying is safe."""

    def __init__(self, providers: list[LLMProvider]):
        self.providers = providers
        self.name = providers[0].name

    def _first_success(self, method: str, providers: list[LLMProvider], *args):
        last = None
        for p in providers:
            try:
                return getattr(p, method)(*args)
            except LLMError as e:
                log.warning("LLM provider %s failed: %s", p.name, e)
                last = e
        raise LLMError(f"All LLM providers failed: {last}")

    def generate_text(self, system, messages, max_tokens=4096) -> str:
        return self._first_success("generate_text", self.providers, system, messages, max_tokens)

    def generate_structured(self, system, messages, schema: type[T]) -> T:
        return self._first_success("generate_structured", self.providers, system, messages, schema)


class ModelManager:
    def __init__(self, cfg, overrides: dict[str, LLMProvider] | None = None):
        self.cfg = cfg
        self._providers: dict[str, LLMProvider] = dict(overrides or {})

    def _load(self, name: str) -> LLMProvider:
        if name not in self._providers:
            self._providers[name] = build_provider(name, self.cfg)
        return self._providers[name]

    def get(self, preferred: str | None = None) -> LLMProvider:
        names = [preferred or self.cfg["LLM_PROVIDER"]]
        fallback = self.cfg.get("LLM_FALLBACK_PROVIDER")
        if fallback and fallback not in names:
            names.append(fallback)
        providers = []
        for n in names:
            try:
                providers.append(self._load(n))
            except Exception as e:  # e.g. missing API key: skip it, the next provider may work
                log.warning("Could not initialise LLM provider %s: %s", n, e)
        if not providers:
            raise LLMError("No LLM provider could be initialised; check LLM_PROVIDER and API keys in .env")
        return providers[0] if len(providers) == 1 else FallbackProvider(providers)
