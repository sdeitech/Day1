"""OpenAI implementations (also usable with any OpenAI-compatible endpoint via *_BASE_URL)."""
from __future__ import annotations

import logging
import time
from typing import Any

from openai import AsyncOpenAI, OpenAIError

from app.ai.providers.base import LLMResponse, ToolCall
from app.core.config import Settings
from app.core.errors import ProviderError

log = logging.getLogger(__name__)


def _client(settings: Settings, base_url: str | None) -> AsyncOpenAI:
    if not settings.openai_api_key:
        raise ProviderError("config", "OPENAI_API_KEY is not set")
    return AsyncOpenAI(api_key=settings.openai_api_key, base_url=base_url, timeout=60, max_retries=2)


def _strip_extra(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Remove provider-specific fields stored in history by other providers."""
    out = []
    for m in messages:
        if m.get("tool_calls"):
            m = {**m, "tool_calls": [{k: v for k, v in c.items() if k != "extra"} for c in m["tool_calls"]]}
        out.append(m)
    return out


class OpenAILLM:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = _client(settings, settings.llm_base_url)

    async def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        started = time.perf_counter()
        try:
            resp = await self.client.chat.completions.create(
                model=self.settings.llm_model,
                messages=_strip_extra(messages),
                tools=tools or None,
                tool_choice="auto" if tools else None,
                temperature=self.settings.llm_temperature,
            )
        except OpenAIError as exc:
            raise ProviderError("llm", str(exc)) from exc
        finally:
            log.info("llm latency_ms=%d", (time.perf_counter() - started) * 1000)
        msg = resp.choices[0].message
        calls = [ToolCall(id=c.id, name=c.function.name, arguments=c.function.arguments or "{}") for c in (msg.tool_calls or [])]
        return LLMResponse(content=msg.content, tool_calls=calls)


class OpenAISTT:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = _client(settings, settings.stt_base_url)

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str:
        started = time.perf_counter()
        try:
            kwargs: dict[str, Any] = {"model": self.settings.stt_model, "file": (filename, audio, content_type)}
            if self.settings.stt_language:
                kwargs["language"] = self.settings.stt_language
            # Bias recognition towards clinic vocabulary.
            kwargs["prompt"] = "Clinic appointment call. Doctor, cardiologist, dermatologist, appointment, reschedule, cancel."
            result = await self.client.audio.transcriptions.create(**kwargs)
        except OpenAIError as exc:
            raise ProviderError("stt", str(exc)) from exc
        finally:
            log.info("stt latency_ms=%d bytes=%d", (time.perf_counter() - started) * 1000, len(audio))
        return (getattr(result, "text", None) or "").strip()


class OpenAITTS:
    audio_format = "mp3"

    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = _client(settings, settings.tts_base_url)

    async def synthesize(self, text: str) -> bytes:
        started = time.perf_counter()
        try:
            kwargs: dict[str, Any] = {
                "model": self.settings.tts_model, "voice": self.settings.tts_voice, "input": text,
                "response_format": self.audio_format,
            }
            if self.settings.tts_instructions and "tts-1" not in self.settings.tts_model:
                kwargs["instructions"] = self.settings.tts_instructions
            resp = await self.client.audio.speech.create(**kwargs)
            data = resp.content
        except OpenAIError as exc:
            raise ProviderError("tts", str(exc)) from exc
        finally:
            log.info("tts latency_ms=%d chars=%d", (time.perf_counter() - started) * 1000, len(text))
        return data
