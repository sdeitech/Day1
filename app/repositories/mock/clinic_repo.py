"""In-memory mock implementation of ClinicRepository."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from app.core.exceptions import GuardrailViolationError, ToolExecutionError, ValidationError
from app.repositories.interfaces import ClinicRepository


def _slot_period(slot: str) -> str:
    hour = int(slot.split(":")[0])
    if hour < 12:
        return "morning"
    if hour < 17:
        return "afternoon"
    return "evening"


class MockClinicRepository(ClinicRepository):
    """Mock clinic data store with deterministic booking, duplicate protection, and ownership checks."""

    def __init__(self) -> None:
        self.doctors: list[dict[str, Any]] = [
            {
                "doctor_id": "DOC-101",
                "name": "Dr. Priya Sharma",
                "specialization": "dermatology",
                "clinic_room": "Wing B - 204",
                "consultation_fee": 800,
                "unavailable_dates": [],
                "base_slots": ["09:30", "11:00", "14:00", "15:30", "18:00"],
            },
            {
                "doctor_id": "DOC-102",
                "name": "Dr. Vikram Nair",
                "specialization": "dermatology",
                "clinic_room": "Wing B - 209",
                "consultation_fee": 900,
                "unavailable_dates": [],
                "base_slots": ["10:00", "14:30", "16:00"],
            },
            {
                "doctor_id": "DOC-201",
                "name": "Dr. Kavita Rao",
                "specialization": "cardiology",
                "clinic_room": "Heart Center - 102",
                "consultation_fee": 1200,
                "unavailable_dates": [],
                "base_slots": ["09:00", "11:30", "15:00"],
            },
            {
                "doctor_id": "DOC-301",
                "name": "Dr. Arjun Mehta",
                "specialization": "general medicine",
                "clinic_room": "OPD - 105",
                "consultation_fee": 600,
                "unavailable_dates": [],
                "base_slots": ["09:00", "10:30", "14:00", "17:30"],
            },
        ]
        self.appointments: dict[str, dict[str, Any]] = {}
        self.idempotency_index: dict[str, str] = {}

    def find_doctors(self, specialization: str) -> list[dict[str, Any]]:
        spec_norm = specialization.strip().lower()
        return [
            {
                "doctor_id": d["doctor_id"],
                "name": d["name"],
                "specialization": d["specialization"],
                "clinic_room": d["clinic_room"],
                "consultation_fee": d["consultation_fee"],
            }
            for d in self.doctors
            if spec_norm in d["specialization"] or d["specialization"] in spec_norm
        ]

    def _get_doctor(self, doctor_id: str) -> dict[str, Any]:
        for d in self.doctors:
            if d["doctor_id"] == doctor_id:
                return d
        raise ValidationError(f"Doctor '{doctor_id}' not found.")

    def check_doctor_availability(self, doctor_id: str, date_str: str) -> dict[str, Any]:
        doc = self._get_doctor(doctor_id)
        try:
            parsed = date.fromisoformat(date_str)
        except ValueError as exc:
            raise ValidationError(f"Invalid ISO date '{date_str}'.") from exc
        if date_str in doc.get("unavailable_dates", []) or parsed.weekday() == 6:
            return {"doctor_id": doctor_id, "date": date_str, "available": False, "reason": "Doctor unavailable on selected date."}
        slots = self.get_available_slots(doctor_id, date_str)
        return {"doctor_id": doctor_id, "date": date_str, "available": len(slots) > 0, "open_slot_count": len(slots)}

    def get_available_slots(self, doctor_id: str, date_str: str, time_preference: str | None = None) -> list[str]:
        doc = self._get_doctor(doctor_id)
        if date_str in doc.get("unavailable_dates", []):
            return []
        try:
            if date.fromisoformat(date_str).weekday() == 6:
                return []
        except ValueError as exc:
            raise ValidationError(f"Invalid ISO date '{date_str}'.") from exc

        booked = {
            appt["slot"]
            for appt in self.appointments.values()
            if appt["doctor_id"] == doctor_id and appt["date"] == date_str and appt["status"] == "confirmed"
        }
        open_slots = [s for s in doc["base_slots"] if s not in booked]
        if time_preference:
            pref = time_preference.strip().lower()
            if pref in {"morning", "afternoon", "evening"}:
                open_slots = [s for s in open_slots if _slot_period(s) == pref]
        return open_slots

    def find_appointment_by_idempotency(self, idempotency_key: str) -> dict[str, Any] | None:
        appt_id = self.idempotency_index.get(idempotency_key)
        return dict(self.appointments[appt_id]) if appt_id and appt_id in self.appointments else None

    def book_appointment(
        self,
        *,
        user_id: str,
        patient_name: str,
        contact: str,
        doctor_id: str,
        date_str: str,
        slot: str,
        appointment_type: str,
        idempotency_key: str,
    ) -> dict[str, Any]:
        existing = self.find_appointment_by_idempotency(idempotency_key)
        if existing:
            return existing

        doc = self._get_doctor(doctor_id)
        open_slots = self.get_available_slots(doctor_id, date_str)
        if slot not in open_slots:
            raise ToolExecutionError(f"Slot {slot} on {date_str} is not available for {doc['name']}.", retryable=False)

        for appt in self.appointments.values():
            if (
                appt["status"] == "confirmed"
                and appt["user_id"] == user_id
                and appt["doctor_id"] == doctor_id
                and appt["date"] == date_str
                and appt["slot"] == slot
            ):
                raise ToolExecutionError("Duplicate appointment detected for this patient and slot.", retryable=False)

        appt_id = f"APT-{uuid.uuid4().hex[:8].upper()}"
        record = {
            "appointment_id": appt_id,
            "user_id": user_id,
            "patient_name": patient_name,
            "contact": contact,
            "doctor_id": doctor_id,
            "doctor_name": doc["name"],
            "specialization": doc["specialization"],
            "date": date_str,
            "slot": slot,
            "appointment_type": appointment_type,
            "clinic_room": doc["clinic_room"],
            "status": "confirmed",
            "idempotency_key": idempotency_key,
        }
        self.appointments[appt_id] = record
        self.idempotency_index[idempotency_key] = appt_id
        return dict(record)

    def get_appointment(self, appointment_id: str) -> dict[str, Any] | None:
        appt = self.appointments.get(appointment_id)
        return dict(appt) if appt else None

    def cancel_appointment(self, appointment_id: str, user_id: str) -> dict[str, Any]:
        appt = self.appointments.get(appointment_id)
        if not appt:
            raise ValidationError(f"Appointment '{appointment_id}' not found.")
        if appt["user_id"] != user_id:
            raise GuardrailViolationError("Unauthorized: cannot cancel another patient's appointment.")
        appt["status"] = "cancelled"
        return dict(appt)

    def reschedule_appointment(self, appointment_id: str, user_id: str, new_date: str, new_slot: str) -> dict[str, Any]:
        appt = self.appointments.get(appointment_id)
        if not appt:
            raise ValidationError(f"Appointment '{appointment_id}' not found.")
        if appt["user_id"] != user_id:
            raise GuardrailViolationError("Unauthorized: cannot reschedule another patient's appointment.")
        if appt["status"] != "confirmed":
            raise ToolExecutionError("Only confirmed appointments can be rescheduled.", retryable=False)
        open_slots = self.get_available_slots(appt["doctor_id"], new_date)
        if new_slot not in open_slots:
            raise ToolExecutionError(f"Slot {new_slot} on {new_date} is unavailable.", retryable=False)
        appt["date"] = new_date
        appt["slot"] = new_slot
        return dict(appt)
