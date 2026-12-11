"""Speech pipeline: patient audio -> STT -> agent (LLM + tools) -> TTS -> patient audio.

Transport-agnostic: the REST endpoint and the WebSocket stream both drive it through an `emit` callback.
"""
from __future__ import annotations

import asyncio
import base64
import io
import logging
import re
import uuid
import wave
from collections.abc import Awaitable, Callable
from typing import Any

from app.ai.agent import ReceptionistAgent
from app.ai.prompts.receptionist import greeting
from app.ai.providers.factory import get_llm, get_stt, get_tts
from app.core.config import Settings, get_settings
from app.core.errors import DomainError, NotFoundError, ProviderError
from app.db.session import get_sessionmaker
from app.models import MessageRole, SessionStatus
from app.services import conversation_service
from app.services.clinic_service import get_clinic_by_id
from app.sessions.state import SessionState
from app.sessions.store import SessionStore, get_session_store

log = logging.getLogger(__name__)
Emit = Callable[[dict[str, Any]], Awaitable[None]]

_SENTENCE_RE = re.compile(r"(?<=[.!?])\s+")


def split_for_speech(text: str, min_len: int = 40) -> list[str]:
    """Split into sentence groups so the first audio arrives quickly without too many TTS calls."""
    parts = [p.strip() for p in _SENTENCE_RE.split(text.strip()) if p.strip()]
    chunks: list[str] = []
    for part in parts:
        if chunks and len(chunks[-1]) < min_len:
            chunks[-1] = f"{chunks[-1]} {part}"
        else:
            chunks.append(part)
    return chunks


def pcm16_to_wav(pcm: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(pcm)
    return buf.getvalue()


def join_audio(chunks: list[bytes], audio_format: str | None) -> bytes:
    """Concatenate synthesized chunks into one playable file (WAV needs a single header)."""
    if audio_format != "wav" or len(chunks) <= 1:
        return b"".join(chunks)
    frames, params = [], None
    for c in chunks:
        with wave.open(io.BytesIO(c), "rb") as r:
            params = params or r.getparams()
            frames.append(r.readframes(r.getnframes()))
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setparams(params)
        w.writeframes(b"".join(frames))
    return buf.getvalue()


class VoiceConversationService:
    def __init__(self, settings: Settings | None = None, store: SessionStore | None = None):
        self.settings = settings or get_settings()
        self.store = store or get_session_store()

    async def load_state(self, session_id: str) -> SessionState:
        state = await self.store.load(session_id)
        if state is not None:
            return state
        # Redis state expired or missing: rebuild a fresh context from the persistent session row.
        async with get_sessionmaker()() as db:
            row = await conversation_service.get_session(db, uuid.UUID(session_id))
            if row is None or row.status in (SessionStatus.ENDED, SessionStatus.EXPIRED):
                raise NotFoundError("session_not_found", "Conversation session not found or has ended.")
            state = SessionState(
                session_id=session_id, clinic_id=str(row.clinic_id), transcript_consent=row.transcript_consent,
                status="handover" if row.status == SessionStatus.HANDED_OVER else "active",
            )
        await self.store.save(state)
        return state

    async def greet(self, session_id: str, emit: Emit, *, turn_id: str | None = None, speak: bool = True) -> str | None:
        """Send the opening greeting once per session."""
        async with self.store.turn_lock(session_id):
            state = await self.load_state(session_id)
            if state.greeted:
                return None
            async with get_sessionmaker()() as db:
                clinic = await get_clinic_by_id(db, uuid.UUID(state.clinic_id))
                text = greeting(clinic.name)
                if state.transcript_consent:
                    await conversation_service.add_message(db, uuid.UUID(session_id), MessageRole.ASSISTANT, text)
            state.greeted = True
            state.history.append({"role": "assistant", "content": text})
            await self.store.save(state)
        turn_id = turn_id or uuid.uuid4().hex[:8]
        await emit({"type": "assistant_text", "turn_id": turn_id, "text": text, "final": True})
        if speak:
            await self.speak(text, turn_id, emit)
        return text

    async def transcribe(self, audio: bytes, filename: str, content_type: str) -> str:
        # Cap at the size of MAX_AUDIO_SECONDS of 16 kHz 16-bit PCM; compressed formats are far smaller.
        if len(audio) > self.settings.max_audio_seconds * 16000 * 2 + 4096:
            raise DomainError("audio_too_long", "Audio message is too long.")
        if len(audio) < 1000:
            return ""
        return await get_stt().transcribe(audio, filename, content_type)

    async def handle_text(self, session_id: str, text: str, emit: Emit, turn_id: str, *, speak_interim: bool = True) -> dict:
        """Run one agent turn. Returns the turn summary; speaking the final reply is left to the caller."""
        async with self.store.turn_lock(session_id):
            state = await self.load_state(session_id)
            if state.status == "ended":
                raise DomainError("session_ended", "This conversation has ended.")
            async with get_sessionmaker()() as db:
                clinic = await get_clinic_by_id(db, uuid.UUID(state.clinic_id))
                agent = ReceptionistAgent(get_llm(), self.settings)

                async def on_interim(spoken: str) -> None:
                    await emit({"type": "assistant_text", "turn_id": turn_id, "text": spoken, "final": False})
                    if speak_interim:
                        await self.speak(spoken, turn_id, emit, final=False)

                try:
                    result = await agent.run_turn(db, state, clinic, text, on_interim=on_interim)
                finally:
                    # Persist context even if something failed mid-turn (e.g. a booking already committed).
                    await self.store.save(state)
        await emit({"type": "assistant_text", "turn_id": turn_id, "text": result.reply, "final": True})
        if result.emergency:
            await emit({"type": "emergency", "turn_id": turn_id})
        if result.handover:
            await emit({"type": "handover", "turn_id": turn_id})
        await emit({"type": "context", "context": public_context(state)})
        return {"reply": result.reply, "interim": result.interim, "handover": result.handover,
                "emergency": result.emergency, "tools": result.tool_calls}

    async def speak(self, text: str, turn_id: str, emit: Emit, *, final: bool = True) -> None:
        """Synthesize sentence groups concurrently, emitting audio strictly in order."""
        tts = get_tts()
        chunks = split_for_speech(text, self.settings.tts_chunk_chars)
        tasks = [asyncio.create_task(tts.synthesize(c)) for c in chunks]
        try:
            for seq, task in enumerate(tasks):
                try:
                    audio = await task
                except ProviderError as exc:
                    # Keep the conversation going: the client speaks the remaining text with its own voice.
                    log.error("TTS failed (%s); asking client to use local speech", exc.message)
                    await emit({"type": "tts_unavailable", "turn_id": turn_id, "text": " ".join(chunks[seq:]),
                                "final": final})
                    return
                await emit({
                    "type": "audio", "turn_id": turn_id, "seq": seq, "format": tts.audio_format,
                    "data": base64.b64encode(audio).decode(), "text": chunks[seq],
                })
            if final:
                await emit({"type": "audio_done", "turn_id": turn_id})
        finally:
            for t in tasks:
                t.cancel()

    async def end(self, session_id: str) -> None:
        async with get_sessionmaker()() as db:
            await conversation_service.end_session(db, uuid.UUID(session_id))
        await self.store.delete(session_id)


def public_context(state: SessionState) -> dict:
    """The subset of state shown in the UI (no history, no internal ids)."""
    return {
        "intent": state.intent, "specialty": state.specialty, "doctor": state.doctor_name,
        "preferred_date": state.preferred_date, "time_preference": state.time_preference,
        "patient_name": state.patient.full_name, "booking_status": state.booking_status,
        "appointment_code": state.last_appointment_code, "status": state.status,
    }
