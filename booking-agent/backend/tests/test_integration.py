"""End-to-end flows: chat -> card -> Confirm button -> provider -> database."""
from __future__ import annotations

from app.models import Booking, BookingEvent, Message, ProviderRecord, ProviderTransaction
from app.worker import run_once


def chat(client, headers, message, conversation_id=None):
    response = client.post("/api/chat", headers=headers,
                           json={"message": message, "conversation_id": conversation_id})
    assert response.status_code == 200, response.text
    return response.json()


def test_end_to_end_flower_booking(client, user_headers, db):
    """The full happy path, verified all the way down to the provider record."""
    first = chat(client, user_headers, "Send 12 red roses to Priya tomorrow")
    convo = first["conversation_id"]
    chat(client, user_headers, "42 MG Road, Indiranagar, Bengaluru 560038", convo)
    picked = chat(client, user_headers, "/pick sku=FLW-ROSE-RED", convo)

    card = picked["confirmation_card"]
    assert card["total_amount"] == "1440.00"

    # Typing an approval must not book anything.
    chat(client, user_headers, "yes please confirm", convo)
    assert db.get(Booking, card["booking_id"]).status == "pending_confirmation"

    # Only the Confirm button places it.
    confirmed = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "e2e-flower-key-01"},
        json={"confirmation_hash": card["confirmation_hash"]},
    )
    assert confirmed.status_code == 200
    body = confirmed.json()
    assert body["status"] == "confirmed"

    booking = db.get(Booking, card["booking_id"])
    db.refresh(booking)
    assert booking.provider_ref == body["provider_ref"]
    assert booking.provider_verified_at is not None
    assert booking.idempotency_key == "e2e-flower-key-01"
    assert booking.payment_token.startswith("MOCK-PAY-")

    record = db.query(ProviderRecord).one()
    assert record.external_ref == booking.provider_ref
    assert record.idempotency_key == "e2e-flower-key-01"
    assert record.payload["recipient_name"] == "Priya"
    assert str(record.amount) == "1440.00"

    operations = [t.operation for t in db.query(ProviderTransaction).all()]
    assert operations == ["create", "verify"]

    # Everything the user said and the agent answered is persisted.
    assert db.query(Message).filter(Message.conversation_id == convo).count() == 8

    # Tracking through the API reflects the same state.
    tracked = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert tracked["status"] == "confirmed"
    assert "confirmed" in [e["event_type"] for e in tracked["events"]]


def test_end_to_end_doctor_appointment(client, user_headers, db):
    first = chat(client, user_headers, "Book a cardiologist next Monday in Bengaluru")
    convo = first["conversation_id"]
    chat(client, user_headers, "/pick doctor=DOC-CAR-002", convo)
    picked = chat(client, user_headers, "/pick slot=11:00", convo)

    card = picked["confirmation_card"]
    assert card["total_amount"] == "1100.00"
    assert card["domain"] == "doctor"

    confirmed = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "e2e-doctor-key-01"},
        json={"confirmation_hash": card["confirmation_hash"]},
    )
    assert confirmed.status_code == 200
    body = confirmed.json()
    assert body["status"] == "confirmed"
    assert body["provider_ref"].startswith("TP-DOC-")

    record = db.query(ProviderRecord).one()
    assert record.domain == "doctor"
    assert record.payload["doctor_name"] == "Dr. Vikram Nair"
    assert record.payload["slot_time"] == "11:00"


def test_end_to_end_modify_then_cancel(client, user_headers, db):
    first = chat(client, user_headers, "Send 6 tulips to Meera tomorrow")
    convo = first["conversation_id"]
    chat(client, user_headers, "7 Lavelle Road, Bengaluru 560001", convo)
    picked = chat(client, user_headers, "/pick sku=FLW-TULIP-MIX", convo)
    card = picked["confirmation_card"]

    client.post(f"/api/bookings/{card['booking_id']}/confirm",
                headers={**user_headers, "Idempotency-Key": "e2e-modify-key-01"},
                json={"confirmation_hash": card["confirmation_hash"]})

    moved = client.patch(f"/api/bookings/{card['booking_id']}/address", headers=user_headers,
                         json={"delivery_address": "19 Cunningham Road, Bengaluru 560052"}).json()
    assert "Cunningham" in moved["details"]["delivery_address"]

    cancelled = client.post(f"/api/bookings/{card['booking_id']}/cancel",
                            headers=user_headers, json={"reason": "plans changed"}).json()
    assert cancelled["status"] == "cancelled"

    record = db.query(ProviderRecord).one()
    db.refresh(record)
    assert record.status == "cancelled"
    assert record.payload["delivery_address"].startswith("19 Cunningham")

    types = [e.event_type for e in db.query(BookingEvent).order_by(BookingEvent.id).all()]
    assert types == ["draft_created", "confirm_requested", "confirmed", "address_changed", "cancelled"]


def test_worker_reconciles_a_timed_out_booking(client, user_headers, tomorrow, db):
    """The background worker resolves unknown outcomes without re-booking."""
    client.put("/api/test-tools/fault", headers=user_headers,
               json={"scenario": "timeout_before_commit", "domain": "flower", "one_shot": True})
    card = client.post("/api/bookings/flowers", headers=user_headers, json={
        "sku": "FLW-LILY-WHITE", "quantity": 4, "recipient_name": "Nina",
        "delivery_address": "3 Residency Road, Bengaluru 560025", "delivery_date": tomorrow,
    }).json()

    response = client.post(f"/api/bookings/{card['booking_id']}/confirm",
                           headers={**user_headers, "Idempotency-Key": "worker-key-000001"},
                           json={"confirmation_hash": card["confirmation_hash"]})
    assert response.status_code == 202
    assert response.json()["status"] == "needs_attention"

    result = run_once()
    assert result["checked"] == 1
    assert result["resolved"] == 1

    booking = db.get(Booking, card["booking_id"])
    db.refresh(booking)
    assert booking.status == "failed"
    assert db.query(ProviderRecord).count() == 0  # never double-booked


def test_worker_pass_is_a_noop_when_everything_is_settled(client, user_headers, tomorrow):
    card = client.post("/api/bookings/flowers", headers=user_headers, json={
        "sku": "FLW-SUNF-YEL", "quantity": 8, "recipient_name": "Dev",
        "delivery_address": "8 Infantry Road, Bengaluru 560001", "delivery_date": tomorrow,
    }).json()
    client.post(f"/api/bookings/{card['booking_id']}/confirm",
                headers={**user_headers, "Idempotency-Key": "worker-noop-key-1"},
                json={"confirmation_hash": card["confirmation_hash"]})

    result = run_once()
    assert result == {"checked": 0, "resolved": 0, "still_pending": 0, "details": []}


def test_openapi_schema_is_served(client):
    schema = client.get("/openapi.json").json()
    assert schema["info"]["title"] == "Multi-Domain Booking Agent (TEST SYSTEM)"
    assert "/api/bookings/{booking_id}/confirm" in schema["paths"]
    assert client.get("/docs").status_code == 200


def test_root_banner_marks_the_system_as_a_test(client):
    body = client.get("/").json()
    assert body["test_system"] is True
    assert "TEST PROVIDER" in body["provider"]
