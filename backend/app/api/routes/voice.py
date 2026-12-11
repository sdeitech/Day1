"""Voice endpoints: session creation, one-shot messages (REST) and real-time streaming (WebSocket).

WebSocket protocol (/api/voice/stream)
  client -> server (JSON text frames unless noted)
    {"type": "auth", "token": "..."}        must be the first message
    {"type": "audio_start", "sample_rate": 16000}
    <binary frames>                          16-bit little-endian mono PCM while speaking
    {"type": "audio_end"}                    utterance finished -> transcribe + respond
    {"type": "text", "text": "..."}          typed input instead of speech
    {"type": "interrupt"}                    patient barged in: stop speaking now
    {"type": "end_session"} | {"type": "ping"}
  server -> client
    ready, state(listening|processing|speaking), transcript, assistant_text, audio(base64 mp3 chunk),
    audio_done, context, handover, emergency, error, session_ended, pong
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request, WebSocket, WebSocketDisconnect, status
from starlette.datastructures import UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import check_rate_limit, client_ip, current_clinic, rate_limited
from app.core.config import Settings, get_settings
from app.core.errors import DomainError, ProviderError
from app.core.logging import session_id_var
from app.core.security import create_session_token, require_session, require_staff, verify_session_token
from app.db.session import get_db
from app.models import Clinic, ConversationMessage, ConversationSession, SessionStatus
from app.schemas.api import SessionCreate, SessionOut, TextMessageIn, VoiceMessageOut
from app.services import conversation_service
from app.services.live_voice import LiveVoiceSession
from app.services.voice_service import VoiceConversationService, join_audio, pcm16_to_wav, public_context
from app.sessions.state import SessionState
from app.sessions.store import get_session_store

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/voice", tags=["voice"])

ALLOWED_AUDIO = {"audio/webm", "audio/wav", "audio/x-wav", "audio/wave", "audio/mpeg", "audio/mp4", "audio/ogg", "audio/m4a"}


@router.post("/session", response_model=SessionOut, dependencies=[Depends(rate_limited)])
async def create_session(
    body: SessionCreate, request: Request, db: AsyncSession = Depends(get_db),
    clinic: Clinic = Depends(current_clinic), settings: Settings = Depends(get_settings),
):
    if not body.recording_consent:
        raise DomainError("consent_required", "Consent to process your voice is required to use the voice assistant.")
    row = await conversation_service.create_session(
        db, clinic_id=clinic.id, recording_consent=True, transcript_consent=body.transcript_consent,
        user_agent=request.headers.get("user-agent"),
    )
    state = SessionState(session_id=str(row.id), clinic_id=str(clinic.id), transcript_consent=body.transcript_consent)
    await get_session_store().save(state)
    return SessionOut(
        session_id=str(row.id), token=create_session_token(str(row.id), settings),
        expires_in=settings.session_token_ttl_seconds,
        clinic={"name": clinic.name, "phone": clinic.phone, "emergency_number": clinic.emergency_number},
        transcript_retention_days=settings.transcript_retention_days,
    )


@router.post("/message", response_model=VoiceMessageOut, dependencies=[Depends(rate_limited)])
async def voice_message(request: Request, session_id: str = Depends(require_session)):
    """One request/response turn. Send multipart `audio` (webm/wav/mp3...) or JSON {"text": "..."}."""
    session_id_var.set(session_id)
    service = VoiceConversationService()
    content_type = request.headers.get("content-type", "")
    speak = True
    if content_type.startswith("multipart/form-data"):
        form = await request.form()
        upload = form.get("audio")
        if not isinstance(upload, UploadFile):
            raise DomainError("audio_required", "Multipart requests must include an 'audio' file.")
        mime = (upload.content_type or "").split(";")[0]
        if mime not in ALLOWED_AUDIO:
            raise DomainError("unsupported_audio", f"Unsupported audio type '{mime}'.", status_code=415)
        audio = await upload.read()
        transcript = await service.transcribe(audio, upload.filename or "audio.webm", mime)
    else:
        body = TextMessageIn.model_validate(await request.json())
        transcript, speak = body.text.strip(), body.speak

    turn_id = uuid.uuid4().hex[:8]
    if not transcript:
        raise DomainError("empty_transcript", "Sorry, I couldn't hear anything. Please try again.")

    audio_chunks: list[bytes] = []
    audio_format: str | None = None
    context: dict[str, Any] = {}

    async def collect(event: dict) -> None:
        nonlocal audio_format, context
        if event["type"] == "audio":
            audio_chunks.append(base64.b64decode(event["data"]))
            audio_format = event["format"]
        elif event["type"] == "context":
            context = event["context"]

    result = await service.handle_text(session_id, transcript, collect, turn_id, speak_interim=speak)
    if speak:
        await service.speak(result["reply"], turn_id, collect)
    return VoiceMessageOut(
        turn_id=turn_id, transcript=transcript, reply=result["reply"], interim=result["interim"],
        audio_base64=base64.b64encode(join_audio(audio_chunks, audio_format)).decode() if audio_chunks else None,
        audio_format=audio_format, handover=result["handover"], emergency=result["emergency"], context=context,
    )


@router.post("/session/end", status_code=status.HTTP_204_NO_CONTENT)
async def end_session(session_id: str = Depends(require_session)):
    await VoiceConversationService().end(session_id)


@router.get("/handovers", dependencies=[Depends(require_staff)], tags=["staff"])
async def pending_handovers(db: AsyncSession = Depends(get_db)) -> list[dict]:
    """Queue for human receptionists: conversations the agent handed over, with their transcript."""
    rows = (await db.execute(
        select(ConversationSession).where(ConversationSession.status == SessionStatus.HANDED_OVER)
        .order_by(ConversationSession.handover_requested_at.desc()).limit(50)
    )).scalars().all()
    out = []
    for r in rows:
        msgs = (await db.execute(
            select(ConversationMessage).where(ConversationMessage.session_id == r.id, ConversationMessage.content.isnot(None))
            .order_by(ConversationMessage.created_at)
        )).scalars().all()
        out.append({
            "session_id": str(r.id), "reason": r.handover_reason, "requested_at": r.handover_requested_at,
            "emergency_flagged": r.emergency_flagged, "patient_id": str(r.patient_id) if r.patient_id else None,
            "transcript": [{"role": m.role.value, "text": m.content, "at": m.created_at} for m in msgs],
        })
    return out


# ------------------------------------------------------------------ WebSocket


class _StreamConnection:
    def __init__(self, ws: WebSocket, session_id: str, settings: Settings):
        self.ws = ws
        self.session_id = session_id
        self.settings = settings
        self.service = VoiceConversationService(settings)
        self.send_lock = asyncio.Lock()
        self.queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue()
        self.speak_task: asyncio.Task | None = None
        self.buffer = bytearray()
        self.capturing = False
        self.sample_rate = 16000
        self.closed = False

    async def send(self, event: dict) -> None:
        if self.closed:
            return
        async with self.send_lock:
            with contextlib.suppress(Exception):
                await self.ws.send_text(json.dumps(event, default=str))

    async def state(self, value: str) -> None:
        await self.send({"type": "state", "state": value})

    async def error(self, code: str, message: str, *, recoverable: bool = True) -> None:
        await self.send({"type": "error", "code": code, "message": message, "recoverable": recoverable})

    def interrupt(self) -> None:
        if self.speak_task and not self.speak_task.done():
            self.speak_task.cancel()

    async def _speak(self, text: str, turn_id: str) -> None:
        self.speak_task = asyncio.create_task(self.service.speak(text, turn_id, self.send))
        await asyncio.wait({self.speak_task})  # does not raise if cancelled by an interrupt
        if self.speak_task.cancelled():
            await self.send({"type": "audio_interrupted", "turn_id": turn_id})
        elif (exc := self.speak_task.exception()) is not None:
            raise exc

    async def worker(self) -> None:
        """Processes utterances strictly in order. Interrupts only stop speech, never a half-done booking."""
        while True:
            kind, payload = await self.queue.get()
            turn_id = uuid.uuid4().hex[:8]
            try:
                await self.state("processing")
                if kind == "greet":
                    text = await self.service.greet(self.session_id, self.send, turn_id=turn_id, speak=False)
                    if text and payload:
                        await self.state("speaking")
                        await self._speak(text, turn_id)
                    continue
                if kind == "audio":
                    wav = pcm16_to_wav(payload, self.sample_rate)
                    text = await self.service.transcribe(wav, "speech.wav", "audio/wav")
                    if not text:
                        await self.send({"type": "transcript", "turn_id": turn_id, "text": "", "empty": True})
                        continue
                else:
                    text = payload
                await self.send({"type": "transcript", "turn_id": turn_id, "text": text})

                async def emit(event: dict) -> None:
                    if event["type"] == "audio":
                        await self.state("speaking")
                    await self.send(event)

                result = await self.service.handle_text(self.session_id, text, emit, turn_id)
                await self.state("speaking")
                await self._speak(result["reply"], turn_id)
            except DomainError as exc:
                await self.error(exc.code, exc.message, recoverable=exc.code != "session_ended")
            except ProviderError as exc:
                log.error("Provider failure stage=%s: %s", exc.stage, exc.message)
                await self.error(f"{exc.stage}_unavailable",
                                 "Sorry, I'm having a technical problem. Please try again, or call the clinic directly.")
            except Exception:
                log.exception("Turn failed")
                await self.error("internal_error", "Something went wrong processing that. Please try again.")
            finally:
                self.queue.task_done()
                await self.state("listening")

    async def handle_control(self, msg: dict) -> bool:
        """Returns False when the connection should close."""
        kind = msg.get("type")
        if kind == "audio_start":
            self.interrupt()
            self.buffer.clear()
            self.capturing = True
            self.sample_rate = int(msg.get("sample_rate") or 16000)
            if not 8000 <= self.sample_rate <= 48000:
                self.sample_rate = 16000
        elif kind == "audio_end":
            self.capturing = False
            min_bytes = int(self.sample_rate * 2 * 0.3)  # ignore blips shorter than 300 ms
            if len(self.buffer) >= min_bytes:
                await self.queue.put(("audio", bytes(self.buffer)))
            self.buffer.clear()
        elif kind == "text":
            text = str(msg.get("text") or "").strip()[:2000]
            if text:
                self.interrupt()
                await self.queue.put(("text", text))
        elif kind == "interrupt":
            self.interrupt()
            await self.state("listening")
        elif kind == "ping":
            await self.send({"type": "pong"})
        elif kind == "end_session":
            self.interrupt()
            await self.service.end(self.session_id)
            await self.send({"type": "session_ended"})
            return False
        return True

    def add_audio(self, data: bytes) -> None:
        if not self.capturing:
            return
        max_bytes = self.settings.max_audio_seconds * self.sample_rate * 2
        if len(self.buffer) + len(data) <= max_bytes:
            self.buffer.extend(data)


@router.websocket("/stream")
async def voice_stream(ws: WebSocket, settings: Settings = Depends(get_settings)):
    origin = ws.headers.get("origin")
    if origin and origin not in settings.cors_origin_list:
        await ws.close(code=4403, reason="Origin not allowed")
        return
    await ws.accept()
    try:
        first = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
    except Exception:
        await ws.close(code=4401, reason="Authentication required")
        return
    session_id = verify_session_token(first.get("token")) if first.get("type") == "auth" else None
    if not session_id or not await check_rate_limit(f"ws:{client_ip(ws)}", settings.rate_limit_per_minute):  # type: ignore[arg-type]
        await ws.close(code=4401, reason="Invalid session token")
        return
    session_id_var.set(session_id)

    if settings.voice_mode == "live":
        await _live_stream(ws, session_id, settings)
        return

    conn = _StreamConnection(ws, session_id, settings)
    try:
        state = await conn.service.load_state(session_id)
    except DomainError as exc:
        await conn.error(exc.code, exc.message, recoverable=False)
        await ws.close(code=4404)
        return

    worker = asyncio.create_task(conn.worker())
    await conn.send({"type": "ready", "session_id": session_id, "context": public_context(state),
                     "resumed": state.greeted, "history": _visible_history(state)})
    if not state.greeted:
        await conn.queue.put(("greet", bool(first.get("speak", True))))
    else:
        await conn.state("listening")
    try:
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                break
            if message.get("bytes") is not None:
                conn.add_audio(message["bytes"])
            elif message.get("text") is not None:
                try:
                    msg = json.loads(message["text"])
                except json.JSONDecodeError:
                    await conn.error("bad_message", "Malformed message")
                    continue
                if not await conn.handle_control(msg):
                    break
    except WebSocketDisconnect:
        pass
    finally:
        conn.closed = True
        conn.interrupt()
        worker.cancel()
        with contextlib.suppress(Exception):
            await ws.close()
        log.info("Voice stream closed")


async def _live_stream(ws: WebSocket, session_id: str, settings: Settings) -> None:
    """Real-time mode: same client protocol, bridged to a Gemini Live session."""
    send_lock = asyncio.Lock()
    closed = False

    async def send(event: dict) -> None:
        if closed:
            return
        async with send_lock:
            with contextlib.suppress(Exception):
                await ws.send_text(json.dumps(event, default=str))

    service = VoiceConversationService(settings)
    try:
        state = await service.load_state(session_id)
    except DomainError as exc:
        await send({"type": "error", "code": exc.code, "message": exc.message, "recoverable": False})
        await ws.close(code=4404)
        return
    if state.status == "ended":
        await send({"type": "error", "code": "session_ended", "message": "This conversation has ended.", "recoverable": False})
        await ws.close(code=4404)
        return

    live = LiveVoiceSession(session_id=session_id, settings=settings, store=service.store, emit=send)
    await send({"type": "ready", "session_id": session_id, "context": public_context(state), "mode": "live",
                "resumed": state.greeted, "history": _visible_history(state)})
    try:
        await live.start(state)
    except ProviderError as exc:
        log.error("Live session failed to start: %s", exc.message)
        await send({"type": "error", "code": "live_unavailable", "recoverable": False,
                    "message": "The voice service is unavailable right now. Please try again shortly."})
        await ws.close(code=1011)
        return

    sample_rate = 16000
    try:
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                break
            if message.get("bytes") is not None:
                await live.user_audio(message["bytes"], sample_rate)
                continue
            if message.get("text") is None:
                continue
            try:
                msg = json.loads(message["text"])
            except json.JSONDecodeError:
                continue
            kind = msg.get("type")
            if kind == "audio_start":
                sample_rate = int(msg.get("sample_rate") or 16000)
                await live.user_audio_start()
            elif kind == "audio_end":
                await live.user_audio_end()
            elif kind == "text":
                text = str(msg.get("text") or "").strip()[:2000]
                if text:
                    await live.user_text_message(text)
            elif kind == "interrupt":
                await live.interrupt()
            elif kind == "ping":
                await send({"type": "pong"})
            elif kind == "end_session":
                await live.close()
                await service.end(session_id)
                await send({"type": "session_ended"})
                break
    except WebSocketDisconnect:
        pass
    finally:
        closed = True
        await live.close()
        with contextlib.suppress(Exception):
            await ws.close()
        log.info("Live voice stream closed")


def _visible_history(state: SessionState) -> list[dict]:
    """Transcript to restore the UI after a reconnect."""
    return [
        {"role": m["role"], "text": m["content"]}
        for m in state.history
        if m.get("role") in ("user", "assistant") and m.get("content") and not m.get("tool_calls")
    ]

