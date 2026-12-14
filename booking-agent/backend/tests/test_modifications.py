"""Tracking, address changes, rescheduling and cancellation."""
from __future__ import annotations

from datetime import date, timedelta

from app.models import ProviderRecord
from tests.test_booking_confirmation import create_flower_card


def make_appointment(client, headers, when, slot="10:30", code="DOC-CAR-001"):
    response = client.post("/api/bookings/appointments", headers=headers, json={
        "doctor_code": code, "appointment_date": when, "slot_time": slot,
        "patient_name": "Tester", "reason": "routine follow-up",
    })
    assert response.status_code == 201, response.text
    return response.json()


def confirm(client, headers, card, key):
    return client.post(
        f"/api/bookings/{card['booking_id']}/confirm",
        headers={**headers, "Idempotency-Key": key},
        json={"confirmation_hash": card["confirmation_hash"]},
    )


# ------------------------------------------------------------------ catalogue
def test_flower_catalogue_is_labelled_test_provider(client, user_headers):
    rows = client.get("/api/catalogue/flowers", headers=user_headers).json()
    assert len(rows) == 9
    assert all(r["provider_name"] == "TEST PROVIDER" for r in rows)

    roses = client.get("/api/catalogue/flowers?flower_type=rose", headers=user_headers).json()
    assert {r["sku"] for r in roses} == {"FLW-ROSE-RED", "FLW-ROSE-PINK", "FLW-ROSE-WHITE"}


def test_doctor_directory_filters(client, user_headers):
    rows = client.get(
        "/api/catalogue/doctors?specialization=cardiologist&city=Bengaluru", headers=user_headers
    ).json()
    assert {r["code"] for r in rows} == {"DOC-CAR-001", "DOC-CAR-002"}
    assert all(r["provider_name"] == "TEST PROVIDER" for r in rows)


# -------------------------------------------------------------------- tracking
def test_track_returns_the_event_trail(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "track-key-000001")
    body = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()

    assert body["status"] == "confirmed"
    events = [e["event_type"] for e in body["events"]]
    assert events[0] == "draft_created"
    assert "confirm_requested" in events and "confirmed" in events


def test_list_bookings_can_be_filtered_by_status(client, user_headers, tomorrow):
    confirmed = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, confirmed, "filter-key-00001")
    create_flower_card(client, user_headers, tomorrow, recipient_name="Pending")

    all_rows = client.get("/api/bookings", headers=user_headers).json()
    assert len(all_rows) == 2
    only_confirmed = client.get("/api/bookings?status=confirmed", headers=user_headers).json()
    assert len(only_confirmed) == 1
    assert only_confirmed[0]["reference"] == confirmed["reference"]


def test_tracking_a_missing_booking_returns_404(client, user_headers):
    response = client.get("/api/bookings/999999", headers=user_headers)
    assert response.status_code == 404
    assert response.json()["code"] == "booking_not_found"


# ------------------------------------------------------------ address changes
def test_address_change_updates_booking_and_provider(client, user_headers, tomorrow, db):
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "addr-key-0000001")

    new_address = "77 Koramangala 5th Block, Bengaluru 560095"
    response = client.patch(f"/api/bookings/{card['booking_id']}/address",
                            headers=user_headers, json={"delivery_address": new_address})
    assert response.status_code == 200
    body = response.json()
    assert body["details"]["delivery_address"] == new_address
    assert "address_changed" in [e["event_type"] for e in body["events"]]

    record = db.query(ProviderRecord).one()
    db.refresh(record)
    assert record.payload["delivery_address"] == new_address


def test_address_change_rejects_short_input(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.patch(f"/api/bookings/{card['booking_id']}/address",
                            headers=user_headers, json={"delivery_address": "no"})
    assert response.status_code == 422


def test_address_change_is_refused_for_appointments(client, user_headers, next_week):
    card = make_appointment(client, user_headers, next_week)
    response = client.patch(f"/api/bookings/{card['booking_id']}/address",
                            headers=user_headers, json={"delivery_address": "12 Somewhere Road"})
    assert response.status_code == 422
    assert response.json()["code"] == "wrong_domain"


def test_address_change_blocked_after_cancellation(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    client.post(f"/api/bookings/{card['booking_id']}/cancel", headers=user_headers, json={})
    response = client.patch(f"/api/bookings/{card['booking_id']}/address",
                            headers=user_headers, json={"delivery_address": "1 New Road, Bengaluru"})
    assert response.status_code == 409


# ------------------------------------------------------------- rescheduling
def test_appointment_can_be_rescheduled(client, user_headers, next_week, db):
    card = make_appointment(client, user_headers, next_week)
    confirm(client, user_headers, card, "resch-key-000001")

    later = (date.fromisoformat(next_week) + timedelta(days=1)).isoformat()
    response = client.patch(f"/api/bookings/{card['booking_id']}/reschedule",
                            headers=user_headers,
                            json={"appointment_date": later, "slot_time": "16:00"})
    assert response.status_code == 200
    body = response.json()
    assert body["details"]["appointment_date"] == later
    assert body["details"]["slot_time"] == "16:00"
    assert "rescheduled" in [e["event_type"] for e in body["events"]]

    record = db.query(ProviderRecord).one()
    db.refresh(record)
    assert record.payload["slot_time"] == "16:00"


def test_reschedule_rejects_an_unpublished_slot(client, user_headers, next_week):
    card = make_appointment(client, user_headers, next_week)
    response = client.patch(f"/api/bookings/{card['booking_id']}/reschedule",
                            headers=user_headers,
                            json={"appointment_date": next_week, "slot_time": "23:45"})
    assert response.status_code == 409
    assert response.json()["code"] == "slot_unavailable"


def test_reschedule_rejects_a_past_date(client, user_headers, next_week):
    card = make_appointment(client, user_headers, next_week)
    past = (date.today() - timedelta(days=2)).isoformat()
    response = client.patch(f"/api/bookings/{card['booking_id']}/reschedule",
                            headers=user_headers, json={"appointment_date": past, "slot_time": "09:00"})
    assert response.status_code == 422


def test_reschedule_failure_leaves_the_appointment_unchanged(client, user_headers, next_week):
    card = make_appointment(client, user_headers, next_week)
    confirm(client, user_headers, card, "reschfail-key-01")
    client.put("/api/test-tools/fault", headers=user_headers,
               json={"scenario": "reschedule_failure", "domain": "doctor", "one_shot": True})

    response = client.patch(f"/api/bookings/{card['booking_id']}/reschedule",
                            headers=user_headers,
                            json={"appointment_date": next_week, "slot_time": "16:00"})
    assert response.status_code == 502
    assert response.json()["code"] == "reschedule_failed"

    after = client.get(f"/api/bookings/{card['booking_id']}", headers=user_headers).json()
    assert after["details"]["slot_time"] == "10:30"


def test_reschedule_is_refused_for_flowers(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.patch(f"/api/bookings/{card['booking_id']}/reschedule",
                            headers=user_headers,
                            json={"appointment_date": tomorrow, "slot_time": "10:00"})
    assert response.status_code == 422
    assert response.json()["code"] == "wrong_domain"


def test_double_booking_the_same_slot_is_refused(client, user_headers, next_week):
    card = make_appointment(client, user_headers, next_week)
    confirm(client, user_headers, card, "dblslot-key-0001")
    response = client.post("/api/bookings/appointments", headers=user_headers, json={
        "doctor_code": "DOC-CAR-001", "appointment_date": next_week,
        "slot_time": "10:30", "patient_name": "Tester",
    })
    assert response.status_code == 409
    assert response.json()["code"] == "slot_already_booked"


# ------------------------------------------------------------- cancellation
def test_cancelling_a_confirmed_booking_updates_the_provider(client, user_headers, tomorrow, db):
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "cancel-key-000001")
    response = client.post(f"/api/bookings/{card['booking_id']}/cancel",
                           headers=user_headers, json={"reason": "no longer needed"})
    assert response.status_code == 200
    assert response.json()["status"] == "cancelled"

    record = db.query(ProviderRecord).one()
    db.refresh(record)
    assert record.status == "cancelled"


def test_cancelling_twice_is_idempotent(client, user_headers, tomorrow):
    card = create_flower_card(client, user_headers, tomorrow)
    confirm(client, user_headers, card, "cancel2-key-00001")
    first = client.post(f"/api/bookings/{card['booking_id']}/cancel", headers=user_headers, json={})
    second = client.post(f"/api/bookings/{card['booking_id']}/cancel", headers=user_headers, json={})
    assert first.status_code == second.status_code == 200
    assert second.json()["status"] == "cancelled"


def test_cancelling_a_draft_needs_no_provider_call(client, user_headers, tomorrow, db):
    card = create_flower_card(client, user_headers, tomorrow)
    response = client.post(f"/api/bookings/{card['booking_id']}/cancel", headers=user_headers, json={})
    assert response.status_code == 200
    assert response.json()["status"] == "cancelled"
    assert db.query(ProviderRecord).count() == 0


def test_stock_is_decremented_only_on_confirmation(client, user_headers, tomorrow):
    before = client.get("/api/catalogue/flowers?flower_type=rose", headers=user_headers).json()
    red_before = next(r for r in before if r["sku"] == "FLW-ROSE-RED")["stock"]

    card = create_flower_card(client, user_headers, tomorrow)
    mid = client.get("/api/catalogue/flowers?flower_type=rose", headers=user_headers).json()
    assert next(r for r in mid if r["sku"] == "FLW-ROSE-RED")["stock"] == red_before

    confirm(client, user_headers, card, "stock-key-0000001")
    after = client.get("/api/catalogue/flowers?flower_type=rose", headers=user_headers).json()
    assert next(r for r in after if r["sku"] == "FLW-ROSE-RED")["stock"] == red_before - 12
