import re
from datetime import date


class ValidationError(ValueError):
    """Raised when a patient-provided appointment field is invalid."""


REQUIRED_FIELDS = {
    "patient_name": "What is your full name?",
    "phone": "What is your phone number?",
    "location": "Which city or location?",
    "specialty": "Which doctor or medical specialty do you need?",
    "appointment_date": "What date would you prefer? (YYYY-MM-DD)",
    "preferred_time": "What time would you prefer?",
}

FIELD_LABELS = {
    "patient_name": "Patient Name",
    "phone": "Phone Number",
    "location": "Location",
    "specialty": "Medical Specialty",
    "appointment_date": "Appointment Date",
    "preferred_time": "Preferred Time",
}


def validate_field(field, value, today=None):
    if field not in REQUIRED_FIELDS:
        raise ValidationError("Unknown appointment field.")

    value = str(value).strip()
    if not value:
        raise ValidationError(REQUIRED_FIELDS[field])

    if field == "patient_name":
        if len(value) > 120:
            raise ValidationError("Please enter a name under 120 characters.")
        if not any(character.isalpha() for character in value) or any(
            character.isdigit() for character in value
        ):
            raise ValidationError("Please enter a valid name using letters.")
    elif field == "phone":
        digits = re.sub(r"\D", "", value)
        if not re.fullmatch(r"\+?[\d\s().-]+", value) or not 7 <= len(digits) <= 15:
            raise ValidationError(
                "Please enter a valid phone number with 7 to 15 digits."
            )
    elif field == "appointment_date":
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValidationError("Please use YYYY-MM-DD for the appointment date.")
        try:
            appointment_date = date.fromisoformat(value)
        except ValueError as exc:
            raise ValidationError("That date is not valid. Please use YYYY-MM-DD.") from exc
        if appointment_date < (today or date.today()):
            raise ValidationError("Appointments cannot be booked for a past date.")
    elif field == "preferred_time":
        match = re.fullmatch(
            r"\s*(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\s*",
            value,
            flags=re.IGNORECASE,
        )
        if not match:
            raise ValidationError("Please enter a time such as 09:30 or 2:00 PM.")
        hour = int(match.group(1))
        minute = int(match.group(2) or "00")
        meridiem = (match.group(3) or "").lower()
        if meridiem:
            if not 1 <= hour <= 12:
                raise ValidationError("Please enter a valid time such as 2:00 PM.")
            hour = hour % 12 + (12 if meridiem == "pm" else 0)
        elif not 0 <= hour <= 23:
            raise ValidationError("Please enter a valid time using a 24-hour clock.")
        value = "{:02d}:{:02d}".format(hour, minute)
    elif field in ("location", "specialty"):
        if len(value) > 120:
            raise ValidationError("Please keep this answer under 120 characters.")

    return value


def validate_appointment(fields, today=None):
    result = {}
    errors = {}
    for field in REQUIRED_FIELDS:
        try:
            result[field] = validate_field(field, fields.get(field, ""), today=today)
        except ValidationError as exc:
            errors[field] = str(exc)
    return result, errors


def format_summary(fields):
    return {
        FIELD_LABELS[field]: fields[field]
        for field in REQUIRED_FIELDS
        if fields.get(field)
    }
