"""In-memory mock of a clinic search + scheduling API."""

from __future__ import annotations

import hashlib
import threading
import uuid
from datetime import date, datetime, timedelta
from typing import Any

from . import mock_data
from ..storage import NullStore
from .base import ServiceError
from .util import Clock, FailureInjector, haversine_km, parse_date, with_failures

SLOT_MINUTES = 30
MIN_LEAD_TIME = timedelta(hours=1)        # can't book a slot starting within the hour
FREE_CANCEL_WINDOW = timedelta(hours=4)   # cancelling later than this may incur a fee
PRE_BOOKED_PERCENT = 35                   # share of slots already taken by "other patients"
TIME_OF_DAY = {"morning": (0, 12), "afternoon": (12, 17), "evening": (17, 24)}


def normalize_specialization(value: str | None) -> str | None:
    if not value:
        return None
    v = value.strip().lower()
    return mock_data.SPECIALIZATION_ALIASES.get(v, v)


class MockClinicProvider:
    def __init__(self, clock: Clock, failures: FailureInjector | None = None, store: Any = None):
        self.clock = clock
        self.store = store or NullStore()
        self.failures = failures or FailureInjector(0)
        self._clinics = {c["clinic_id"]: c for c in mock_data.CLINICS}
        self._doctors = {d["doctor_id"]: d for d in mock_data.DOCTORS}
        self._appointments: dict[str, dict[str, Any]] = {r["id"]: r["data"] for r in self.store.all("appointment")}
        self._lock = threading.RLock()

    # ------------------------------------------------------------------ helpers
    def _doctor(self, doctor_id: str) -> dict[str, Any]:
        doc = self._doctors.get(doctor_id)
        if not doc:
            raise ServiceError(f"Doctor '{doctor_id}' not found.", code="not_found")
        return doc

    def _public_doctor(self, doc: dict[str, Any], lat: float | None = None, lng: float | None = None) -> dict[str, Any]:
        clinic = self._clinics[doc["clinic_id"]]
        out = {k: v for k, v in doc.items() if k not in ("working_days", "sessions")}
        out["consultation_fee_inr"] = out.pop("fee")
        out["clinic"] = {"clinic_id": clinic["clinic_id"], "name": clinic["name"], "address": clinic["address"]}
        if lat is not None and lng is not None:
            out["distance_km"] = haversine_km(lat, lng, clinic["lat"], clinic["lng"])
        return out

    def _booked_slot_ids(self) -> set[str]:
        return {a["slot_id"] for a in self._appointments.values() if a["status"] == "booked"}

    @staticmethod
    def _slot_id(doctor_id: str, dt: datetime) -> str:
        return f"{doctor_id}-{dt:%Y%m%d-%H%M}"

    def _parse_slot_id(self, slot_id: str) -> tuple[dict[str, Any], datetime]:
        try:
            doctor_id, ymd, hm = slot_id.rsplit("-", 2)
            naive = datetime.strptime(f"{ymd}{hm}", "%Y%m%d%H%M")
        except ValueError:
            raise ServiceError(f"Malformed slot id '{slot_id}'.", code="invalid_argument")
        return self._doctor(doctor_id), naive.replace(tzinfo=self.clock.tz)

    @staticmethod
    def _pre_booked(slot_id: str) -> bool:
        digest = hashlib.md5(slot_id.encode()).hexdigest()
        return int(digest[:4], 16) % 100 < PRE_BOOKED_PERCENT

    def _free_slots(self, doc: dict[str, Any], day: date) -> list[datetime]:
        clinic = self._clinics[doc["clinic_id"]]
        if day.weekday() not in doc["working_days"] or day.weekday() not in clinic["open_days"]:
            return []
        earliest = self.clock.now() + MIN_LEAD_TIME
        booked = self._booked_slot_ids()
        slots: list[datetime] = []
        for start, end in doc["sessions"]:
            cur = datetime.combine(day, datetime.strptime(start, "%H:%M").time(), tzinfo=self.clock.tz)
            stop = datetime.combine(day, datetime.strptime(end, "%H:%M").time(), tzinfo=self.clock.tz)
            while cur + timedelta(minutes=SLOT_MINUTES) <= stop:
                sid = self._slot_id(doc["doctor_id"], cur)
                if cur >= earliest and sid not in booked and not self._pre_booked(sid):
                    slots.append(cur)
                cur += timedelta(minutes=SLOT_MINUTES)
        return slots

    def _slot_view(self, doc: dict[str, Any], dt: datetime) -> dict[str, Any]:
        return {
            "slot_id": self._slot_id(doc["doctor_id"], dt),
            "start": dt.isoformat(),
            "end": (dt + timedelta(minutes=SLOT_MINUTES)).isoformat(),
            "display": f"{dt:%a %d %b, %I:%M %p}",
        }

    def _next_available(self, doc: dict[str, Any], days: int = 7) -> dict[str, Any] | None:
        today = self.clock.today()
        for i in range(days):
            slots = self._free_slots(doc, today + timedelta(days=i))
            if slots:
                return self._slot_view(doc, slots[0])
        return None

    def _appointment_view(self, appt: dict[str, Any]) -> dict[str, Any]:
        doc = self._doctors[appt["doctor_id"]]
        clinic = self._clinics[doc["clinic_id"]]
        return {
            "appointment_id": appt["appointment_id"],
            "status": appt["status"],
            "doctor": {"doctor_id": doc["doctor_id"], "name": doc["name"], "specialization": doc["specialization"]},
            "clinic": {"name": clinic["name"], "address": clinic["address"], "phone": clinic["phone"]},
            "start": appt["start"],
            "end": appt["end"],
            "display_time": datetime.fromisoformat(appt["start"]).strftime("%A %d %B %Y, %I:%M %p"),
            "patient": appt["patient"],
            "reason": appt.get("reason"),
            "consultation_fee_inr": doc["fee"],
            "confirmation_code": appt["confirmation_code"],
            "history": appt["history"],
            "instructions": "Please arrive 10 minutes early with a photo ID and any previous reports.",
        }

    def describe_slot(self, slot_id: str) -> str:
        """Readable text for an approval card, e.g. 'Dr. Vikram Shetty (Dermatology), SkinCare ..., Sat 12 Dec, 10:30 AM'."""
        doc, dt = self._parse_slot_id(slot_id)
        clinic = self._clinics[doc["clinic_id"]]
        return (f"{doc['name']} ({doc['specialization'].title()}) at {clinic['name']}, "
                f"{dt.strftime('%A %d %b %Y, %I:%M %p')} - fee \u20b9{doc['fee']:,}")

    # ------------------------------------------------------------------ API
    @with_failures("search_clinics")
    def search_clinics(self, lat, lng, radius_km=10.0, specialization=None, open_on=None):
        spec = normalize_specialization(specialization)
        weekday = parse_date(open_on, "open_on").weekday() if open_on else None
        results = []
        for c in self._clinics.values():
            dist = haversine_km(lat, lng, c["lat"], c["lng"])
            if dist > radius_km:
                continue
            if spec and spec not in c["specializations"]:
                continue
            if weekday is not None and weekday not in c["open_days"]:
                continue
            results.append({
                "clinic_id": c["clinic_id"], "name": c["name"], "type": c["type"], "address": c["address"],
                "distance_km": dist, "rating": c["rating"], "hours": c["hours"], "phone": c["phone"],
                "specializations": c["specializations"],
            })
        return sorted(results, key=lambda r: (r["distance_km"], -r["rating"]))

    @with_failures("search_doctors")
    def search_doctors(self, specialization=None, clinic_id=None, lat=None, lng=None, radius_km=15.0,
                       name=None, language=None):
        spec = normalize_specialization(specialization)
        results = []
        for doc in self._doctors.values():
            if spec and doc["specialization"] != spec:
                continue
            if clinic_id and doc["clinic_id"] != clinic_id:
                continue
            if name and name.lower().replace("dr.", "").strip() not in doc["name"].lower():
                continue
            if language and language.lower() not in [l.lower() for l in doc["languages"]]:
                continue
            view = self._public_doctor(doc, lat, lng)
            if "distance_km" in view and view["distance_km"] > radius_km:
                continue
            view["next_available"] = self._next_available(doc)
            results.append(view)
        if lat is not None and lng is not None:
            results.sort(key=lambda r: (r["distance_km"], -r["rating"]))
        else:
            results.sort(key=lambda r: -r["rating"])
        return results

    @with_failures("get_doctor_availability")
    def get_doctor_availability(self, doctor_id, start_date=None, days=7):
        doc = self._doctor(doctor_id)
        start = parse_date(start_date, "start_date") if start_date else self.clock.today()
        days = max(1, min(int(days), 14))
        calendar = []
        for i in range(days):
            day = start + timedelta(days=i)
            slots = self._free_slots(doc, day)
            calendar.append({
                "date": day.isoformat(),
                "weekday": day.strftime("%A"),
                "working": day.weekday() in doc["working_days"],
                "free_slots": len(slots),
                "first_free": slots[0].strftime("%H:%M") if slots else None,
                "last_free": slots[-1].strftime("%H:%M") if slots else None,
            })
        return {"doctor": self._public_doctor(doc), "availability": calendar}

    @with_failures("get_available_slots")
    def get_available_slots(self, doctor_id, date, time_of_day=None):
        doc = self._doctor(doctor_id)
        day = parse_date(date)
        if day < self.clock.today():
            raise ServiceError("That date is in the past.", code="invalid_argument")
        slots = self._free_slots(doc, day)
        if time_of_day:
            lo, hi = TIME_OF_DAY.get(time_of_day.lower(), (0, 24))
            slots = [s for s in slots if lo <= s.hour < hi]
        return {
            "doctor_id": doctor_id,
            "doctor_name": doc["name"],
            "date": day.isoformat(),
            "slots": [self._slot_view(doc, s) for s in slots],
            "note": None if slots else "No free slots for this filter. Try another date or doctor.",
        }

    @with_failures("book_appointment")
    def book_appointment(self, user_id, doctor_id, slot_id, patient, reason=None):
        with self._lock:
            doc, dt = self._parse_slot_id(slot_id)
            if doc["doctor_id"] != doctor_id:
                raise ServiceError("slot_id does not belong to doctor_id.", code="invalid_argument")
            if not patient or not patient.get("name") or not patient.get("phone"):
                raise ServiceError("Patient name and phone are required.", code="missing_patient_details")

            # Idempotency: a retried booking for the same user/slot returns the original booking.
            for appt in self._appointments.values():
                if appt["slot_id"] == slot_id and appt["status"] == "booked":
                    if appt["user_id"] == user_id:
                        return {**self._appointment_view(appt), "duplicate_request": True}
                    raise ServiceError("Slot was just taken by another patient. Tell the user their chosen time is no longer available, then offer or book another slot.", code="slot_unavailable")

            if dt not in self._free_slots(doc, dt.date()):
                raise ServiceError("Slot is no longer available. Tell the user, then fetch fresh slots and offer or book another.",
                                   code="slot_unavailable")

            appt_id = f"APT-{uuid.uuid4().hex[:8].upper()}"
            now = self.clock.now().isoformat()
            appt = {
                "appointment_id": appt_id, "user_id": user_id, "doctor_id": doctor_id, "slot_id": slot_id,
                "start": dt.isoformat(), "end": (dt + timedelta(minutes=SLOT_MINUTES)).isoformat(),
                "status": "booked", "patient": patient, "reason": reason,
                "confirmation_code": uuid.uuid4().hex[:6].upper(),
                "history": [{"at": now, "event": "booked"}],
            }
            self._appointments[appt_id] = appt
            self._save(appt)
            return self._appointment_view(appt)

    def _save(self, appt: dict[str, Any]) -> None:
        self.store.put("appointment", appt["appointment_id"], appt, appt["user_id"])

    def _own_appointment(self, user_id: str, appointment_id: str) -> dict[str, Any]:
        appt = self._appointments.get(appointment_id)
        if not appt or appt["user_id"] != user_id:
            raise ServiceError(f"Appointment '{appointment_id}' not found.", code="not_found")
        return appt

    @with_failures("reschedule_appointment")
    def reschedule_appointment(self, user_id, appointment_id, new_slot_id):
        with self._lock:
            appt = self._own_appointment(user_id, appointment_id)
            if appt["status"] != "booked":
                raise ServiceError(f"Appointment is {appt['status']} and cannot be rescheduled.",
                                   code="invalid_state")
            doc, dt = self._parse_slot_id(new_slot_id)
            if new_slot_id == appt["slot_id"]:
                return {**self._appointment_view(appt), "note": "Already booked in this slot."}
            if dt not in self._free_slots(doc, dt.date()):
                raise ServiceError("New slot is not available.", code="slot_unavailable")
            old_start = appt["start"]
            appt.update({
                "doctor_id": doc["doctor_id"], "slot_id": new_slot_id, "start": dt.isoformat(),
                "end": (dt + timedelta(minutes=SLOT_MINUTES)).isoformat(),
            })
            appt["history"].append({"at": self.clock.now().isoformat(), "event": "rescheduled",
                                    "from": old_start, "to": appt["start"]})
            self._save(appt)
            return self._appointment_view(appt)

    @with_failures("cancel_appointment")
    def cancel_appointment(self, user_id, appointment_id, reason=None):
        with self._lock:
            appt = self._own_appointment(user_id, appointment_id)
            if appt["status"] != "booked":
                raise ServiceError(f"Appointment is already {appt['status']}.", code="invalid_state")
            start = datetime.fromisoformat(appt["start"])
            now = self.clock.now()
            if start <= now:
                raise ServiceError("Past appointments cannot be cancelled.", code="invalid_state")
            late = start - now < FREE_CANCEL_WINDOW
            appt["status"] = "cancelled"
            appt["history"].append({"at": now.isoformat(), "event": "cancelled", "reason": reason})
            self._save(appt)
            view = self._appointment_view(appt)
            view["cancellation_fee_inr"] = 200 if late else 0
            return view

    @with_failures("get_appointment_details")
    def get_appointment_details(self, user_id, appointment_id=None, status=None):
        if appointment_id:
            return {"appointments": [self._appointment_view(self._own_appointment(user_id, appointment_id))]}
        now = self.clock.now()
        items = []
        for appt in self._appointments.values():
            if appt["user_id"] != user_id:
                continue
            start = datetime.fromisoformat(appt["start"])
            bucket = "cancelled" if appt["status"] == "cancelled" else ("upcoming" if start > now else "past")
            if status in (None, "all") or status == bucket:
                items.append(self._appointment_view(appt))
        items.sort(key=lambda a: a["start"])
        return {"appointments": items, "count": len(items)}
