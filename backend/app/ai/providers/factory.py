"""Provider registry. Add a new vendor by registering a constructor under a name and setting *_PROVIDER."""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

from app.ai.providers.base import LLMProvider, STTProvider, TTSProvider
from app.ai.providers.gemini_provider import GeminiLLM, GeminiSTT, GeminiTTS
from app.ai.providers.openai_provider import OpenAILLM, OpenAISTT, OpenAITTS
from app.core.config import Settings, get_settings
from app.core.errors import ProviderError

LLM_REGISTRY: dict[str, Callable[[Settings], Any]] = {"openai": OpenAILLM, "gemini": GeminiLLM}
STT_REGISTRY: dict[str, Callable[[Settings], Any]] = {"openai": OpenAISTT, "gemini": GeminiSTT}
TTS_REGISTRY: dict[str, Callable[[Settings], Any]] = {"openai": OpenAITTS, "gemini": GeminiTTS}

_cache: dict[str, Any] = {}
_overrides: dict[str, Any] = {}


def override(kind: str, instance: Any | None) -> None:
    """Inject a provider instance (used by tests)."""
    if instance is None:
        _overrides.pop(kind, None)
    else:
        _overrides[kind] = instance


def _build(kind: str, registry: dict, name: str):
    if kind in _overrides:
        return _overrides[kind]
    key = f"{kind}:{name}"
    if key not in _cache:
        if name not in registry:
            raise ProviderError("config", f"Unknown {kind} provider '{name}'")
        _cache[key] = registry[name](get_settings())
    return _cache[key]


def get_llm() -> LLMProvider:
    return _build("llm", LLM_REGISTRY, get_settings().llm_provider)


def get_stt() -> STTProvider:
    return _build("stt", STT_REGISTRY, get_settings().stt_provider)


def get_tts() -> TTSProvider:
    return _build("tts", TTS_REGISTRY, get_settings().tts_provider)
