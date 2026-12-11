"""The exact receptionist workflow from the spec, driven through the real agent, tools, DB and Redis."""
from __future__ import annotations

import random
import uuid

from sqlalchemy import select

from app.ai.providers import factory
from app.ai.providers.base import LLMResponse
from app.models import Appointment, AppointmentAuditHistory, AppointmentSlot, AppointmentStatus, SlotStatus
from app.services.voice_service import VoiceConversationService
from tests.fakes import FakeTTS, ScriptedLLM, call, last_tool_result, last_user


def booking_policy(phone: str):
    """Plays the LLM: follows the scripted conversation, choosing tool calls from what the patient said."""

    def policy(messages):
        user = last_user(messages).lower()
        result = last_tool_result(messages)
        if "book an appointment" in user:
            if result is None:
                return LLMResponse(None, [call("update_intent", intent="book_appointment")])
            return LLMResponse("Sure! Which specialist would you like to consult?")
        if user.startswith("cardiologist"):
            return LLMResponse("Which date would you prefer?")
        if user.startswith("tomorrow"):
            if result is None:
                system = messages[0]["content"]
                tomorrow = next(line.split()[1] for line in system.splitlines() if "(tomorrow)" in line)
                return LLMResponse(None, [call("check_availability", date=tomorrow, specialty="cardiologist")])
            if not result["slots"]:
                # No availability tomorrow (e.g. Sunday): look at the next available date like a real agent would.
                return LLMResponse(None, [call("check_availability", date=result["next_available_dates"][0]["date"],
                                               specialty="cardiologist")])
            a, b = result["slots"][0], result["slots"][1]
            return LLMResponse(f"{a['doctor']} is available at {a['time']} and {b['time']}. Which time would you prefer?")
        if "first" in user:
            return LLMResponse("May I have your name and phone number?")
        if user.startswith("john"):
            if result is None:
                return LLMResponse(None, [call("get_patient_details", full_name="John", phone=phone)])
            if result.get("found") is False:
                return LLMResponse(None, [call("register_patient", full_name="John", phone=phone)])
            if "registered" in result:
                offered = messages[0]["content"].split("1) slot_id=")[1].split()[0]
                return LLMResponse(None, [call("book_appointment", slot_id=int(offered), confirm=False)])
            assert result["status"] == "confirmation_required"
            return LLMResponse(f"Just to confirm: {result['summary']}. Shall I book it?")
        if user == "yes.":
            if result is None:
                pending = messages[0]["content"].split("slot_id=")
                slot_id = int(messages[0]["content"].split("AWAITING")[0].split("1) slot_id=")[1].split()[0]) if len(pending) > 1 else None
                return LLMResponse(None, [call("book_appointment", slot_id=slot_id, confirm=True)])
            if result.get("status") == "booked":
                code = result["appointment"]["appointment_id"]
                return LLMResponse(f"Your appointment has been successfully booked. Your appointment ID is {code}.")
            return LLMResponse("Sorry, I could not book that.")
        return LLMResponse("Could you repeat that?")

    return policy


async def _new_session():
    from app.services import conversation_service
    from app.services.clinic_service import get_clinic
    from app.db.session import get_sessionmaker
    from app.sessions.state import SessionState
    from app.sessions.store import get_session_store

    async with get_sessionmaker()() as db:
        clinic = await get_clinic(db, "main")
        row = await conversation_service.create_session(
            db, clinic_id=clinic.id, recording_consent=True, transcript_consent=True, user_agent="pytest")
    await get_session_store().save(SessionState(session_id=str(row.id), clinic_id=str(clinic.id)))
    return str(row.id)


async def test_full_booking_flow(db):
    phone = "98" + "".join(random.choices("0123456789", k=8))
    llm = ScriptedLLM(booking_policy(phone))
    factory.override("llm", llm)
    factory.override("tts", FakeTTS())
    service = VoiceConversationService()
    session_id = await _new_session()
    events: list[dict] = []

    async def emit(e):
        events.append(e)

    replies = []
    for utterance in ["Hi, I want to book an appointment.", "Cardiologist.", "Tomorrow.", "The first option please.",
                      "John, " + phone, "Yes."]:
        result = await service.handle_text(session_id, utterance, emit, uuid.uuid4().hex[:8])
        replies.append(result["reply"])

    assert replies[0] == "Sure! Which specialist would you like to consult?"
    assert "available at" in replies[2]
    assert "Shall I book it?" in replies[4]
    assert "successfully booked" in replies[5]
    code = replies[5].rsplit(" ", 1)[1].rstrip(".")
    assert code.startswith("APT-")

    # "Let me check the available appointments." was spoken while availability was fetched.
    assert any(e["type"] == "assistant_text" and e["text"].startswith("Let me check") for e in events)
    assert any(e["type"] == "audio" for e in events)

    appt = (await db.execute(select(Appointment).where(Appointment.appointment_code == code))).scalar_one()
    assert appt.status == AppointmentStatus.BOOKED
    slot = await db.get(AppointmentSlot, appt.slot_id)
    assert slot.status == SlotStatus.BOOKED
    audit = (await db.execute(select(AppointmentAuditHistory).where(AppointmentAuditHistory.appointment_id == appt.id))).scalars().all()
    assert [a.action.value for a in audit] == ["CREATED"]

    state = await service.load_state(session_id)
    assert state.booking_status == "booked" and state.last_appointment_code == code
    assert state.patient.full_name == "John"


async def test_booking_requires_confirmation_in_a_later_turn(db):
    """Even if the model tries to book with confirm=true straight away, the backend refuses to commit."""
    phone = "97" + "".join(random.choices("0123456789", k=8))
    session_id = await _new_session()
    service = VoiceConversationService()
    holder: dict = {}

    def policy(messages):
        result = last_tool_result(messages)
        if result is None:
            return LLMResponse(None, [call("register_patient", full_name="Asha Rao", phone=phone)])
        if "registered" in result:
            system = messages[0]["content"]
            return LLMResponse(None, [call("check_availability", date=[l for l in system.splitlines() if "(tomorrow)" in l][0].split()[1], specialty="general medicine")])
        if "slots" in result:
            slot = result["slots"][0]["slot_id"] if result["slots"] else None
            assert slot, "seed data should give general medicine availability"
            return LLMResponse(None, [call("book_appointment", slot_id=slot, confirm=True)])
        holder["result"] = result
        return LLMResponse("ok")

    factory.override("llm", ScriptedLLM(policy))
    factory.override("tts", FakeTTS())

    async def emit(_):
        pass

    await service.handle_text(session_id, "Book me with a GP tomorrow, Asha Rao " + phone + ", just do it", emit, "t1")
    assert holder["result"]["status"] == "confirmation_required"
    count = (await db.execute(select(Appointment).join(Appointment.patient).where(Appointment.patient.has(phone=phone)))).scalars().all()
    assert count == []
