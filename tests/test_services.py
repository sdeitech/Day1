"""Mock provider API business rules."""
from __future__ import annotations

from datetime import datetime, time, timedelta

import pytest
from django.utils import timezone

from backend.bookings.models import Appointment, BookingStatus, ClassSession, Product
from backend.bookings.services import clinic_service, faults, florist_service
from conftest import DERMATOLOGIST_ID
from utils.errors import BusinessRuleError, NotFoundError, ProviderUnavailableError

pytestmark = pytest.mark.django_db


def at(day, hour, minute=0):
    return timezone.make_aware(datetime.combine(day, time(hour, minute)))


def hold(day, hour, **kw):
    return clinic_service.hold_appointment(
        doctor_id=DERMATOLOGIST_ID, start_time=at(day, hour), patient_name="A B",
        patient_phone="9876543210", reason="checkup", **kw)


def test_slots_follow_working_hours(derm_day):
    slots = clinic_service.get_available_slots(DERMATOLOGIST_ID, derm_day)["available_slots"]
    assert slots[0] == "10:00" and slots[-1] == "15:30" and len(slots) == 12


def test_non_working_day_returns_note(derm_day):
    tuesday = derm_day
    while tuesday.isoweekday() != 2:
        tuesday += timedelta(days=1)
    result = clinic_service.get_available_slots(DERMATOLOGIST_ID, tuesday)
    assert result["available_slots"] == [] and "does not work" in result["note"]


def test_double_booking_prevented(derm_day):
    hold(derm_day, 10)
    with pytest.raises(BusinessRuleError, match="just taken"):
        hold(derm_day, 10)
    assert "10:00" not in clinic_service.get_available_slots(
        DERMATOLOGIST_ID, derm_day)["available_slots"]


def test_off_grid_and_past_times_rejected(derm_day):
    with pytest.raises(BusinessRuleError, match="not a valid slot"):
        clinic_service.hold_appointment(
            doctor_id=DERMATOLOGIST_ID, start_time=at(derm_day, 10, 15), patient_name="A",
            patient_phone="9876543210", reason="x")
    with pytest.raises(BusinessRuleError, match="past"):
        hold(timezone.localdate() - timedelta(days=7), 10)
    with pytest.raises(BusinessRuleError, match="60 days"):
        hold(timezone.localdate() + timedelta(days=90), 10)


def test_expired_hold_releases_slot_and_cannot_be_confirmed(derm_day):
    h = hold(derm_day, 11)
    Appointment.objects.filter(reference=h["reference"]).update(
        hold_expires_at=timezone.now() - timedelta(minutes=1))
    assert "11:00" in clinic_service.get_available_slots(
        DERMATOLOGIST_ID, derm_day)["available_slots"]
    with pytest.raises(BusinessRuleError):
        clinic_service.confirm_appointment(h["reference"])


def test_confirm_is_idempotent(derm_day):
    h = hold(derm_day, 12)
    first = clinic_service.confirm_appointment(h["reference"])
    second = clinic_service.confirm_appointment(h["reference"])
    assert first == second and first["status"] == BookingStatus.CONFIRMED


def test_unknown_references_raise_not_found():
    with pytest.raises(NotFoundError):
        clinic_service.get_appointment("APT-NOPE00")
    with pytest.raises(NotFoundError):
        florist_service.get_order("FLR-NOPE00")


def test_product_stock_holds_and_out_of_stock():
    tomorrow = timezone.localdate() + timedelta(days=1)
    sunflowers = Product.objects.get(sku="BQ-SUN-6")  # stock 3
    common = dict(customer_name="P N", customer_phone="9876543210", fulfillment="pickup",
                  fulfillment_date=tomorrow)
    florist_service.hold_product_order(items=[{"product_id": sunflowers.id, "quantity": 2}],
                                       **common)
    with pytest.raises(BusinessRuleError, match="Only 1"):
        florist_service.hold_product_order(
            items=[{"product_id": sunflowers.id, "quantity": 2}], **common)
    lily = Product.objects.get(sku="AR-LILY-BOX")  # stock 0
    with pytest.raises(BusinessRuleError, match="Only 0"):
        florist_service.hold_product_order(items=[{"product_id": lily.id, "quantity": 1}],
                                           **common)


def test_delivery_requires_address():
    with pytest.raises(BusinessRuleError, match="address"):
        florist_service.hold_product_order(
            items=[{"product_id": 1, "quantity": 1}], customer_name="P",
            customer_phone="9876543210", fulfillment="delivery",
            fulfillment_date=timezone.localdate() + timedelta(days=1))


def test_class_seats_and_alternatives():
    small = ClassSession.objects.filter(capacity=2).first()  # Terrarium, 2 seats
    with pytest.raises(BusinessRuleError) as exc:
        florist_service.hold_class_booking(session_id=small.id, seats=3, customer_name="P",
                                           customer_phone="9876543210")
    assert exc.value.details["seats_left"] == 2
    assert exc.value.details["alternative_sessions"]
    booking = florist_service.hold_class_booking(session_id=small.id, seats=2,
                                                 customer_name="P", customer_phone="9876543210")
    assert booking["total"] == "3600.00"


def test_cancel_confirmed_order_restocks():
    product = Product.objects.get(sku="PL-MONST-M")
    before = product.stock
    o = florist_service.hold_product_order(
        items=[{"product_id": product.id, "quantity": 2}], customer_name="P",
        customer_phone="9876543210", fulfillment="pickup",
        fulfillment_date=timezone.localdate() + timedelta(days=1))
    florist_service.confirm_order(o["reference"])
    product.refresh_from_db()
    assert product.stock == before - 2
    florist_service.cancel_order(o["reference"])
    product.refresh_from_db()
    assert product.stock == before


def test_fault_injection():
    faults.fail_next(1)
    with pytest.raises(ProviderUnavailableError):
        clinic_service.search_clinics()
    assert clinic_service.search_clinics()  # next call works
