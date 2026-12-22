"""Mock clinic appointment provider API."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from utils.errors import BusinessRuleError, NotFoundError

from ..models import Appointment, BookingStatus, Clinic, Doctor
from .common import (ensure_aware, hold_expiry, iso_local, money, new_reference, to_local,
                     validate_booking_window)
from .faults import faults

WEEKDAY_NAMES = {1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun"}


# ---- serializers --------------------------------------------------------------------
def doctor_to_dict(d: Doctor) -> dict:
    return {
        "doctor_id": d.id,
        "name": d.name,
        "specialty": d.specialty,
        "clinic": d.clinic.name,
        "clinic_id": d.clinic_id,
        "city": d.clinic.city,
        "works_on": [WEEKDAY_NAMES[w] for w in sorted(d.working_weekdays())],
        "hours": f"{d.day_start_hour:02d}:00-{d.day_end_hour:02d}:00",
        "consultation_fee": money(d.consultation_fee),
    }


def appointment_to_dict(a: Appointment) -> dict:
    return {
        "reference": a.reference,
        "type": "clinic_appointment",
        "status": a.status,
        "doctor": a.doctor.name,
        "doctor_id": a.doctor_id,
        "specialty": a.doctor.specialty,
        "clinic": a.doctor.clinic.name,
        "clinic_address": a.doctor.clinic.address,
        "start_time": iso_local(a.start_time),
        "end_time": iso_local(a.end_time),
        "patient_name": a.patient_name,
        "patient_phone": a.patient_phone,
        "patient_email": a.patient_email,
        "reason": a.reason,
        "consultation_fee": money(a.doctor.consultation_fee),
        "hold_expires_at": iso_local(a.hold_expires_at) if a.status == BookingStatus.HELD else None,
    }


# ---- internals ----------------------------------------------------------------------
def expire_stale_holds() -> None:
    Appointment.objects.filter(status=BookingStatus.HELD,
                               hold_expires_at__lt=timezone.now()).update(
        status=BookingStatus.EXPIRED)


def _get_doctor(doctor_id: int) -> Doctor:
    try:
        return Doctor.objects.select_related("clinic").get(pk=doctor_id)
    except Doctor.DoesNotExist:
        raise NotFoundError(f"No doctor with id {doctor_id}. Use search_clinics to find "
                            "valid doctor ids.") from None


def _all_slots(doctor: Doctor, day: date) -> list[datetime]:
    if day.isoweekday() not in doctor.working_weekdays():
        return []
    tz = timezone.get_current_timezone()
    cursor = datetime.combine(day, time(hour=doctor.day_start_hour)).replace(tzinfo=tz)
    end = datetime.combine(day, time(hour=doctor.day_end_hour)).replace(tzinfo=tz)
    step = timedelta(minutes=doctor.slot_minutes)
    slots = []
    while cursor + step <= end:
        slots.append(cursor)
        cursor += step
    return slots


def _taken_starts(doctor: Doctor, day: date) -> set[datetime]:
    tz = timezone.get_current_timezone()
    start = datetime.combine(day, time.min).replace(tzinfo=tz)
    qs = Appointment.objects.filter(
        doctor=doctor, start_time__gte=start, start_time__lt=start + timedelta(days=1),
    ).filter(Q(status=BookingStatus.CONFIRMED) |
             Q(status=BookingStatus.HELD, hold_expires_at__gte=timezone.now()))
    return {a.start_time for a in qs}


def _free_slots(doctor: Doctor, day: date) -> list[datetime]:
    now = timezone.now()
    taken = _taken_starts(doctor, day)
    return [s for s in _all_slots(doctor, day) if s > now and s not in taken]


# ---- public API -------------------------------------------------------------------------
def search_clinics(specialty: str | None = None, city: str | None = None) -> list[dict]:
    faults.check("search_clinics")
    clinics = Clinic.objects.prefetch_related("doctors")
    if city:
        clinics = clinics.filter(city__icontains=city.strip())
    results = []
    for clinic in clinics.order_by("name"):
        doctors = [d for d in clinic.doctors.all()
                   if not specialty or specialty.strip().lower() in d.specialty.lower()]
        if doctors:
            results.append({
                "clinic_id": clinic.id, "name": clinic.name, "city": clinic.city,
                "address": clinic.address, "phone": clinic.phone,
                "doctors": [doctor_to_dict(d) for d in doctors],
            })
    return results


def list_specialties() -> list[str]:
    return sorted(set(Doctor.objects.values_list("specialty", flat=True)))


def get_available_slots(doctor_id: int, day: date) -> dict:
    faults.check("get_available_slots")
    doctor = _get_doctor(doctor_id)
    validate_booking_window(day, what="Appointment")
    expire_stale_holds()
    result = {"doctor": doctor_to_dict(doctor), "date": day.isoformat(),
              "weekday": WEEKDAY_NAMES[day.isoweekday()]}
    if day.isoweekday() not in doctor.working_weekdays():
        result.update(available_slots=[],
                      note=f"{doctor.name} does not work on {WEEKDAY_NAMES[day.isoweekday()]}s.")
        return result
    slots = _free_slots(doctor, day)
    result["available_slots"] = [to_local(s).strftime("%H:%M") for s in slots]
    if not slots:
        result["note"] = "Fully booked on this date."
    return result


@transaction.atomic
def hold_appointment(*, doctor_id: int, start_time: datetime, patient_name: str,
                     patient_phone: str, reason: str, patient_email: str = "") -> dict:
    faults.check("hold_appointment")
    doctor = _get_doctor(doctor_id)
    Doctor.objects.select_for_update().filter(pk=doctor.pk).first()  # serialize per doctor
    start_time = ensure_aware(start_time)
    local = to_local(start_time)
    validate_booking_window(local.date(), what="Appointment")
    expire_stale_holds()

    if start_time not in set(_all_slots(doctor, local.date())):
        raise BusinessRuleError(
            f"{local:%Y-%m-%d %H:%M} is not a valid slot for {doctor.name} "
            f"(works {', '.join(WEEKDAY_NAMES[w] for w in sorted(doctor.working_weekdays()))}, "
            f"{doctor.day_start_hour:02d}:00-{doctor.day_end_hour:02d}:00, "
            f"{doctor.slot_minutes}-minute slots).")
    if start_time <= timezone.now():
        raise BusinessRuleError("That time has already passed.")
    if start_time in _taken_starts(doctor, local.date()):
        free = [to_local(s).strftime("%H:%M") for s in _free_slots(doctor, local.date())]
        raise BusinessRuleError(
            f"The {local:%H:%M} slot on {local:%Y-%m-%d} was just taken.",
            details={"available_slots_same_day": free})

    appt = Appointment.objects.create(
        reference=new_reference("APT"), doctor=doctor, start_time=start_time,
        end_time=start_time + timedelta(minutes=doctor.slot_minutes),
        patient_name=patient_name, patient_phone=patient_phone, patient_email=patient_email,
        reason=reason, status=BookingStatus.HELD, hold_expires_at=hold_expiry())
    return appointment_to_dict(appt)


def _get_appointment_row(reference: str, *, lock: bool = False) -> Appointment:
    qs = Appointment.objects.select_related("doctor__clinic")
    if lock:
        qs = qs.select_for_update()
    try:
        return qs.get(reference=reference.strip().upper())
    except Appointment.DoesNotExist:
        raise NotFoundError(f"No appointment with reference {reference}.") from None


@transaction.atomic
def confirm_appointment(reference: str) -> dict:
    faults.check("confirm_appointment")
    appt = _get_appointment_row(reference, lock=True)
    if appt.status == BookingStatus.CONFIRMED:
        return appointment_to_dict(appt)  # idempotent
    if appt.status != BookingStatus.HELD:
        raise BusinessRuleError(f"Appointment {appt.reference} is {appt.status}; it cannot be "
                                "confirmed. Prepare a new booking.")
    if appt.hold_expires_at and appt.hold_expires_at < timezone.now():
        appt.status = BookingStatus.EXPIRED
        appt.save(update_fields=["status"])
        raise BusinessRuleError(f"The hold on {appt.reference} expired before confirmation. "
                                "Check availability again and prepare a new booking.")
    appt.status = BookingStatus.CONFIRMED
    appt.confirmed_at = timezone.now()
    appt.hold_expires_at = None
    appt.save(update_fields=["status", "confirmed_at", "hold_expires_at"])
    return appointment_to_dict(appt)


@transaction.atomic
def cancel_appointment(reference: str) -> dict:
    faults.check("cancel_appointment")
    appt = _get_appointment_row(reference, lock=True)
    if appt.status in (BookingStatus.HELD, BookingStatus.CONFIRMED):
        appt.status = BookingStatus.CANCELLED
        appt.save(update_fields=["status"])
    return appointment_to_dict(appt)


def get_appointment(reference: str) -> dict:
    faults.check("get_appointment")
    return appointment_to_dict(_get_appointment_row(reference))
