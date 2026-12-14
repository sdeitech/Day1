"""Clinic and doctor appointments. SANDBOX: test availability, no real appointment is made.

Only the minimum patient data needed to book (the name) is collected."""
from __future__ import annotations

from .base_integration import SandboxBookingStore, stable_number

_DOCTORS = ["Dr. A. Sharma", "Dr. R. Kaur", "Dr. M. Iyer", "Dr. S. Gupta"]
_CLINICS = ["City Clinic", "Care Clinic", "Sunrise Clinic", "Metro Clinic"]


class SandboxClinicProvider:
    provider_name = "sandbox-clinics"

    def __init__(self) -> None:
        self.bookings = SandboxBookingStore()

    def search(self, city: str, specialty: str, date: str) -> list[dict]:
        options = []
        for i, doctor in enumerate(_DOCTORS):
            n = stable_number(city, specialty, doctor, date)
            if n % 4 == 0:  # fully booked that day
                continue
            slots = sorted({f"{9 + (n >> k) % 8:02d}:{'00' if (n >> k) % 2 else '30'}" for k in (1, 4)})
            options.append({"option_id": f"d{i + 1}", "doctor": doctor, "specialty": specialty.title(),
                            "clinic": f"{_CLINICS[i]}, {city.title()}", "available_times": slots})
        return options

    def book(self, idempotency_key: str, option: dict, date: str, patient_name: str, time: str | None = None) -> dict:
        slot = time if time in option["available_times"] else option["available_times"][0]
        return self.bookings.create(idempotency_key, {"type": "clinic", "doctor": option["doctor"], "clinic": option["clinic"],
                                                      "specialty": option["specialty"], "date": date, "time": slot,
                                                      "patient_name": patient_name})

    def verify(self, confirmation_id: str) -> dict:
        return self.bookings.get(confirmation_id)
