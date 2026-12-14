"""Appointment storage and scheduling operations."""

import json
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Dict, List, Optional

from clinic_data import DOCTORS


@dataclass
class Appointment:
    appointment_id: str
    patient_name: str
    doctor_id: str
    day: str
    slot: str
    status: str = "booked"  # booked | cancelled


class AppointmentStore:
    """Manages booking, rescheduling, and cancelling appointments."""

    def __init__(self, storage_path: Optional[Path] = None) -> None:
        self.storage_path = storage_path
        self._appointments: Dict[str, Appointment] = {}
        if self.storage_path and self.storage_path.exists():
            self._load()

    def _load(self) -> None:
        if not self.storage_path:
            return
        raw = json.loads(self.storage_path.read_text(encoding="utf-8"))
        for item in raw:
            appt = Appointment(**item)
            self._appointments[appt.appointment_id] = appt

    def _save(self) -> None:
        if not self.storage_path:
            return
        data = [asdict(a) for a in self._appointments.values()]
        self.storage_path.write_text(json.dumps(data, indent=2), encoding="utf-8")

    def is_slot_available(self, doctor_id: str, day: str, slot: str) -> bool:
        doctor = DOCTORS.get(doctor_id)
        if not doctor:
            return False
        if day not in doctor.available_days or slot not in doctor.slots:
            return False
        for appt in self._appointments.values():
            if (
                appt.status == "booked"
                and appt.doctor_id == doctor_id
                and appt.day == day
                and appt.slot == slot
            ):
                return False
        return True

    def get_available_slots(self, doctor_id: str, day: str) -> List[str]:
        doctor = DOCTORS.get(doctor_id)
        if not doctor or day not in doctor.available_days:
            return []
        return [s for s in doctor.slots if self.is_slot_available(doctor_id, day, s)]

    def book(
        self, patient_name: str, doctor_id: str, day: str, slot: str
    ) -> Appointment:
        if doctor_id not in DOCTORS:
            raise ValueError(f"Unknown doctor: {doctor_id}")
        doctor = DOCTORS[doctor_id]
        if day not in doctor.available_days:
            raise ValueError(
                f"{doctor.name} is not available on {day}. "
                f"Available days: {', '.join(doctor.available_days)}."
            )
        if slot not in doctor.slots:
            raise ValueError(
                f"Invalid slot '{slot}' for {doctor.name}. "
                f"Valid slots: {', '.join(doctor.slots)}."
            )
        if not self.is_slot_available(doctor_id, day, slot):
            raise ValueError(
                f"Slot {slot} on {day} with {doctor.name} is already booked."
            )

        appt_id = uuid.uuid4().hex[:6].upper()
        appt = Appointment(
            appointment_id=appt_id,
            patient_name=patient_name.strip(),
            doctor_id=doctor_id,
            day=day,
            slot=slot,
        )
        self._appointments[appt_id] = appt
        self._save()
        return appt

    def reschedule(
        self, appointment_id: str, new_day: str, new_slot: str
    ) -> Appointment:
        appt = self._appointments.get(appointment_id.upper())
        if not appt or appt.status != "booked":
            raise ValueError(f"Active appointment '{appointment_id}' not found.")

        doctor = DOCTORS[appt.doctor_id]
        if new_day not in doctor.available_days:
            raise ValueError(
                f"{doctor.name} is not available on {new_day}. "
                f"Available days: {', '.join(doctor.available_days)}."
            )
        if new_slot not in doctor.slots:
            raise ValueError(
                f"Invalid slot '{new_slot}' for {doctor.name}. "
                f"Valid slots: {', '.join(doctor.slots)}."
            )
        if not self.is_slot_available(appt.doctor_id, new_day, new_slot):
            raise ValueError(
                f"Slot {new_slot} on {new_day} with {doctor.name} is already booked."
            )

        appt.day = new_day
        appt.slot = new_slot
        self._save()
        return appt

    def cancel(self, appointment_id: str) -> Appointment:
        appt = self._appointments.get(appointment_id.upper())
        if not appt or appt.status != "booked":
            raise ValueError(f"Active appointment '{appointment_id}' not found.")
        appt.status = "cancelled"
        self._save()
        return appt

    def get(self, appointment_id: str) -> Optional[Appointment]:
        return self._appointments.get(appointment_id.upper())

    def list_active(self) -> List[Appointment]:
        return [a for a in self._appointments.values() if a.status == "booked"]
