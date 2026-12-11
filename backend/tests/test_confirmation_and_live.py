"""Confirmation rules (staged or spoken) and the Gemini Live bridge (turns, tools, false-success guard)."""
from __future__ import annotations

import json
import random
import uuid

from google.genai import types
from sqlalchemy import select

from app.ai.providers import factory
from app.ai.providers.base import LLMResponse
from app.core.config import get_settings
from app.models import Appointment, AppointmentSlot, Patient, SlotStatus
from app.services.live_voice import LiveVoiceSession
from app.services.voice_service import VoiceConversationService
from app.sessions.store import get_session_store
from tests.fakes import FakeTTS, ScriptedLLM, call, last_tool_result
from tests.test_booking_conversation import _new_session


async def _noop(_):
    pass


async def _free_slot(db):
    from app.core.timeutils import utcnow
    from datetime import timedelta
    rows = (await db.execute(
        select(AppointmentSlot).where(AppointmentSlot.status == SlotStatus.AVAILABLE,
                                      AppointmentSlot.start_at > utcnow() + timedelta(days=2))
        .order_by(AppointmentSlot.start_at).offset(random.randint(0, 400)).limit(1)
    )).scalars().all()
    from app.services.slot_service import get_slot
    return await get_slot(db, rows[0].id)


def _phone():
    return "96" + "".join(random.choices("0123456789", k=8))


async def _prepare(db, phone):
    """Session whose patient is identified and who was just asked about a specific slot."""
    slot = await _free_slot(db)
    from app.core.timeutils import spoken_time, to_local
    t = spoken_time(to_local(slot.start_at, "Asia/Kolkata"))
    sid = await _new_session()
    service = VoiceConversationService()

    def register(messages):
        if last_tool_result(messages) is None:
            return LLMResponse(None, [call("register_patient", full_name="Meera Pillai", phone=phone)])
        return LLMResponse(f"Thanks. I can book {slot.doctor.display_name} at {t}. Shall I book it?")

    factory.override("llm", ScriptedLLM(register))
    factory.override("tts", FakeTTS())
    await service.handle_text(sid, f"Meera Pillai {phone}", _noop, "t1")
    return sid, slot, service


async def test_spoken_yes_to_a_specific_question_books(db):
    phone = _phone()
    sid, slot, service = await _prepare(db, phone)
    results = []

    def confirm(messages):
        r = last_tool_result(messages)
        if r is None:
            return LLMResponse(None, [call("book_appointment", slot_id=slot.id, confirm=True)])
        results.append(r)
        return LLMResponse("done")

    factory.override("llm", ScriptedLLM(confirm))
    await service.handle_text(sid, "Yes, please.", _noop, "t2")
    assert results[0]["status"] == "booked"


async def test_hesitant_reply_does_not_book(db):
    phone = _phone()
    sid, slot, service = await _prepare(db, phone)
    results = []

    def confirm(messages):
        r = last_tool_result(messages)
        if r is None:
            return LLMResponse(None, [call("book_appointment", slot_id=slot.id, confirm=True)])
        results.append(r)
        return LLMResponse("ok")

    factory.override("llm", ScriptedLLM(confirm))
    await service.handle_text(sid, "Yes but wait, can I change the time?", _noop, "t2")
    assert results[0]["status"] == "confirmation_required" and results[0]["completed"] is False
    patient = (await db.execute(select(Patient).where(Patient.phone == phone))).scalar_one()
    assert (await db.execute(select(Appointment).where(Appointment.patient_id == patient.id))).first() is None


# ---------------------------------------------------------------- Live bridge


class FakeLiveSession:
    def __init__(self):
        self.client_content: list = []
        self.tool_responses: list = []

    async def send_client_content(self, turns=None, turn_complete=False):
        self.client_content.append((turns, turn_complete))

    async def send_tool_response(self, function_responses=None):
        self.tool_responses.append(function_responses)

    async def send_realtime_input(self, **kw):
        pass


def _msg(**server_content) -> types.LiveServerMessage:
    return types.LiveServerMessage(server_content=types.LiveServerContent(**server_content))


async def _live(sid):
    events: list[dict] = []

    async def emit(e):
        events.append(e)

    live = LiveVoiceSession(session_id=sid, settings=get_settings(), store=get_session_store(), emit=emit)
    live.state = await VoiceConversationService().load_state(sid)
    live.session = FakeLiveSession()
    return live, events


async def test_live_turn_streams_one_bubble_and_runs_tools(db):
    sid = await _new_session()
    live, events = await _live(sid)
    await live.user_audio_start()
    await live._handle(_msg(input_transcription=types.Transcription(text="Which doctors ")))
    await live._handle(_msg(input_transcription=types.Transcription(text="do cardiology?")))
    await live.user_audio_end()
    await live._handle(types.LiveServerMessage(tool_call=types.LiveServerToolCall(function_calls=[
        types.FunctionCall(id="c1", name="get_doctors", args={"specialty": "cardiologist"})])))
    await live._handle(_msg(output_transcription=types.Transcription(text="We have Dr. Sharma and Dr. Iyer."),
                            model_turn=types.Content(role="model", parts=[types.Part(inline_data=types.Blob(data=b"\0\0" * 100, mime_type="audio/pcm;rate=24000"))])))
    await live._handle(_msg(turn_complete=True))

    partials = [e for e in events if e["type"] == "transcript_partial"]
    finals = [e for e in events if e["type"] == "transcript"]
    assert partials[-1]["text"] == "Which doctors do cardiology?"
    assert len(finals) == 1 and len({e["turn_id"] for e in partials + finals}) == 1  # one user bubble
    resp = live.session.tool_responses[0][0]
    assert resp.name == "get_doctors" and {d["name"] for d in resp.response["doctors"]} >= {"Dr. Sharma", "Dr. Iyer"}
    assert any(e["type"] == "audio" and e["format"] == "pcm16" for e in events)
    assert [e["type"] for e in events][-2:] == ["assistant_text", "audio_done"]


async def test_live_false_success_claim_is_corrected(db):
    sid = await _new_session()
    live, events = await _live(sid)
    await live.user_audio_start()
    await live._handle(_msg(input_transcription=types.Transcription(text="Yes go ahead")))
    # The model tries to book without having staged anything -> backend refuses...
    await live._handle(types.LiveServerMessage(tool_call=types.LiveServerToolCall(function_calls=[
        types.FunctionCall(id="c1", name="book_appointment", args={"slot_id": 1, "confirm": True})])))
    # ...but the model announces success anyway.
    await live._handle(_msg(output_transcription=types.Transcription(text="Great, you're all set! It's booked.")))
    assert any(e["type"] == "warning" for e in events)
    note = live.session.client_content[-1][0].parts[0].text
    assert "did NOT complete" in note


async def test_live_typed_text_counts_as_a_turn(db):
    sid = await _new_session()
    live, events = await _live(sid)
    before = live.state.turn
    await live.user_text_message("I need a dermatologist")
    assert live.state.turn == before + 1
    assert events[0] == {"type": "transcript", "turn_id": events[0]["turn_id"], "text": "I need a dermatologist"}
    turns, complete = live.session.client_content[-1]
    assert complete and turns.parts[0].text == "I need a dermatologist"


async def test_live_invented_times_are_corrected(db):
    sid = await _new_session()
    live, events = await _live(sid)
    await live.user_audio_start()
    await live._handle(_msg(input_transcription=types.Transcription(text="Anything Monday morning?")))
    await live._handle(_msg(output_transcription=types.Transcription(text="Sure, I have 8:30 AM or 9 AM.")))
    note = live.session.client_content[-1][0].parts[0].text
    assert "8:30 AM" in note and "check_availability" in note
