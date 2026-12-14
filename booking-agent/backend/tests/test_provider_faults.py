"""Provider fault simulation: timeouts, price change, verification, reconciliation."""
from __future__ import annotations

from app.models import Booking, ProviderRecord
from tests.test_booking_confirmation import create_flower_card


def arm(client, headers, scenario, domain=None):
    response = client.put(
        "/api/test-tools/fault",
        headers=headers,
        json={"scenario": scenario, "domain": domain, "one_shot": True},
    )
    assert response.status_code == 200, response.text
    return response.json()


def confirm(client, headers, card, key):
    return client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**headers, "Idempotency-Key": key},
        json={"confirmation_hash": card["confirmation_hash"]},
    )


def test_scenarios_are_listed(client):
    body = client.get("/api/test-tools/scenarios").json()
    values = {s["value"] for s in body["scenarios"]}
    assert {"none", "timeout_before_commit", "timeout_after_commit", "price_change",
            "verify_failure", "cancel_failure", "reschedule_failure"} <= values
    assert body["test_system"] is True


def test_normal_booking_succeeds(client, user_headers, tomorrow):
    arm(client, user_headers, "none")
    card = create_flower_card(client, user_headers, tomorrow)
    response = confirm(client, user_headers, card, "fault-none-key-01")
    assert response.status_code == 200
    assert response.json()["status"] == "confirmed"


def test_timeout_before_commit_leaves_nothing_at_the_provider(client, user_headers, tomorrow, db):
    arm(client, user_headers, "timeout_before_commit", "flower")
    card = create_flower_card(client, user_headers, tomorrow)
    response = confirm(client, user_headers, card, "fault-tbc-key-001")

    assert response.status_code == 202  # outcome unknown, not a success
    body = response.json()
    assert body["status"] == "needs_attention"
    assert "timed out" in body["needs_attention_reason"]
    assert db.query(ProviderRecord).count() == 0

    # Reconciliation proves nothing was placed, so the booking fails safely.
    result = client.post("/api/bookings/reconcile", headers=user_headers).json()
    assert result["checked"] == 1 and result["resolved"] == 1

    tracked = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert tracked["status"] == "failed"
    assert "never recorded" in tracked["needs_attention_reason"]
    assert db.query(ProviderRecord).count() == 0


def test_timeout_after_commit_is_reconciled_to_confirmed(client, user_headers, tomorrow, db):
    """The provider kept the booking; we must adopt it, never re-create it."""
    arm(client, user_headers, "timeout_after_commit", "flower")
    card = create_flower_card(client, user_headers, tomorrow)
    response = confirm(client, user_headers, card, "fault-tac-key-001")

    # The inline reconciliation finds the record by Idempotency-Key straight away.
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "confirmed"
    assert body["provider_ref"]
    assert db.query(ProviderRecord).count() == 1

    events = [e["event_type"] for e in body["events"]]
    assert "provider_timeout" in events
    assert "reconciled_inline" in events


def test_price_change_requires_a_fresh_confirmation(client, user_headers, tomorrow, db):
    arm(client, user_headers, "price_change", "flower")
    card = create_flower_card(client, user_headers, tomorrow)
    assert card["total_amount"] == "1440.00"

    response = confirm(client, user_headers, card, "fault-price-key-01")
    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "price_changed"
    assert body["data"]["old_total"] == "1440.00"
    assert body["data"]["new_total"] == "1800.00"  # +25%

    booking = db.get(Booking, card["booking_id"])
    db.refresh(booking)
    assert booking.status == "pending_confirmation"
    assert db.query(ProviderRecord).count() == 0  # nothing placed at the old price

    # The old hash is now worthless; the new card must be confirmed instead.
    stale = confirm(client, user_headers, card, "fault-price-key-02")
    assert stale.status_code == 409
    assert stale.json()["code"] == "confirmation_hash_mismatch"

    fresh = client.get(f"/api/bookings/{card['booking_id']}/card", headers=user_headers).json()
    assert fresh["total_amount"] == "1800.00"
    ok = confirm(client, user_headers, fresh, "fault-price-key-03")
    assert ok.status_code == 200
    assert ok.json()["status"] == "confirmed"


def test_verification_failure_marks_needs_attention(client, user_headers, tomorrow, db):
    arm(client, user_headers, "verify_failure", "flower")
    card = create_flower_card(client, user_headers, tomorrow)
    response = confirm(client, user_headers, card, "fault-verify-key-1")

    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "needs_attention"
    assert "Could not verify" in body["needs_attention_reason"]

    # The record exists at the provider but is not readable as confirmed.
    record = db.query(ProviderRecord).one()
    assert record.status == "unknown"

    # Reconciliation cannot resolve it either, so it stays flagged for a human.
    result = client.post("/api/bookings/reconcile", headers=user_headers).json()
    assert result["still_pending"] == 1
    tracked = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert tracked["status"] == "needs_attention"


def test_verification_failure_recovers_once_the_provider_settles(client, user_headers, tomorrow, db):
    arm(client, user_headers, "verify_failure", "flower")
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "fault-verify-key-2")

    # Simulate the vendor finishing its own commit.
    record = db.query(ProviderRecord).one()
    record.status = "confirmed"
    db.commit()

    result = client.post("/api/bookings/reconcile", headers=user_headers).json()
    assert result["resolved"] == 1
    tracked = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert tracked["status"] == "confirmed"
    assert tracked["needs_attention_reason"] is None


def test_cancellation_failure_leaves_the_booking_intact(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    assert confirm(client, user_headers, card, "fault-cancelfail-1").status_code == 200

    arm(client, user_headers, "cancel_failure", "flower")
    response = client.post(f"/api/bookings/{card['booking_id']}/cancel",
                           headers=user_headers, json={"reason": "changed my mind"})
    assert response.status_code == 502
    assert response.json()["code"] == "cancel_failed"

    tracked = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert tracked["status"] == "confirmed"

    # With the one-shot fault spent, cancelling works.
    retry = client.post(f"/api/bookings/{card['booking_id']}/cancel", headers=user_headers, json={})
    assert retry.status_code == 200
    assert retry.json()["status"] == "cancelled"


def test_address_change_failure_leaves_the_address_intact(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "fault-addrfail-01")
    original = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()

    arm(client, user_headers, "reschedule_failure", "flower")
    response = client.patch(f"/api/bookings/{card['booking_id']}/address", headers=user_headers,
                            json={"delivery_address": "New address, Bengaluru 560002"})
    assert response.status_code == 502
    assert response.json()["code"] == "address_change_failed"

    after = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert after["details"]["delivery_address"] == original["details"]["delivery_address"]


def test_fault_is_one_shot(client, user_headers, tomorrow, db):
    arm(client, user_headers, "timeout_before_commit", "flower")
    first = create_flower_card(client, user_headers, tomorrow)
    assert confirm(client, user_headers, first, "oneshot-key-0001").status_code == 202

    assert client.get("/api/test-tools/fault", headers=user_headers).json()["scenario"] == "none"

    second = create_flower_card(client, user_headers, tomorrow, recipient_name="Second")
    assert confirm(client, user_headers, second, "oneshot-key-0002").status_code == 200


def test_fault_is_scoped_to_the_arming_user(client, auth, tomorrow):
    alice = auth("Alice")
    bob = auth("Bob")
    arm(client, alice["headers"], "timeout_before_commit", "flower")

    bob_card = create_flower_card(client, bob["headers"], tomorrow, recipient_name="BobFriend")
    assert confirm(client, bob["headers"], bob_card, "scope-key-bob-01").status_code == 200

    alice_card = create_flower_card(client, alice["headers"], tomorrow, recipient_name="AliceFriend")
    assert confirm(client, alice["headers"], alice_card, "scope-key-ali-01").status_code == 202


def test_provider_record_inspection_endpoint(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "inspect-key-00001")
    body = client.get(f"/api/test-tools/provider-records/{card['booking_id']}",
                      headers=user_headers).json()
    assert body["booking_status"] == "confirmed"
    assert body["provider_record"]["status"] == "confirmed"
    operations = {t["operation"] for t in body["transactions"]}
    assert {"create", "verify"} <= operations


def test_unknown_scenario_is_rejected(client, user_headers):
    response = client.put("/api/test-tools/fault", headers=user_headers,
                          json={"scenario": "explode_everything", "one_shot": True})
    assert response.status_code == 422
