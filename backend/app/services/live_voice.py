"""Real-time voice mode: bridges a browser WebSocket to a Gemini Live (speech-to-speech) session.

Compared with the cascaded STT -> LLM -> TTS pipeline this streams in both directions, so the patient sees
their words while speaking, hears the agent within about a second, and reply text arrives together with the
audio. All appointment operations still go through `ToolExecutor`, so every server-side safeguard
(confirmation in a later turn, identity verification, atomic booking, audit) applies unchanged.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import re
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from google import genai
from google.genai import types

from app.ai.prompts.receptionist import build_system_prompt, greeting
from app.ai.providers.gemini_provider import _client, _tools
from app.ai.safety import detect_emergency, extract_times, format_times, ungrounded_times
from app.ai.tools import TOOL_SPECS, ToolExecutor
from app.core.config import Settings
from app.core.errors import ProviderError
from app.core.timeutils import clinic_now
from app.db.session import get_sessionmaker
from app.models import MessageRole
from app.services import conversation_service
from app.services.clinic_service import get_clinic_by_id
from app.services.voice_service import public_context
from app.sessions.state import SessionState
from app.sessions.store import SessionStore

log = logging.getLogger(__name__)
Emit = Callable[[dict[str, Any]], Awaitable[None]]

_CLAIM_RE = re.compile(
    r"\b(successfully (booked|cancel+ed|rescheduled)|(is|has been|have been|i'?ve|i have) (now )?"
    r"(booked|cancel+ed|rescheduled|confirmed)|you'?re all set|you are all set|all booked|booking is confirmed)\b",
    re.IGNORECASE,
)
_WRITE_TOOLS = {"book_appointment", "reschedule_appointment", "cancel_appointment"}
_SUCCESS = {"booked", "rescheduled", "cancelled"}

LIVE_ADDENDUM = """
## Live call behaviour
- Never say any appointment time unless it appears in a check_availability (or appointment) result from this
  call. To offer times, call check_availability first — every time, even for a reschedule.
- To ask for confirmation you MUST first call the tool with confirm=false and read back its summary. Never ask
  "shall I book it?" without that call. After the patient says yes, call it with confirm=true and only announce
  success if the result status is "booked", "rescheduled" or "cancelled".
- This is a real-time phone-style call. Keep every reply short (one or two sentences) and natural.
- When you receive "[call connected]", greet the caller with exactly: "{greeting}"
- Before a tool call that may take a moment (availability, booking), say a brief phrase such as
  "Let me check that for you." then call the tool.
- Messages in square brackets are system notes, not the patient speaking.
"""


class LiveVoiceSession:
    def __init__(self, *, session_id: str, settings: Settings, store: SessionStore, emit: Emit):
        self.session_id = session_id
        self.settings = settings
        self.store = store
        self.emit = emit
        self.client: genai.Client = _client(settings)
        self.state: SessionState | None = None
        self._cm = None
        self.session = None
        self.receiver: asyncio.Task | None = None
        self.resume_handle: str | None = None
        self.closed = False

        self.user_turn_id: str | None = None
        self.user_text = ""
        self.user_audio_turn = False
        self.assistant_turn_id: str | None = None
        self.assistant_text = ""
        self.suppressed_turn: str | None = None
        # Write-tool outcomes since the patient last spoke, for the false-success guard.
        self.write_outcomes: list[str] = []
        self.claim_corrected = False
        # Times the agent may legitimately say: from tool results and the patient's own words.
        self.grounded_times: set[tuple[int, int, str]] = set()
        self.times_corrected_turn: str | None = None
        self.out_rate = 24000

    # ------------------------------------------------------------------ lifecycle
    async def _config(self) -> types.LiveConnectConfig:
        assert self.state is not None
        async with get_sessionmaker()() as db:
            clinic = await get_clinic_by_id(db, uuid.UUID(self.state.clinic_id))
        self.clinic_name, self.timezone = clinic.name, clinic.timezone
        prompt = build_system_prompt(
            clinic_name=clinic.name, clinic_phone=clinic.phone, clinic_address=clinic.address,
            timezone=clinic.timezone, emergency_number=clinic.emergency_number,
            now=clinic_now(clinic.timezone), context=self.state.context_summary(),
        ) + LIVE_ADDENDUM.format(greeting=greeting(clinic.name))
        return types.LiveConnectConfig(
            response_modalities=["AUDIO"],
            system_instruction=prompt,
            tools=_tools(TOOL_SPECS),
            input_audio_transcription=types.AudioTranscriptionConfig(),
            output_audio_transcription=types.AudioTranscriptionConfig(),
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=self.settings.tts_voice)
                )
            ),
            realtime_input_config=types.RealtimeInputConfig(
                automatic_activity_detection=types.AutomaticActivityDetection(
                    silence_duration_ms=self.settings.live_silence_ms,
                )
            ),
            context_window_compression=types.ContextWindowCompressionConfig(sliding_window=types.SlidingWindow()),
            session_resumption=types.SessionResumptionConfig(handle=self.resume_handle),
        )

    async def start(self, state: SessionState) -> None:
        self.state = state
        for m in state.history:  # times already grounded earlier in this conversation (reconnects)
            if m.get("role") in ("tool", "user"):
                self.grounded_times |= extract_times(str(m.get("content") or ""))
        await self._connect(replay=bool(state.history))
        if not state.greeted:
            state.greeted = True
            await self.store.save(state)
            await self.session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part(text="[call connected]")]), turn_complete=True
            )

    async def _connect(self, replay: bool) -> None:
        try:
            self._cm = self.client.aio.live.connect(model=self.settings.live_model, config=await self._config())
            self.session = await self._cm.__aenter__()
        except Exception as exc:
            raise ProviderError("live", f"Could not open live session: {exc}") from exc
        if replay and not self.resume_handle and self.state and self.state.history:
            # Restore context after a reconnect: replay the visible transcript (no tool internals).
            turns = [
                types.Content(role="user" if m["role"] == "user" else "model", parts=[types.Part(text=m["content"])])
                for m in self.state.history[-30:]
                if m.get("role") in ("user", "assistant") and m.get("content") and not m.get("tool_calls")
            ]
            if turns:
                await self.session.send_client_content(turns=turns, turn_complete=False)
        self.receiver = asyncio.create_task(self._receive_loop())

    async def close(self) -> None:
        self.closed = True
        if self.receiver:
            self.receiver.cancel()
            with contextlib.suppress(BaseException):
                await self.receiver
        if self._cm:
            with contextlib.suppress(Exception):
                await self._cm.__aexit__(None, None, None)
        if self.state:
            await self.store.save(self.state)

    async def _reconnect(self) -> None:
        log.info("Reconnecting live session (resumable=%s)", bool(self.resume_handle))
        if self._cm:
            with contextlib.suppress(Exception):
                await self._cm.__aexit__(None, None, None)
        await self._connect(replay=True)

    # ------------------------------------------------------------------ client -> model
    async def user_audio_start(self) -> None:
        """A new patient utterance began (client VAD). Counts as a new patient turn for confirmations."""
        if not self.user_audio_turn:
            self.user_audio_turn = True
            self._open_user_turn()
        # Barge-in: stop forwarding whatever the agent was saying.
        if self.assistant_turn_id:
            self.suppressed_turn = self.assistant_turn_id

    async def user_audio(self, pcm: bytes, rate: int) -> None:
        if self.session is None:
            return
        await self.session.send_realtime_input(audio=types.Blob(data=pcm, mime_type=f"audio/pcm;rate={rate}"))

    async def user_audio_end(self) -> None:
        self.user_audio_turn = False
        if self.session is not None:
            await self.session.send_realtime_input(audio_stream_end=True)

    async def user_text_message(self, text: str) -> None:
        self._open_user_turn()
        self.user_text = text
        self.grounded_times |= extract_times(text)
        await self.emit({"type": "transcript", "turn_id": self.user_turn_id, "text": text})
        await self._finalize_user_turn()
        await self.session.send_client_content(
            turns=types.Content(role="user", parts=[types.Part(text=text)]), turn_complete=True
        )

    async def interrupt(self) -> None:
        if self.assistant_turn_id:
            self.suppressed_turn = self.assistant_turn_id

    # ------------------------------------------------------------------ helpers
    def _open_user_turn(self) -> None:
        assert self.state is not None
        if self.user_turn_id is None:
            self.user_turn_id = uuid.uuid4().hex[:8]
            self.user_text = ""
            self.state.turn += 1
            self.write_outcomes = []
            self.claim_corrected = False

    async def _guard_ungrounded_times(self) -> None:
        """If the agent offers appointment times that no tool returned, stop it inventing availability."""
        if self.times_corrected_turn == self.assistant_turn_id:
            return
        invented = ungrounded_times(self.assistant_text, self.grounded_times)
        if not invented:
            return
        self.times_corrected_turn = self.assistant_turn_id
        log.error("Agent mentioned ungrounded times %s; correcting", format_times(invented))
        with contextlib.suppress(Exception):
            await self.session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part(text=(
                    f"[System note: You just mentioned {format_times(invented)}, which did not come from "
                    "check_availability — those times are NOT real. Tell the patient you need to double-check, call "
                    "check_availability now, and offer only the times it returns.]"))]),
                turn_complete=True,
            )

    async def _guard_false_claims(self) -> None:
        """If the agent announces a booking/cancellation that the backend did not perform, make it correct itself."""
        if self.claim_corrected or not _CLAIM_RE.search(self.assistant_text):
            return
        if any(o in _SUCCESS for o in self.write_outcomes):
            return
        self.claim_corrected = True
        log.error("Agent claimed success without a completed operation; correcting. text=%r", self.assistant_text[-200:])
        await self.emit({"type": "warning", "message": "Correction: that request has not been completed yet."})
        with contextlib.suppress(Exception):
            await self.session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part(text=(
                    "[System note: You just said the request was completed, but the system did NOT complete it — "
                    "nothing was booked, changed or cancelled. Immediately correct yourself to the patient, read the "
                    "pending summary, and ask them to confirm.]"))]),
                turn_complete=True,
            )

    async def _finalize_user_turn(self) -> None:
        assert self.state is not None
        if self.user_turn_id is None:
            return
        text, turn_id = self.user_text.strip(), self.user_turn_id
        self.user_turn_id, self.user_text = None, ""
        if not text:
            return
        await self.emit({"type": "transcript", "turn_id": turn_id, "text": text})
        self.state.history.append({"role": "user", "content": text})
        await self._persist(MessageRole.USER, text)

    async def _finalize_assistant_turn(self, interrupted: bool = False) -> None:
        assert self.state is not None
        if self.assistant_turn_id is None:
            return
        text, turn_id = self.assistant_text.strip(), self.assistant_turn_id
        self.assistant_turn_id, self.assistant_text = None, ""
        if text:
            await self.emit({"type": "assistant_text", "turn_id": turn_id, "text": text, "final": True,
                             "interrupted": interrupted})
            self.state.history.append({"role": "assistant", "content": text + (" …" if interrupted else "")})
            await self._persist(MessageRole.ASSISTANT, text)
        await self.emit({"type": "audio_interrupted" if interrupted else "audio_done", "turn_id": turn_id})
        await self.store.save(self.state)

    async def _persist(self, role: MessageRole, content: str | None, tool_name: str | None = None,
                       payload: dict | None = None) -> None:
        if not (self.state and self.state.transcript_consent):
            return
        try:
            async with get_sessionmaker()() as db:
                await conversation_service.add_message(db, uuid.UUID(self.session_id), role, content, tool_name, payload)
        except Exception:
            log.exception("Failed to persist message")

    def _assistant_turn(self) -> str:
        if self.assistant_turn_id is None:
            self.assistant_turn_id = uuid.uuid4().hex[:8]
            self.assistant_text = ""
        return self.assistant_turn_id

    async def _check_emergency(self) -> None:
        assert self.state is not None
        if self.state.emergency_flagged or not detect_emergency(self.user_text):
            return
        self.state.emergency_flagged = True
        await self.emit({"type": "emergency", "turn_id": self.user_turn_id})
        async with get_sessionmaker()() as db:
            await conversation_service.flag_emergency(db, uuid.UUID(self.session_id))
        log.warning("Emergency language detected (live)")
        with contextlib.suppress(Exception):
            await self.session.send_client_content(
                turns=types.Content(role="user", parts=[types.Part(text=(
                    "[System note: the caller may be describing a medical emergency. Before anything else, tell them "
                    "clearly to call the emergency number or go to the nearest emergency room now, and do not "
                    "attempt to diagnose.]"))]),
                turn_complete=False,
            )

    # ------------------------------------------------------------------ model -> client
    async def _receive_loop(self) -> None:
        try:
            while not self.closed:
                async for msg in self.session.receive():
                    await self._handle(msg)
                    if msg.go_away is not None:
                        await self._reconnect()
                        return
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if self.closed:
                return
            log.exception("Live session receive failed")
            await self.emit({"type": "error", "code": "live_unavailable", "recoverable": True,
                             "message": "The voice connection had a problem. Reconnecting…"})
            with contextlib.suppress(Exception):
                await asyncio.sleep(1)
                await self._reconnect()
                return
            await self.emit({"type": "error", "code": "live_unavailable", "recoverable": False,
                             "message": f"Voice service unavailable ({type(exc).__name__}). Please try again later."})

    async def _handle(self, msg: types.LiveServerMessage) -> None:
        if msg.session_resumption_update and msg.session_resumption_update.new_handle:
            self.resume_handle = msg.session_resumption_update.new_handle
        if msg.tool_call:
            await self._finalize_user_turn()
            await self._run_tools(msg.tool_call.function_calls or [])
        sc = msg.server_content
        if sc is None:
            return
        if sc.input_transcription and sc.input_transcription.text:
            self._open_user_turn()
            self.user_text += sc.input_transcription.text
            self.grounded_times |= extract_times(self.user_text)
            await self.emit({"type": "transcript_partial", "turn_id": self.user_turn_id, "text": self.user_text.strip()})
            await self._check_emergency()
        if sc.model_turn and sc.model_turn.parts:
            turn_id = self._assistant_turn()
            for part in sc.model_turn.parts:
                if part.inline_data and part.inline_data.data and turn_id != self.suppressed_turn:
                    mime = part.inline_data.mime_type or ""
                    rate = int(mime.split("rate=")[1].split(";")[0]) if "rate=" in mime else self.out_rate
                    await self.emit({"type": "audio", "turn_id": turn_id, "seq": 0, "format": "pcm16",
                                     "sample_rate": rate, "data": base64.b64encode(part.inline_data.data).decode()})
        if sc.output_transcription and sc.output_transcription.text:
            turn_id = self._assistant_turn()
            if self.user_turn_id and not self.user_audio_turn:
                await self._finalize_user_turn()
            self.assistant_text += sc.output_transcription.text
            await self._guard_false_claims()
            await self._guard_ungrounded_times()
            if turn_id != self.suppressed_turn:
                await self.emit({"type": "assistant_partial", "turn_id": turn_id, "text": self.assistant_text.strip()})
        if sc.interrupted:
            await self._finalize_assistant_turn(interrupted=True)
        if sc.turn_complete:
            if not self.user_audio_turn:
                await self._finalize_user_turn()
            await self._finalize_assistant_turn()

    async def _run_tools(self, calls: list[types.FunctionCall]) -> None:
        assert self.state is not None
        responses = []
        async with get_sessionmaker()() as db:
            async with get_sessionmaker()() as clinic_db:
                clinic = await get_clinic_by_id(clinic_db, uuid.UUID(self.state.clinic_id))
            executor = ToolExecutor(db, self.state, clinic, self.settings)
            for call in calls:
                args = json.dumps(call.args or {})
                outcome = await executor.execute(call.name, args)
                self.grounded_times |= extract_times(json.dumps(outcome, default=str))
                if call.name in _WRITE_TOOLS:
                    self.write_outcomes.append(str(outcome.get("status") or outcome.get("error")))
                log.info("live tool=%s ok=%s status=%s", call.name, outcome.get("ok"),
                         outcome.get("status") or outcome.get("error"))
                await self._persist(MessageRole.TOOL, None, call.name, {"arguments": call.args, "result": outcome})
                responses.append(types.FunctionResponse(id=call.id, name=call.name, response=json.loads(json.dumps(outcome, default=str))))
        await self.store.save(self.state)
        await self.session.send_tool_response(function_responses=responses)
        await self.emit({"type": "context", "context": public_context(self.state)})
        if executor.handover_requested:
            await self.emit({"type": "handover", "turn_id": self.assistant_turn_id})
