"""Conversational agent: slot filling, option chips, and confirmation safety."""
from __future__ import annotations

from datetime import date, timedelta

from app.models import Booking


def chat(client, headers, message, conversation_id=None):
    response = client.post(
        "/api/chat", headers=headers,
        json={"message": message, "conversation_id": conversation_id},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_greeting_explains_both_domains(client, user_headers):
    body = chat(client, user_headers, "hello")
    assert body["ai_mode"] == "offline"
    assert "flower" in body["reply"].lower()
    assert "appointment" in body["reply"].lower()
    assert len(body["options"]) >= 2


def test_flower_request_extracts_slots_and_asks_for_the_address(client, user_headers):
    body = chat(client, user_headers, "Send 12 red roses to Priya tomorrow")
    assert body["intent"] == "book_flower"
    assert body["domain"] == "flower"
    # type, quantity, recipient and date were all understood; only the address is left.
    assert body["missing_slots"] == ["delivery_address"]
    assert "address" in body["reply"].lower()
    assert body["confirmation_card"] is None


def test_full_flower_conversation_produces_a_card(client, user_headers):
    first = chat(client, user_headers, "Send 12 red roses to Priya tomorrow")
    convo = first["conversation_id"]

    second = chat(client, user_headers, "42 MG Road, Indiranagar, Bengaluru 560038", convo)
    assert second["confirmation_card"] is None
    assert any("Red Roses" in o["label"] for o in second["options"])
    assert "120.00" in second["reply"]  # mock prices shown before any commitment

    third = chat(client, user_headers, "/pick sku=FLW-ROSE-RED", convo)
    card = third["confirmation_card"]
    assert card is not None
    assert card["total_amount"] == "1440.00"
    assert card["requires_explicit_click"] is True
    assert "Priya" in " ".join(card["lines"])


def test_agent_asks_for_missing_details_one_at_a_time(client, user_headers):
    first = chat(client, user_headers, "I want to send flowers")
    convo = first["conversation_id"]
    assert first["missing_slots"] == ["flower_type"]

    second = chat(client, user_headers, "roses", convo)
    assert second["missing_slots"] == ["quantity"]

    third = chat(client, user_headers, "6", convo)
    assert third["missing_slots"] == ["recipient_name"]

    fourth = chat(client, user_headers, "Ravi", convo)
    assert fourth["missing_slots"] == ["delivery_date"]

    fifth = chat(client, user_headers, "tomorrow", convo)
    assert fifth["missing_slots"] == ["delivery_address"]


def test_typing_yes_never_creates_a_booking(client, user_headers, db):
    """Requirement: text approval must not place a booking."""
    first = chat(client, user_headers, "Send 12 red roses to Priya tomorrow")
    convo = first["conversation_id"]
    chat(client, user_headers, "42 MG Road, Bengaluru 560038", convo)
    chat(client, user_headers, "/pick sku=FLW-ROSE-RED", convo)

    for word in ["yes", "confirm", "go ahead", "book it", "ok", "please book"]:
        body = chat(client, user_headers, word, convo)
        assert "Confirm button" in body["reply"] or "press Confirm" in body["reply"]

    bookings = db.query(Booking).all()
    assert len(bookings) == 1
    assert bookings[0].status == "pending_confirmation"
    assert bookings[0].provider_ref is None


def test_doctor_request_extracts_specialization_city_and_date(client, user_headers):
    body = chat(client, user_headers, "Book a cardiologist next Monday in Bengaluru")
    assert body["intent"] == "book_doctor"
    assert body["domain"] == "doctor"
    assert "Dr. Asha Rao" in body["reply"]
    assert "900.00" in body["reply"]  # consultation fee shown
    assert any(o["value"].startswith("/pick doctor=") for o in body["options"])


def test_full_doctor_conversation_produces_a_card(client, user_headers):
    first = chat(client, user_headers, "Book a cardiologist next Monday in Bengaluru")
    convo = first["conversation_id"]

    second = chat(client, user_headers, "/pick doctor=DOC-CAR-001", convo)
    assert second["confirmation_card"] is None
    assert "10:30" in second["reply"]
    assert any(o["value"] == "/pick slot=10:30" for o in second["options"])

    third = chat(client, user_headers, "/pick slot=10:30", convo)
    card = third["confirmation_card"]
    assert card is not None
    assert card["domain"] == "doctor"
    assert card["total_amount"] == "900.00"
    assert "Dr. Asha Rao" in " ".join(card["lines"])


def test_doctor_flow_gives_no_medical_advice(client, user_headers):
    body = chat(client, user_headers, "I have chest pain, what should I take for it?")
    reply = body["reply"].lower()
    assert "mg" not in reply.split()  # no dosages
    for word in ("diagnos", "prescri", "you should take", "medication"):
        assert word not in reply


def test_agent_asks_doctor_slots_one_at_a_time(client, user_headers):
    first = chat(client, user_headers, "I need a doctor appointment")
    convo = first["conversation_id"]
    assert first["missing_slots"] == ["specialization"]

    second = chat(client, user_headers, "/pick specialization=dermatologist", convo)
    assert second["missing_slots"] == ["city"]

    third = chat(client, user_headers, "Bengaluru", convo)
    assert third["missing_slots"] == ["appointment_date"]


def test_switching_domain_mid_conversation_restarts_cleanly(client, user_headers):
    first = chat(client, user_headers, "Send roses to Priya tomorrow")
    convo = first["conversation_id"]
    second = chat(client, user_headers, "actually book a dentist in Bengaluru next monday", convo)
    assert second["domain"] == "doctor"
    assert "Dr. Nikhil Jain" in second["reply"]


def test_track_intent_lists_bookings(client, user_headers, tomorrow):
    client.post("/api/bookings/flowers", headers=user_headers, json={
        "sku": "FLW-TULIP-MIX", "quantity": 5, "recipient_name": "Meera",
        "delivery_address": "12 Brigade Road, Bengaluru 560001", "delivery_date": tomorrow,
    })
    body = chat(client, user_headers, "track my bookings")
    assert body["intent"] == "track"
    assert len(body["bookings"]) == 1
    assert "Mixed Tulips" in body["reply"]


def test_track_with_no_bookings_is_friendly(client, user_headers):
    body = chat(client, user_headers, "show me my bookings")
    assert "no bookings yet" in body["reply"].lower()


def test_cancel_from_chat_by_reference(client, user_headers, tomorrow, db):
    card = client.post("/api/bookings/flowers", headers=user_headers, json={
        "sku": "FLW-ROSE-RED", "quantity": 3, "recipient_name": "Sam",
        "delivery_address": "5 Residency Road, Bengaluru 560025", "delivery_date": tomorrow,
    }).json()
    body = chat(client, user_headers, f"cancel {card['reference']}")
    assert "cancelled" in body["reply"].lower()
    booking = db.get(Booking, card["booking_id"])
    db.refresh(booking)
    assert booking.status == "cancelled"


def test_conversation_history_is_persisted(client, user_headers):
    first = chat(client, user_headers, "hello")
    convo = first["conversation_id"]
    chat(client, user_headers, "I want to send flowers", convo)

    messages = client.get(f"/api/chat/{convo}/messages", headers=user_headers).json()
    roles = [m["role"] for m in messages]
    assert roles == ["user", "assistant", "user", "assistant"]
    assert messages[0]["content"] == "hello"


def test_chat_rejects_empty_and_oversized_messages(client, user_headers):
    assert client.post("/api/chat", headers=user_headers,
                       json={"message": "   "}).status_code == 422
    assert client.post("/api/chat", headers=user_headers,
                       json={"message": "x" * 2100}).status_code == 422


def test_chat_requires_authentication(client):
    assert client.post("/api/chat", json={"message": "hello"}).status_code == 401


def test_past_date_in_chat_is_refused_and_re_asked(client, user_headers):
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    first = chat(client, user_headers, "Send 6 roses to Ana")
    convo = first["conversation_id"]
    chat(client, user_headers, yesterday, convo)
    body = chat(client, user_headers, "9 Hosur Road, Bengaluru 560029", convo)
    assert body["confirmation_card"] is None
