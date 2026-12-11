"""Google Gemini implementations of the LLM, STT and TTS providers (google-genai SDK).

The agent keeps history in OpenAI chat format; this module translates it to Gemini `Content`s and back,
including the thought signatures Gemini requires to be echoed back with function calls.
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
import re
import time
import uuid
import wave
from typing import Any

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from app.ai.providers.base import LLMResponse, ToolCall
from app.core.config import Settings
from app.core.errors import ProviderError

log = logging.getLogger(__name__)
_clients: dict[str, genai.Client] = {}


def _client(settings: Settings) -> genai.Client:
    if not settings.gemini_api_key:
        raise ProviderError("config", "GEMINI_API_KEY is not set")
    key = f"{settings.gemini_api_version}:{settings.gemini_api_key[-6:]}"
    if key not in _clients:
        _clients[key] = genai.Client(
            api_key=settings.gemini_api_key,
            # SDK-level retries disabled: `_generate` retries with a bounded wait so slow turns degrade predictably.
            http_options=types.HttpOptions(
                api_version=settings.gemini_api_version, timeout=60_000,
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
    return _clients[key]


_RETRY_DELAY_RE = re.compile(r"retry in ([0-9.]+)s", re.IGNORECASE)


async def _generate(client: genai.Client, stage: str, *, attempts: int = 3, max_wait: float = 12.0, **kwargs):
    """generate_content with retries on rate limits (honouring the server's suggested delay) and 5xx."""
    waited = 0.0
    for attempt in range(1, attempts + 1):
        try:
            return await client.aio.models.generate_content(**kwargs)
        except genai_errors.APIError as exc:
            retryable = exc.code in (429, 500, 503, 504)
            match = _RETRY_DELAY_RE.search(str(exc.message or ""))
            delay = float(match.group(1)) + 0.25 if match else 1.5 * attempt
            if not retryable or attempt == attempts or waited + delay > max_wait:
                raise ProviderError(stage, f"{exc.code} {(exc.message or '').splitlines()[0][:200]}") from exc
            log.warning("%s rate-limited/unavailable (%s); retrying in %.1fs", stage, exc.code, delay)
            await asyncio.sleep(delay)
            waited += delay
    raise ProviderError(stage, "exhausted retries")  # pragma: no cover


def _clean_schema(schema: dict) -> dict:
    """Drop JSON-schema keywords Gemini function declarations don't need."""
    out = {k: v for k, v in schema.items() if k != "additionalProperties"}
    if "properties" in out:
        out["properties"] = {k: _clean_schema(v) for k, v in out["properties"].items()}
    return out


def _tools(tools: list[dict[str, Any]]) -> list[types.Tool]:
    if not tools:
        return []
    decls = []
    for t in tools:
        fn = t["function"]
        params = _clean_schema(fn.get("parameters") or {"type": "object", "properties": {}})
        kwargs: dict[str, Any] = {"name": fn["name"], "description": fn.get("description", "")}
        if params.get("properties"):
            kwargs["parameters_json_schema"] = params
        decls.append(types.FunctionDeclaration(**kwargs))
    return [types.Tool(function_declarations=decls)]


def to_gemini_contents(messages: list[dict[str, Any]]) -> tuple[str | None, list[types.Content]]:
    """OpenAI-format chat messages -> (system_instruction, contents)."""
    system: list[str] = []
    contents: list[types.Content] = []
    call_names: dict[str, str] = {}

    def append(role: str, parts: list[types.Part]) -> None:
        if not parts:
            return
        if contents and contents[-1].role == role:
            contents[-1].parts.extend(parts)
        else:
            contents.append(types.Content(role=role, parts=parts))

    for m in messages:
        role = m["role"]
        if role == "system":
            system.append(m["content"])
        elif role == "user":
            append("user", [types.Part(text=m["content"])])
        elif role == "assistant":
            parts: list[types.Part] = []
            if m.get("content"):
                parts.append(types.Part(text=m["content"]))
            for c in m.get("tool_calls") or []:
                fn = c["function"]
                call_names[c["id"]] = fn["name"]
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except json.JSONDecodeError:
                    args = {}
                sig = (c.get("extra") or {}).get("thought_signature")
                parts.append(types.Part(
                    function_call=types.FunctionCall(name=fn["name"], args=args),
                    thought_signature=base64.b64decode(sig) if sig else None,
                ))
            append("model", parts)
        elif role == "tool":
            try:
                payload = json.loads(m["content"])
            except (json.JSONDecodeError, TypeError):
                payload = {"result": m["content"]}
            if not isinstance(payload, dict):
                payload = {"result": payload}
            name = call_names.get(m.get("tool_call_id", ""), "tool")
            append("user", [types.Part(function_response=types.FunctionResponse(name=name, response=payload))])

    if contents and contents[0].role == "model":
        # Gemini expects the conversation to open with the user; the call connecting is that first event.
        contents.insert(0, types.Content(role="user", parts=[types.Part(text="(The patient's call has connected.)")]))
    return ("\n\n".join(system) or None), contents


class GeminiLLM:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = _client(settings)

    async def complete(self, messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> LLMResponse:
        system, contents = to_gemini_contents(messages)
        config: dict[str, Any] = {
            "system_instruction": system,
            "temperature": self.settings.llm_temperature,
            "tools": _tools(tools) or None,
            "automatic_function_calling": types.AutomaticFunctionCallingConfig(disable=True),
        }
        if self.settings.gemini_thinking_level:
            config["thinking_config"] = types.ThinkingConfig(thinking_level=self.settings.gemini_thinking_level)
        started = time.perf_counter()
        try:
            resp = await _generate(
                self.client, "llm", model=self.settings.llm_model, contents=contents,
                config=types.GenerateContentConfig(**config),
            )
        finally:
            log.info("llm latency_ms=%d", (time.perf_counter() - started) * 1000)

        parts = (resp.candidates[0].content.parts if resp.candidates and resp.candidates[0].content else None) or []
        texts: list[str] = []
        calls: list[ToolCall] = []
        for p in parts:
            if p.function_call:
                extra = {"thought_signature": base64.b64encode(p.thought_signature).decode()} if p.thought_signature else None
                calls.append(ToolCall(
                    id=p.function_call.id or f"call_{uuid.uuid4().hex[:12]}",
                    name=p.function_call.name,
                    arguments=json.dumps(p.function_call.args or {}),
                    extra=extra,
                ))
            elif p.text and not p.thought:
                texts.append(p.text)
        return LLMResponse(content="".join(texts).strip() or None, tool_calls=calls)


_NO_SPEECH = "<no speech>"


class GeminiSTT:
    """Transcription via a Gemini multimodal model (audio in, text out)."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = _client(settings)

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str:
        lang = f" The caller speaks {self.settings.stt_language} (they may mix in other languages)." if self.settings.stt_language else ""
        prompt = (
            "Transcribe the caller's speech in this audio from a clinic appointment phone call, verbatim."
            f"{lang} Write numbers (phone numbers, dates, times) as digits. Output only the transcript text, "
            f"with no labels or commentary. If there is no intelligible speech, output exactly {_NO_SPEECH}."
        )
        started = time.perf_counter()
        try:
            resp = await _generate(
                self.client, "stt", model=self.settings.stt_model,
                contents=[types.Part.from_bytes(data=audio, mime_type=content_type or "audio/wav"), prompt],
                config=types.GenerateContentConfig(temperature=0.0),
            )
        finally:
            log.info("stt latency_ms=%d bytes=%d", (time.perf_counter() - started) * 1000, len(audio))
        text = (resp.text or "").strip()
        return "" if not text or _NO_SPEECH in text.lower() else text


def _pcm_to_wav(pcm: bytes, rate: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm)
    return buf.getvalue()


class GeminiTTS:
    audio_format = "wav"

    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = _client(settings)

    async def synthesize(self, text: str) -> bytes:
        config = types.GenerateContentConfig(
            response_modalities=["AUDIO"],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=self.settings.tts_voice)
                )
            ),
        )
        started = time.perf_counter()
        try:
            # Short wait budget: a late voice is worse than the browser voice fallback.
            resp = await _generate(self.client, "tts", attempts=2, max_wait=4.0, model=self.settings.tts_model,
                                   contents=text, config=config)
        finally:
            log.info("tts latency_ms=%d chars=%d", (time.perf_counter() - started) * 1000, len(text))
        try:
            blob = next(p.inline_data for p in resp.candidates[0].content.parts if p.inline_data)
        except (StopIteration, AttributeError, IndexError, TypeError):
            raise ProviderError("tts", "No audio returned") from None
        mime = (blob.mime_type or "").lower()
        if "wav" in mime:
            return blob.data
        # Raw 16-bit PCM (audio/L16; rate=24000) -> WAV so browsers can decode it.
        match = re.search(r"rate=(\d+)", mime)
        return _pcm_to_wav(blob.data, int(match.group(1)) if match else 24000)
