from datetime import date, timedelta

import pytest

from booking_agent.domains import clinic
from booking_agent.domains.clinic import (
    book_appointment,
    check_appointment_availability,
    get_appointment_details,
    get_doctors,
    resolve_clinic_id,
    search_clinics,
)
from booking_agent.validation import ValidationError


def _fake_places(*records):
    def _backend(query: str):
        return list(records)

    return _backend


def test_search_clinics_calls_real_backend_and_maps_fields(monkeypatch):
    monkeypatch.setattr(
        clinic,
        "_search_backend",
        _fake_places({"place_id": "osm:123", "name": "City Clinic", "display_name": "City Clinic, Downtown"}),
    )
    results = search_clinics(name="City", location="Downtown")
    assert results == [{"clinic_id": "osm:123", "name": "City Clinic", "location": "Downtown"}]


def test_search_clinics_returns_empty_when_backend_finds_nothing(monkeypatch):
    monkeypatch.setattr(clinic, "_search_backend", _fake_places())
    assert search_clinics(name="Nonexistent Clinic") == []


def test_resolve_clinic_id_uses_search(monkeypatch):
    monkeypatch.setattr(
        clinic, "_search_backend", _fake_places({"place_id": "osm:999", "name": "Sunrise Clinic", "display_name": "x"})
    )
    assert resolve_clinic_id("Sunrise Clinic") == "osm:999"


def test_get_doctors_requires_specialization_no_fixed_roster():
    # No clinic_id/specialization -> no fabricated fallback roster.
    assert get_doctors(clinic_id="", specialization="") == []
    assert get_doctors(clinic_id="osm:123", specialization="") == []


def test_get_doctors_returns_disclosed_placeholder_not_a_fabricated_name():
    doctors = get_doctors(clinic_id="osm:123", specialization="Dermatologist")
    assert len(doctors) == 1
    doctor = doctors[0]
    assert doctor["specialization"] == "Dermatologist"
    assert doctor["clinic_id"] == "osm:123"
    # The name must be a disclosed role placeholder, not an invented person.
    assert doctor["name"] == "Dermatologist on duty"
    assert "Dr." not in doctor["name"]


def test_check_availability_known_slot_is_available():
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    result = check_appointment_availability("osm:123", "osm:123:dermatologist", tomorrow, "09:00")
    assert result["status"] == "available"


def test_check_availability_rejects_invalid_date():
    with pytest.raises(ValidationError):
        check_appointment_availability("osm:123", "osm:123:dermatologist", "bad-date", "09:00")


def test_book_appointment_success_and_duplicate_prevention():
    booking_date = (date.today() + timedelta(days=5)).isoformat()
    first = book_appointment(
        clinic_id="osm:555",
        doctor_id="osm:555:general-physician",
        appointment_date=booking_date,
        appointment_time="10:00",
        patient_name="Jane Doe",
        patient_contact="jane@example.com",
    )
    second = book_appointment(
        clinic_id="osm:555",
        doctor_id="osm:555:general-physician",
        appointment_date=booking_date,
        appointment_time="10:00",
        patient_name="Jane Doe",
        patient_contact="jane@example.com",
    )
    assert first["status"] == "confirmed"
    assert second["duplicate"] is True
    assert second["booking_reference"] == first["booking_reference"]

    details = get_appointment_details(first["booking_reference"])
    assert details["status"] == "confirmed"
    assert details["patient_name"] == "Jane Doe"
