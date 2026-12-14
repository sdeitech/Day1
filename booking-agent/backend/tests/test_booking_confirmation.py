"""Confirmation safety: explicit click, hash binding, idempotency, verification."""
from __future__ import annotations

from datetime import date, timedelta

import pytest

from app.models import Booking, ProviderRecord


def create_flower_card(client, headers, tomorrow, **overrides):
    payload = {
        "sku": "FLW-ROSE-RED",
        "quantity": 12,
        "recipient_name": "Priya",
        "delivery_address": "42 MG Road, Indiranagar, Bengaluru 560038",
        "delivery_date": tomorrow,
    }
    payload.update(overrides)
    response = client.post("/api/bookings/flowers", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def test_draft_is_created_pending_and_not_placed(client, user_headers, tomorrow, db):
    card = create_flower_card(client, user_headers, tomorrow)
    assert card["requires_explicit_click"] is True
    assert card["total_amount"] == "1440.00"  # 12 x 120.00
    assert card["provider_name"] == "TEST PROVIDER"

    booking = db.get(Booking, card["booking_id"])
    assert booking.status == "pending_confirmation"
    assert booking.provider_ref is None
    # Nothing exists at the provider yet.
    assert db.query(ProviderRecord).count() == 0


def test_confirm_requires_idempotency_key_header(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers=user_headers,
        json={"confirmation_hash": card["confirmation_hash"]},
    )
    assert response.status_code == 400
    assert "Idempotency-Key" in response.text


def test_confirm_rejects_a_wrong_hash(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "key-wrong-hash-1"},
        json={"confirmation_hash": "0" * 64},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "confirmation_hash_mismatch"


def test_confirm_rejects_a_malformed_hash(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "key-bad-hash-11"},
        json={"confirmation_hash": "not-a-hash"},
    )
    assert response.status_code == 422


def test_hash_changes_when_details_change(client, user_headers, tomorrow, db):
    """Editing the booking invalidates the card the user was shown."""
    card = create_flower_card(client, user_headers, tomorrow)
    old_hash = card["confirmation_hash"]

    changed = client.patch(
        f"/api/bookings/{card['booking_id']}/address",
        headers=user_headers,
        json={"delivery_address": "9 Church Street, Bengaluru 560001"},
    )
    assert changed.status_code == 200

    stale = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "key-stale-card-01"},
        json={"confirmation_hash": old_hash},
    )
    assert stale.status_code == 409
    assert stale.json()["code"] == "confirmation_hash_mismatch"

    fresh = client.get(f"/api/bookings/{card['booking_id']}/card", headers=user_headers).json()
    assert fresh["confirmation_hash"] != old_hash
    ok = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "key-fresh-card-01"},
        json={"confirmation_hash": fresh["confirmation_hash"]},
    )
    assert ok.status_code == 200
    assert ok.json()["status"] == "confirmed"


def test_successful_confirmation_verifies_the_provider_record(client, user_headers, tomorrow, db):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "key-happy-path-1"},
        json={"confirmation_hash": card["confirmation_hash"]},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "confirmed"
    assert body["provider_ref"].startswith("TP-FLO-")

    booking = db.get(Booking, card["booking_id"])
    db.refresh(booking)
    assert booking.provider_verified_at is not None
    assert booking.payment_token.startswith("MOCK-PAY-")

    record = db.query(ProviderRecord).filter(
        ProviderRecord.external_ref == body["provider_ref"]
    ).one()
    assert record.status == "confirmed"
    assert str(record.amount) == "1440.00"

    events = [e["event_type"] for e in body["events"]]
    assert "confirm_requested" in events and "confirmed" in events


def test_repeated_confirmation_with_same_key_is_a_noop(client, user_headers, tomorrow, db):
    """Requirement: duplicate confirmation must never create a second booking."""
    card = create_flower_card(client, user_headers, tomorrow)
    headers = {**user_headers, "Idempotency-Key": "key-duplicate-001"}
    body = {"confirmation_hash": card["confirmation_hash"]}

    first = client.post(f"/api/bookings/{card['booking_id']}/confirm", headers=headers, json=body)
    second = client.post(f"/api/bookings/{card['booking_id']}/confirm", headers=headers, json=body)
    third = client.post(f"/api/bookings/{card['booking_id']}/confirm", headers=headers, json=body)

    assert first.status_code == 200
    assert second.status_code == 200
    assert third.status_code == 200
    assert first.json()["provider_ref"] == second.json()["provider_ref"] == third.json()["provider_ref"]

    assert db.query(Booking).count() == 1
    assert db.query(ProviderRecord).count() == 1


def test_reusing_a_key_for_a_different_booking_is_rejected(client, user_headers, tomorrow):
    first = create_flower_card(client, user_headers, tomorrow)
    second = create_flower_card(client, user_headers, tomorrow, recipient_name="Other")
    headers = {**user_headers, "Idempotency-Key": "key-shared-across-1"}

    ok = client.post(f"/api/bookings/{first['booking_id']}/confirm", headers=headers,
                     json={"confirmation_hash": first["confirmation_hash"]})
    assert ok.status_code == 200

    clash = client.post(f"/api/bookings/{second['booking_id']}/confirm", headers=headers,
                        json={"confirmation_hash": second["confirmation_hash"]})
    assert clash.status_code == 409
    assert clash.json()["code"] == "idempotency_key_reuse"


def test_confirming_a_cancelled_booking_is_rejected(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    client.post(f"/api/bookings/{card['booking_id']}/cancel", headers=user_headers, json={})
    response = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**user_headers, "Idempotency-Key": "key-cancelled-01"},
        json={"confirmation_hash": card["confirmation_hash"]},
    )
    assert response.status_code == 409
    assert response.json()["code"] == "booking_not_confirmable"


def test_another_user_cannot_confirm_my_booking(client, auth, tomorrow):
    alice = auth("Alice")
    mallory = auth("Mallory")
    card = create_flower_card(client, alice["headers"], tomorrow)
    response = client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**mallory["headers"], "Idempotency-Key": "key-cross-user-01"},
        json={"confirmation_hash": card["confirmation_hash"]},
    )
    assert response.status_code == 404


def test_past_delivery_date_is_rejected(client, user_headers):
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    response = client.post(
        "/api/bookings/flowers",
        headers=user_headers,
        json={
            "sku": "FLW-ROSE-RED", "quantity": 3, "recipient_name": "Past",
            "delivery_address": "1 Old Street, Bengaluru 560001", "delivery_date": yesterday,
        },
    )
    assert response.status_code == 422
    assert response.json()["code"] == "invalid_delivery_date"


@pytest.mark.parametrize("quantity", [0, -5, 9999])
def test_invalid_quantities_are_rejected(client, user_headers, tomorrow, quantity):
    response = client.post(
        "/api/bookings/flowers",
        headers=user_headers,
        json={
            "sku": "FLW-ROSE-RED", "quantity": quantity, "recipient_name": "X",
            "delivery_address": "1 Street, Bengaluru 560001", "delivery_date": tomorrow,
        },
    )
    assert response.status_code == 422
