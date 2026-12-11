import pytest

from clinic_agent.services import BookingError, normalize_phone


def test_phone_normalization():
    assert normalize_phone("+91 98765-43210") == "+919876543210"
    with pytest.raises(BookingError):
        normalize_phone("12ab")


def test_slots_respect_hours_and_notice(service):
    res = service.find_available_slots(doctor_id=1, date_from="2027-01-04", date_to="2027-01-04")
    times = [s["start_time"] for s in res["slots"]]
    # Dr 1 works 09:00-13:00 Monday; now is 08:00 with 60 min notice -> first slot 09:00
    assert times[0] == "2027-01-04 09:00"
    assert times[-1] == "2027-01-04 12:30"
    assert len(times) == 8


def test_no_slots_on_non_working_day(service):
    res = service.find_available_slots(doctor_id=4, date_from="2027-01-05", date_to="2027-01-05")  # Tuesday
    assert res["slots"] == []


def test_unknown_specialty(service):
    with pytest.raises(BookingError, match="No doctors found"):
        service.find_available_slots(specialty="Astrology")


def test_book_and_double_booking_blocked(service, patient_id):
    b = service.prepare_booking(patient_id, 1, "2027-01-04 10:00", "Fever for two days")
    appt = service.commit_booking(b)
    assert appt > 0
    other = service.register_patient(service.validate_registration("Ravi Das", "9123456780", "1985-01-01", None))
    with pytest.raises(BookingError, match="already booked"):
        service.prepare_booking(other, 1, "2027-01-04 10:00", "Checkup")
    # Race condition guard at DB level
    b2 = dict(b, patient_id=other)
    with pytest.raises(BookingError, match="just taken"):
        service.commit_booking(b2)
    slots = service.find_available_slots(doctor_id=1, date_from="2027-01-04", date_to="2027-01-04")["slots"]
    assert "2027-01-04 10:00" not in [s["start_time"] for s in slots]


@pytest.mark.parametrize("when, msg", [
    ("2027-01-04 08:30", "in advance"),          # too soon
    ("2027-01-04 14:00", "working hours"),       # outside hours
    ("2027-01-04 10:15", "boundaries"),          # misaligned
    ("2027-06-01 10:00", "days ahead"),          # beyond horizon
    ("04/01/2027 10am", "Invalid date"),         # bad format
])
def test_booking_rules(service, patient_id, when, msg):
    with pytest.raises(BookingError, match=msg):
        service.prepare_booking(patient_id, 1, when, "Checkup")


def test_doctor_time_off(service, patient_id):
    service.conn.execute("INSERT INTO doctor_time_off (doctor_id, date) VALUES (1, '2027-01-05')")
    with pytest.raises(BookingError, match="not available"):
        service.prepare_booking(patient_id, 1, "2027-01-05 10:00", "Checkup")


def test_max_active_appointments(service, patient_id):
    for t in ("09:00", "09:30", "10:00"):
        service.commit_booking(service.prepare_booking(patient_id, 1, f"2027-01-04 {t}", "Checkup"))
    with pytest.raises(BookingError, match="at most"):
        service.prepare_booking(patient_id, 1, "2027-01-04 11:00", "Checkup")


def test_cancel_and_ownership(service, patient_id):
    appt = service.commit_booking(service.prepare_booking(patient_id, 1, "2027-01-04 10:00", "Checkup"))
    other = service.register_patient(service.validate_registration("Ravi Das", "9123456780", "1985-01-01", None))
    with pytest.raises(BookingError, match="No active appointment"):
        service.prepare_cancel(other, appt)
    service.commit_cancel(patient_id, appt)
    assert service.list_appointments(patient_id) == []
    # slot is free again
    service.prepare_booking(other, 1, "2027-01-04 10:00", "Checkup")


def test_reschedule(service, patient_id):
    appt = service.commit_booking(service.prepare_booking(patient_id, 1, "2027-01-04 10:00", "Checkup"))
    plan = service.prepare_reschedule(patient_id, appt, "2027-01-05 11:00")
    service.commit_reschedule(patient_id, plan)
    assert service.list_appointments(patient_id)[0]["start_time"] == "2027-01-05 11:00"


def test_registration_validation(service, patient_id):
    with pytest.raises(BookingError, match="already registered"):
        service.validate_registration("Someone Else", "+919876543210", "2000-01-01", None)
    with pytest.raises(BookingError, match="date of birth"):
        service.validate_registration("Baby Future", "9000000001", "2030-01-01", None)
    with pytest.raises(BookingError, match="email"):
        service.validate_registration("Neha Gupta", "9000000002", "2000-01-01", "not-an-email")


def test_verify_patient(service, patient_id):
    assert service.verify_patient("+91 98765 43210", "1990-05-17")["id"] == patient_id
    assert service.verify_patient("+91 98765 43210", "1990-05-18") is None
