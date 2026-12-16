from datetime import date, timedelta

import pytest

from validation import ValidationError, validate_appointment, validate_field


def test_missing_patient_name_is_reported(complete_details):
    details = dict(complete_details)
    details["patient_name"] = ""
    _, errors = validate_appointment(details)
    assert "patient_name" in errors


def test_invalid_phone_number_is_rejected():
    with pytest.raises(ValidationError, match="phone number"):
        validate_field("phone", "555-12")


def test_phone_number_rejects_non_numeric_characters():
    with pytest.raises(ValidationError, match="phone number"):
        validate_field("phone", "555-555-1234 ext 9")


@pytest.mark.parametrize("value", ["2026-2-01", "2026-02-30", "tomorrow"])
def test_invalid_appointment_date_is_rejected(value):
    with pytest.raises(ValidationError):
        validate_field("appointment_date", value)


def test_past_appointment_date_is_rejected():
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    with pytest.raises(ValidationError, match="past"):
        validate_field("appointment_date", yesterday)


def test_preferred_time_is_validated_and_normalized():
    assert validate_field("preferred_time", "2:15 PM") == "14:15"
    with pytest.raises(ValidationError):
        validate_field("preferred_time", "26:30")


def test_missing_medical_specialty_is_reported(complete_details):
    details = dict(complete_details)
    details["specialty"] = ""
    _, errors = validate_appointment(details)
    assert "specialty" in errors
