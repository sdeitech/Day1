"""Identity verification, emergency handling and handover."""
from __future__ import annotations

import random

from app.ai.providers import factory
from app.ai.providers.base import LLMResponse
from app.ai.safety import detect_emergency
from app.services.voice_service import VoiceConversationService
from tests.fakes import FailingLLM, FakeTTS, ScriptedLLM, call, last_tool_result
from tests.test_booking_conversation import _new_session


async def _noop(_):
    pass


async def test_emergency_bypasses_llm_and_flags_session():
    factory.override("llm", FailingLLM())
    sid = await _new_session()
    result = await VoiceConversationService().handle_text(sid, "My father has severe chest pain and can't breathe", _noop, "t")
    assert result["emergency"] is True
    assert "112" in result["reply"]


def test_emergency_detector_is_not_triggered_by_routine_requests():
    assert not detect_emergency("I need an appointment with a cardiologist tomorrow")
    assert detect_emergency("I think I'm having a stroke")


async def test_cannot_cancel_without_verification_or_someone_elses_appointment():
    seen: list[dict] = []

    def policy(messages):
        result = last_tool_result(messages)
        if result is None:
            return LLMResponse(None, [call("cancel_appointment", appointment_id="APT-10001", confirm=False)])
        seen.append(result)
        if len(seen) == 1:
            return LLMResponse(None, [call("get_patient_details", full_name="Nobody", phone="9000000001")])
        return LLMResponse("I couldn't verify you.")

    factory.override("llm", ScriptedLLM(policy))
    factory.override("tts", FakeTTS())
    sid = await _new_session()
    await VoiceConversationService().handle_text(sid, "Cancel my appointment APT-10001", _noop, "t")
    assert seen[0]["error"] == "patient_not_identified"
    assert seen[1]["found"] is False


async def test_handover_marks_session():
    def policy(messages):
        if last_tool_result(messages) is None:
            return LLMResponse(None, [call("transfer_to_human", reason="billing question")])
        return LLMResponse("I'm connecting you to a receptionist now.")

    factory.override("llm", ScriptedLLM(policy))
    factory.override("tts", FakeTTS())
    events = []

    async def emit(e):
        events.append(e)

    sid = await _new_session()
    result = await VoiceConversationService().handle_text(sid, "I have a question about my bill " + str(random.random()), emit, "t")
    assert result["handover"] is True
    assert any(e["type"] == "handover" for e in events)


def test_time_grounding_helpers():
    from app.ai.safety import extract_times, ungrounded_times
    grounded = extract_times('{"slots": [{"time": "9:00 AM"}, {"time": "10:30 AM"}]}')
    assert ungrounded_times("I have 9 AM or 10:30 a.m. tomorrow", grounded) == set()
    assert ungrounded_times("How about 8:30 AM?", grounded) == {(8, 30, "a")}


async def test_cascade_agent_is_forced_to_check_real_times():
    calls = []

    def policy(messages):
        calls.append(messages[-1])
        if len(calls) == 1:
            return LLMResponse("I have 8:30 AM or 9:15 AM on Monday.")  # invented
        return LLMResponse("Let me check availability properly.")

    factory.override("llm", ScriptedLLM(policy))
    factory.override("tts", FakeTTS())
    sid = await _new_session()
    result = await VoiceConversationService().handle_text(sid, "Any slots Monday morning?", _noop, "t")
    assert "System note" in calls[1]["content"] and "8:30 AM" in calls[1]["content"]
    assert result["reply"] == "Let me check availability properly."
