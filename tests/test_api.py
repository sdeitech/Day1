"""Django REST API tests (agent replaced by a scripted Claude)."""
from __future__ import annotations

import pytest
from rest_framework.test import APIClient

from agent import factory
from agent.orchestrator import BookingAgent
from backend.chat.models import ChatSession
from backend.chat.services import session_lease
from conftest import DERMATOLOGIST_ID
from helpers.fake_llm import resp, text, tool
from utils.errors import LLMServiceError

pytestmark = pytest.mark.django_db


@pytest.fixture
def api():
    return APIClient()


@pytest.fixture(autouse=True)
def scripted_agent(monkeypatch, llm, registry, config):
    agent = BookingAgent(llm=llm, registry=registry, config=config)
    monkeypatch.setattr(factory, "get_agent", lambda: agent)
    return agent


def test_chat_creates_session_and_continues_it(api, llm):
    llm.add(resp(tool("update_task_state", {"intent": "florist_order", "collected_fields": [],
                                            "missing_fields": ["product"],
                                            "next_step": "ask"})),
            resp(text("Which flowers would you like?")),
            resp(text("Great choice.")))
    r1 = api.post("/api/chat/", {"message": "I want to order flowers"}, format="json")
    assert r1.status_code == 200
    body = r1.json()
    assert body["reply"] == "Which flowers would you like?"
    assert body["task_state"]["intent"] == "florist_order"
    assert [s["name"] for s in body["steps"] if s["type"] == "tool_call"] == ["update_task_state"]

    r2 = api.post("/api/chat/", {"session_id": body["session_id"], "message": "Roses"},
                  format="json")
    assert r2.status_code == 200 and r2.json()["turn"] == 2
    detail = api.get(f"/api/chat/sessions/{body['session_id']}/").json()
    assert [m["role"] for m in detail["transcript"]] == ["user", "assistant"] * 2
    assert "messages" not in detail  # raw model history is never exposed


def test_chat_llm_outage_returns_503(api, llm):
    llm.add(LLMServiceError("down", user_message="Please try again shortly."))
    r = api.post("/api/chat/", {"message": "hi"}, format="json")
    assert r.status_code == 503 and r.json()["reply"] == "Please try again shortly."


def test_chat_rejects_empty_message(api):
    r = api.post("/api/chat/", {"message": "   "}, format="json")
    assert r.status_code == 422 and r.json()["error"]["code"] == "guardrail_violation"


def test_chat_rejects_bad_payloads(api):
    assert api.post("/api/chat/", {}, format="json").status_code == 400
    assert api.post("/api/chat/", {"session_id": "not-a-uuid", "message": "x"},
                    format="json").status_code == 400
    missing = "00000000-0000-0000-0000-000000000000"
    assert api.post("/api/chat/", {"session_id": missing, "message": "x"},
                    format="json").status_code == 404


def test_concurrent_turns_on_same_session_conflict(api):
    session = ChatSession.objects.create()
    with session_lease(session):
        r = api.post("/api/chat/", {"session_id": str(session.pk), "message": "hi"},
                     format="json")
    assert r.status_code == 409


def test_pending_confirmation_exposed_without_token(api, llm, derm_day):
    llm.add(resp(tool("prepare_appointment", {
        "doctor_id": DERMATOLOGIST_ID, "start_time": f"{derm_day}T10:30",
        "patient_name": "Ravi Kumar", "patient_phone": "9876543210", "reason": "rash"})),
        resp(text("Confirm?")))
    body = api.post("/api/chat/", {"message": "book"}, format="json").json()
    (pending,) = body["pending_confirmations"]
    assert pending["id"].startswith("APT-") and "token" not in str(pending)


def test_catalog_endpoints(api, derm_day):
    clinics = api.get("/api/clinics/", {"specialty": "dent"}).json()
    assert clinics["clinics"][0]["doctors"][0]["specialty"] == "Dentist"
    slots = api.get(f"/api/doctors/{DERMATOLOGIST_ID}/availability/",
                    {"date": derm_day.isoformat()}).json()
    assert slots["available_slots"]
    assert api.get(f"/api/doctors/{DERMATOLOGIST_ID}/availability/",
                   {"date": "2020-01-01"}).status_code == 422
    assert api.get("/api/doctors/999/availability/",
                   {"date": derm_day.isoformat()}).status_code == 404
    items = api.get("/api/florist/catalog/", {"kind": "class"}).json()["items"]
    assert len(items) == 3


def test_booking_lookup_redacts_pii(api, derm_day):
    from django.utils import timezone

    from backend.bookings.services import clinic_service
    h = clinic_service.hold_appointment(
        doctor_id=DERMATOLOGIST_ID,
        start_time=timezone.make_aware(timezone.datetime.combine(
            derm_day, timezone.datetime.min.time().replace(hour=11))),
        patient_name="Ravi", patient_phone="9876543210", reason="x")
    data = api.get(f"/api/bookings/{h['reference']}/").json()
    assert data["patient_phone"] == "***" and data["status"] == "held"
    assert api.get("/api/bookings/XYZ-123/").status_code == 404


def test_provider_outage_on_rest_endpoint(api):
    from backend.bookings.services import faults
    faults.fail_next(1)
    assert api.get("/api/clinics/").status_code == 503
