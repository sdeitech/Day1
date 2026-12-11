"""MOCK clinic appointment provider (dev/test only). Administrative booking data only."""
from __future__ import annotations

import hashlib
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo

from app.db import all_rows, tx
from app.integrations.contracts import ProviderRecord
from app.integrations.providers.mock.base import MockProviderBase

CLINIC_TZ = ZoneInfo("Asia/Kolkata")
MIN_CANCEL_NOTICE = timedelta(hours=2)

DOCTORS: list[dict[str, Any]] = [
    {"id": "d01", "name": "Dr. Ananya Rao", "specialty": "cardiology", "city": "Bengaluru", "clinic": "CareFirst Heart Centre, Indiranagar", "fee_minor": 80000, "days_off": [2]},
    {"id": "d10", "name": "Dr. Sanjay Gupta", "specialty": "cardiology", "city": "Bengaluru", "clinic": "CareFirst Clinic, Whitefield", "fee_minor": 70000, "days_off": [4]},
    {"id": "d02", "name": "Dr. Vikram Shah", "specialty": "cardiology", "city": "Mumbai", "clinic": "CareFirst Clinic, Andheri", "fee_minor": 90000, "days_off": []},
    {"id": "d13", "name": "Dr. Lakshmi Prasad", "specialty": "cardiology", "city": "Hyderabad", "clinic": "CareFirst Clinic, Banjara Hills", "fee_minor": 75000, "days_off": []},
    {"id": "d03", "name": "Dr. Meera Iyer", "specialty": "dermatology", "city": "Bengaluru", "clinic": "CareFirst Skin Clinic, Koramangala", "fee_minor": 60000, "days_off": [5]},
    {"id": "d04", "name": "Dr. Arjun Reddy", "specialty": "dermatology", "city": "Hyderabad", "clinic": "CareFirst Clinic, Jubilee Hills", "fee_minor": 55000, "days_off": []},
    {"id": "d12", "name": "Dr. Karthik Subramanian", "specialty": "dermatology", "city": "Chennai", "clinic": "CareFirst Clinic, T Nagar", "fee_minor": 50000, "days_off": []},
    {"id": "d05", "name": "Dr. Kavya Nair", "specialty": "pediatrics", "city": "Bengaluru", "clinic": "CareFirst Children's Clinic, HSR Layout", "fee_minor": 60000, "days_off": []},
    {"id": "d06", "name": "Dr. Rohan Mehta", "specialty": "orthopedics", "city": "Mumbai", "clinic": "CareFirst Bone & Joint, Bandra", "fee_minor": 85000, "days_off": []},
    {"id": "d14", "name": "Dr. Imran Khan", "specialty": "orthopedics", "city": "Bengaluru", "clinic": "CareFirst Clinic, Jayanagar", "fee_minor": 80000, "days_off": []},
    {"id": "d07", "name": "Dr. Sneha Kulkarni", "specialty": "general_medicine", "city": "Pune", "clinic": "CareFirst Clinic, Kothrud", "fee_minor": 40000, "days_off": []},
    {"id": "d11", "name": "Dr. Neha Joshi", "specialty": "general_medicine", "city": "Bengaluru", "clinic": "CareFirst Clinic, Malleshwaram", "fee_minor": 40000, "days_off": []},
    {"id": "d08", "name": "Dr. Farhan Ali", "specialty": "ent", "city": "Hyderabad", "clinic": "CareFirst ENT, Secunderabad", "fee_minor": 50000, "days_off": []},
    {"id": "d09", "name": "Dr. Priya Menon", "specialty": "gynecology", "city": "Chennai", "clinic": "CareFirst Women's Clinic, Adyar", "fee_minor": 70000, "days_off": []},
]

SLOT_TIMES = [time(h, m) for h, m in [(9, 0), (9, 30), (10, 0), (10, 30), (11, 0), (11, 30), (12, 0), (12, 30),
                                      (16, 0), (16, 30), (17, 0), (17, 30), (18, 0), (18, 30)]]


class MockClinicAdapter(MockProviderBase):
    domain = "doctor"
    ref_prefix = "APT"
    initial_status = "BOOKED"
    unavailable_code = "SLOT_TAKEN"

    def __init__(self, provider_key: str, display_name: str, doctors: list[dict[str, Any]]):
        self.provider_key = provider_key
        self.display_name = display_name
        self.doctors = doctors

    # --- domain-specific read API ---------------------------------------------
    def specialties(self) -> list[str]:
        return sorted({d["specialty"] for d in self.doctors})

    def cities(self) -> list[str]:
        return sorted({d["city"] for d in self.doctors})

    def search_doctors(self, specialty: str | None, city: str | None, name: str | None = None) -> list[dict[str, Any]]:
        out = []
        for d in self.doctors:
            if specialty and d["specialty"] != specialty:
                continue
            if city and d["city"] != city:
                continue
            if name and name.lower().replace("dr.", "").strip() not in d["name"].lower():
                continue
            out.append(d)
        return out

    def doctor(self, doctor_id: str) -> dict[str, Any] | None:
        return next((d for d in self.doctors if d["id"] == doctor_id), None)

    async def _booked_slots(self, doctor_id: str, exclude_reference: str | None = None) -> set[str]:
        async with tx() as c:
            rows = await all_rows(c, """SELECT provider_reference, details->>'slot_start_utc' AS s
                                        FROM mock_providers.records
                                        WHERE provider_key=%(p)s AND status <> 'CANCELLED'
                                          AND details->>'doctor_id' = %(d)s""",
                                  {"p": self.provider_key, "d": doctor_id})
        return {r["s"] for r in rows if r["provider_reference"] != exclude_reference}

    async def get_slots(self, doctor_id: str, day: date, now_utc: datetime) -> list[datetime]:
        doc = self.doctor(doctor_id)
        if doc is None or day.weekday() == 6 or day.weekday() in doc["days_off"]:
            return []
        booked = await self._booked_slots(doctor_id)
        slots = []
        for t in SLOT_TIMES:
            start = datetime.combine(day, t, CLINIC_TZ).astimezone(timezone.utc)
            if start <= now_utc + timedelta(minutes=30):
                continue
            # Deterministic "other patients" so availability looks realistic.
            h = int(hashlib.sha256(f"{doctor_id}{start.isoformat()}".encode()).hexdigest(), 16)
            if h % 3 == 0:
                continue
            if start.isoformat() in booked:
                continue
            slots.append(start)
        return slots

    async def slot_is_free(self, doctor_id: str, slot_start_utc: str, exclude_reference: str | None = None) -> bool:
        start = datetime.fromisoformat(slot_start_utc)
        day = start.astimezone(CLINIC_TZ).date()
        if start <= datetime.now(timezone.utc):
            return False
        doc = self.doctor(doctor_id)
        if doc is None or day.weekday() == 6 or day.weekday() in doc["days_off"]:
            return False
        return slot_start_utc not in await self._booked_slots(doctor_id, exclude_reference)

    # --- hooks ----------------------------------------------------------------
    async def check_create(self, details: dict[str, Any]) -> str | None:
        if not await self.slot_is_free(details["doctor_id"], details["slot_start_utc"]):
            return "SLOT_TAKEN"
        return None

    async def check_change(self, record: ProviderRecord, operation: str, new_details: dict[str, Any]) -> str | None:
        if record.status == "CANCELLED":
            return "ALREADY_CANCELLED"
        start = datetime.fromisoformat(record.details["slot_start_utc"])
        if start - datetime.now(timezone.utc) < MIN_CANCEL_NOTICE:
            return "TOO_LATE_TO_CHANGE"
        if operation == "RESCHEDULE" and not await self.slot_is_free(
                new_details["doctor_id"], new_details["slot_start_utc"], exclude_reference=record.provider_reference):
            return "SLOT_TAKEN"
        return None

    def tamper(self, details: dict[str, Any]) -> dict[str, Any]:
        start = datetime.fromisoformat(details["slot_start_utc"]) + timedelta(minutes=30)
        return {**details, "slot_start_utc": start.isoformat()}


clinic_a = MockClinicAdapter("mock_clinic_a", "CareFirst Clinics (TEST provider)", DOCTORS)
