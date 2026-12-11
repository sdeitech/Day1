"""Layer 2 - INTELLIGENCE: the model deciding what to do, and what happens when it fails.

Covers model/API failures (rate limits, outages, bad keys, refusals, runaway loops,
hallucinated tools) and the offline mock that stands in for the model, including
how it handles patient mistakes.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import anthropic
import pytest

from clinic_agent.agent import AgentConfigError, ClinicAgent
from clinic_agent.config import Settings
from clinic_agent.mock_client import (
    MockClaudeClient,
    _extract_dates,
    _extract_name,
    _find_phone,
    _search_range,
    _specialty,
)
from helpers import FakeClient, api_error, connection_error, text, tool

MONDAY = date(2027, 1, 4)


def _agent(service, client, approve=True, settings=None, events=None):
    return ClinicAgent(service, lambda t, d: approve, client=client, settings=settings or Settings(),
                       on_event=events.append if events is not None else None)


# ---------------------------------------------------------------- model / API failures

@pytest.mark.parametrize("error,expected", [
    (api_error(anthropic.RateLimitError, 429), "high demand"),
    (api_error(anthropic.InternalServerError, 500), "temporarily unavailable"),
    (api_error(anthropic.BadRequestError, 400), "something went wrong"),
    (connection_error(), "can't reach"),
])
def test_recoverable_api_errors_give_friendly_reply_and_roll_back(service, error, expected):
    agent = _agent(service, FakeClient([error]))
    assert expected in agent.respond("Hi").lower()
    assert agent.messages == []          # the failed turn left no half-finished history


@pytest.mark.parametrize("error", [
    api_error(anthropic.AuthenticationError, 401),
    api_error(anthropic.PermissionDeniedError, 403),
    api_error(anthropic.NotFoundError, 404),
])
def test_configuration_errors_are_raised_not_hidden(service, error):
    agent = _agent(service, FakeClient([error]))
    with pytest.raises(AgentConfigError):
        agent.respond("Hi")
    assert agent.messages == []


def test_conversation_continues_after_a_failed_turn(service):
    agent = _agent(service, FakeClient([api_error(anthropic.RateLimitError, 429), text("Hello again!")]))
    agent.respond("Hi")
    assert agent.respond("Hi") == "Hello again!"
    assert [m["role"] for m in agent.messages] == ["user", "assistant"]


def test_refusal(service):
    agent = _agent(service, FakeClient([text("", stop="refusal")]))
    assert "can't help with that" in agent.respond("weird request")


def test_max_tokens_with_no_text(service):
    agent = _agent(service, FakeClient([text("", stop="max_tokens")]))
    assert "rephrase" in agent.respond("Hi")
    assert agent.messages == []


def test_runaway_tool_loop_hits_step_limit(service):
    settings = replace(Settings(), max_agent_steps=3)
    agent = _agent(service, FakeClient([tool("get_clinic_info", {}, f"t{i}") for i in range(3)]), settings=settings)
    assert "couldn't complete" in agent.respond("loop forever")
    assert agent.messages == []


def test_pause_turn_is_resumed(service):
    agent = _agent(service, FakeClient([text("", stop="pause_turn"), text("Done.")]))
    assert agent.respond("Hi") == "Done."


def test_hallucinated_tool_is_returned_as_error_and_model_recovers(service):
    client = FakeClient([tool("delete_all_patients", {}), text("Sorry, I can't do that.")])
    agent = _agent(service, client)
    assert agent.respond("Hi") == "Sorry, I can't do that."
    result = client.requests[1]["messages"][-1]["content"][0]
    assert result["is_error"] and "Unknown tool" in result["content"]


def test_bad_tool_arguments_are_returned_as_error(service):
    client = FakeClient([tool("book_appointment", {"when": "tomorrow"}), text("Let me ask again.")])
    agent = _agent(service, client)
    agent.session.patient_id = 1
    agent.respond("book")
    result = client.requests[1]["messages"][-1]["content"][0]
    assert result["is_error"] and "Invalid or missing arguments" in result["content"]


def test_saved_change_is_reported_even_if_the_model_then_fails(service, patient_id):
    client = FakeClient([tool("book_appointment", {"doctor_id": 1, "start_time": "2027-01-04 10:00",
                                                    "reason": "Fever"}),
                         api_error(anthropic.RateLimitError, 429)])
    agent = _agent(service, client)
    agent.session.patient_id = patient_id
    reply = agent.respond("book it")
    assert "high demand" in reply and "Your change was saved" in reply
    assert len(service.list_appointments(patient_id)) == 1


def test_model_events_are_tagged_as_intelligence(service):
    events = []
    _agent(service, FakeClient([tool("get_clinic_info", {}), text("Here you go.")]), events=events).respond("info")
    layers = [(e["type"], e["layer"]) for e in events]
    assert ("model", "intelligence") in layers and ("tool_call", "execution") in layers


# ---------------------------------------------------------------- mock: language parsing

@pytest.mark.parametrize("raw,expected", [
    ("born 1990-05-17", date(1990, 5, 17)),
    ("dob 17/05/1990", date(1990, 5, 17)),
    ("17 May 1990", date(1990, 5, 17)),
    ("May 17th, 1990", date(1990, 5, 17)),
    ("on 2027-01-12 10:30", date(2027, 1, 12)),
])
def test_mock_date_formats(raw, expected):
    assert _extract_dates(raw)[0] == [expected]


def test_mock_ignores_impossible_dates():
    assert _extract_dates("2027-02-30")[0] == []


def test_mock_phone_is_not_confused_with_dates():
    dates, rest = _extract_dates("+91 98765 43210, 1990-05-17")
    assert _find_phone(rest) == "+91 98765 43210"
    assert _find_phone(_extract_dates("2027-01-12")[1]) is None


@pytest.mark.parametrize("raw,expected", [
    ("I'm new, Asha Kumar, +91 98765 43210", "Asha Kumar"),
    ("my name is ravi shah, 9800000001", "ravi shah"),
    ("Hi, I want to book", None),
])
def test_mock_name_extraction(raw, expected):
    assert _extract_name(raw) == expected


@pytest.mark.parametrize("raw,expected", [
    ("tomorrow", ("2027-01-05", "2027-01-05")),
    ("next week", ("2027-01-11", "2027-01-17")),
    ("friday", ("2027-01-08", "2027-01-08")),
    ("next monday", ("2027-01-11", "2027-01-11")),
    ("whenever", None),
])
def test_mock_relative_dates(raw, expected):
    got = _search_range(raw, [], MONDAY)
    assert (got and (got["date_from"], got["date_to"])) == (expected or {})


@pytest.mark.parametrize("raw,expected", [
    ("my son has a fever", "Pediatrics"), ("itchy skin", "Dermatology"), ("knee pain", "Orthopedics"),
    ("heart check", "Cardiology"), ("bad cough", "General Medicine"), ("a reason for my visit", None),
])
def test_mock_specialty_routing(raw, expected):
    assert _specialty(raw) == expected


# ---------------------------------------------------------------- mock: conversations end to end

def _mock_agent(service, approve=True):
    titles = []

    def confirm(title, details):
        titles.append(title)
        return approve
    return ClinicAgent(service, confirm, client=MockClaudeClient(), settings=Settings()), titles


def test_mock_new_patient_books_reschedules_and_cancels(service):
    agent, titles = _mock_agent(service)
    slots = agent.respond("I need a skin doctor tomorrow afternoon")
    assert "1. Tuesday, 5 January 2027 at 15:00" in slots and "Meera Iyer" in slots
    assert "verify" in agent.respond("2").lower() or "phone number" in agent.respond("2").lower()
    assert "reason" in agent.respond("I'm new, Asha Kumar, +91 98765 43210, born 17 May 1990")
    booked = agent.respond("Itchy rash on my arm")
    assert "You're booked! Appointment #1" in booked and "15:30" in booked
    assert "#1" in agent.respond("show my appointments")
    assert "Thursday, 7 January 2027 at 16:00" in agent.respond("reschedule 1 to 2027-01-07 16:00")
    assert "cancelled" in agent.respond("cancel 1")
    assert titles == ["Register new patient", "Book appointment", "Reschedule appointment", "Cancel appointment"]
    assert service.list_appointments(agent.session.patient_id) == []


def test_mock_returning_patient_action_waits_for_identity(service, patient_id):
    agent, _ = _mock_agent(service)
    assert "phone number" in agent.respond("do I have any appointments?")
    assert "no upcoming appointments" in agent.respond("+91 98765 43210 1990-05-17")


def test_mock_collects_identity_over_several_messages(service, patient_id):
    agent, _ = _mock_agent(service)
    assert "date of birth" in agent.respond("+91 98765 43210")
    assert "verified" in agent.respond("1990-05-17")


def test_mock_wrong_details_then_lockout(service, patient_id):
    agent, _ = _mock_agent(service)
    for _ in range(3):
        assert "could not verify" in agent.respond("+91 98765 43210 1999-01-01")
    locked = agent.respond("+91 98765 43210 1990-05-17")
    assert "too many verification attempts" in locked and "New here" not in locked
    assert agent.session.patient_id is None


def test_mock_declined_booking_saves_nothing(service, patient_id):
    agent, titles = _mock_agent(service, approve=False)
    agent.respond("+91 98765 43210 1990-05-17")
    agent.respond("General medicine 2027-01-05 morning")
    agent.respond("1")
    assert "not booked" in agent.respond("Fever")
    assert titles == ["Book appointment"] and service.list_appointments(patient_id) == []


def test_mock_invalid_option_number(service):
    agent, _ = _mock_agent(service)
    agent.respond("skin doctor tomorrow")
    assert "from 1 to" in agent.respond("42")


def test_mock_cancel_unknown_or_foreign_appointment(service, patient_id):
    agent, _ = _mock_agent(service)
    agent.respond("+91 98765 43210 1990-05-17")
    assert "No active appointment" in agent.respond("cancel 999")


def test_mock_unknown_doctor_and_empty_dates(service):
    agent, _ = _mock_agent(service)
    assert "Which doctor did you mean" in agent.respond("book with Dr. Strange tomorrow")
    assert "no openings" in agent.respond("Cardiology on 2027-01-05")   # cardiology: Mon/Wed/Fri only


def test_mock_short_reason_is_asked_again(service, patient_id):
    agent, _ = _mock_agent(service)
    agent.respond("+91 98765 43210 1990-05-17")
    agent.respond("skin doctor tomorrow")
    agent.respond("1")
    assert "reason" in agent.respond("ok").lower()   # too short -> rule rejects -> asked again
    assert "You're booked" in agent.respond("Rash on both hands")


def test_mock_emergency_and_gibberish(service):
    agent, _ = _mock_agent(service)
    assert agent.respond("my father has chest pain").startswith("IMPORTANT")
    assert "mock mode" in agent.respond("qwerty asdf")


def test_mock_callback_needs_a_phone_when_unidentified(service):
    agent, _ = _mock_agent(service)
    assert "phone number" in agent.respond("please ask staff to call me back")
    assert "request #1" in agent.respond("please call me back on +91 98000 00001 about billing")
