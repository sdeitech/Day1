"""Intent handling: field validation, planning order and routing decisions (no LLM calls)."""
from datetime import timedelta

import pytest

from app.agent.decision_engine import Decision, decide, decide_before_llm
from app.agent.intent_detector import ExtractedEntity
from app.agent.planner import Step, default_catalog, merge_entities, next_step
from app.memory.task_state import ExecutionStatus, TaskState
from app.validators.request_validator import FieldValidationError, today, validate_value

from .conftest import TZ, ir, tomorrow

CATALOG = default_catalog()


def _task(intent="restaurant_booking", **kw):
    return TaskState(conversation_id="c", user_id="u", intent=intent, **kw)


# ---------------- field validation

def test_validate_date_rejects_past():
    with pytest.raises(FieldValidationError):
        validate_value("date", (today(TZ) - timedelta(days=1)).isoformat(), TZ)
    assert validate_value("date", tomorrow(), TZ) == tomorrow()


@pytest.mark.parametrize("raw,ok", [("19:00", "19:00"), ("7:30", "07:30")])
def test_validate_time(raw, ok):
    assert validate_value("time", raw, TZ) == ok


@pytest.mark.parametrize("ftype,raw", [("time", "25:00"), ("party_size", "0"), ("party_size", "lots"), ("currency", "dollars")])
def test_validate_rejects(ftype, raw):
    with pytest.raises(FieldValidationError):
        validate_value(ftype, raw, TZ)


# ---------------- planner

def test_planner_asks_in_order_and_ignores_unknown_fields():
    t, tt = _task(), CATALOG.get("restaurant_booking")
    merge_entities(t, tt, [ExtractedEntity(name="city", value="Chandigarh"), ExtractedEntity(name="credit_card", value="4111")], TZ)
    assert t.collected == {"city": "Chandigarh"}
    step, field = next_step(t, tt)
    assert step == Step.ASK_FIELD and field.name == "date"


def test_invalid_entity_recorded_as_error_not_stored():
    t, tt = _task(), CATALOG.get("restaurant_booking")
    merge_entities(t, tt, [ExtractedEntity(name="party_size", value="0")], TZ)
    assert "party_size" not in t.collected and "party_size" in t.field_errors


def test_changing_search_detail_drops_old_options():
    t, tt = _task(collected={"city": "X", "date": tomorrow(), "time": "19:00", "party_size": 2},
                  options=[{"option_id": "r1"}]), CATALOG.get("restaurant_booking")
    merge_entities(t, tt, [ExtractedEntity(name="time", value="21:00")], TZ)
    assert t.options == [] and next_step(t, tt)[0] == Step.SEARCH_OPTIONS


# ---------------- decision engine

def test_plain_yes_only_counts_when_awaiting_confirmation():
    pending = _task(status=ExecutionStatus.CONFIRMATION_REQUIRED)
    assert decide_before_llm(pending, "yes") == Decision.EXECUTE
    assert decide_before_llm(pending, "Yes, go ahead!") == Decision.EXECUTE
    assert decide_before_llm(pending, "no thanks") == Decision.DECLINE
    assert decide_before_llm(pending, "yes but change the time to 9") is None
    assert decide_before_llm(_task(), "yes") is None


def test_decisions():
    booking, general, weather = (CATALOG.get(n) for n in ("restaurant_booking", "general_question", "weather_information"))
    open_task = _task()
    assert decide(None, ir("general_question"), general, "hi") == Decision.NEW_TASK
    assert decide(open_task, ir("restaurant_booking", cont=True), booking, "7pm") == Decision.CONTINUE_TASK
    assert decide(open_task, ir("weather_information"), weather, "weather?") == Decision.SIDE_QUESTION
    assert decide(open_task, ir("general_question", dec="cancel"), general, "forget it") == Decision.CANCEL_TASK
    pending = _task(status=ExecutionStatus.CONFIRMATION_REQUIRED)
    assert decide(pending, ir("restaurant_booking", dec="confirm"), booking, "sounds good") == Decision.ASK_EXPLICIT_YES
    unspecified = _task(intent="booking_unspecified")
    assert decide(unspecified, ir("restaurant_booking"), booking, "a restaurant") == Decision.CONTINUE_TASK


# ---------------- through the API

def test_unknown_intent_from_llm_falls_back_to_general(chat, fake_llm):
    fake_llm.queue(ir("launch_rocket"))
    r = chat("do something weird")
    assert r["intent"] == "general_question" and r["response"] == "FAKE ANSWER"


def test_ambiguous_booking_asks_what_type(chat, fake_llm):
    fake_llm.queue(ir("booking_unspecified", date=tomorrow()))
    r = chat("I want to make a booking for tomorrow.")
    assert r["execution_status"] == "clarification_required"
    assert "What would you like to book" in r["response"]
    assert "restaurant" in r["response"] and "clinic" in r["response"]
