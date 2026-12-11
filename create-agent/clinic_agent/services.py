"""Deterministic business logic for the clinic. No LLM code lives here.

Every rule that matters (working hours, notice period, booking horizon, double
booking, ownership of appointments) is enforced in this layer and in the
database, so the agent can only *request* actions; it can never bypass them.
"""

from __future__ import annotations

import re
import sqlite3
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any, Callable, Iterator

from .config import Settings

DATE_FMT = "%Y-%m-%d"
DT_FMT = "%Y-%m-%d %H:%M"

_PHONE_STRIP = re.compile(r"[\s\-().]")
_PHONE_VALID = re.compile(r"^\+?\d{8,15}$")
_NAME_VALID = re.compile(r"^[A-Za-z][A-Za-z .'\-]{1,99}$")
_EMAIL_VALID = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[A-Za-z]{2,}$")
_CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


class BookingError(Exception):
    """A business-rule violation. The message is safe to show to the patient."""


# --------------------------------------------------------------------------- validation helpers

def normalize_phone(raw: str) -> str:
    phone = _PHONE_STRIP.sub("", (raw or "").strip())
    if not _PHONE_VALID.match(phone):
        raise BookingError("Please provide a valid phone number (8-15 digits, optional leading +).")
    return phone


def parse_date(raw: str, label: str = "date") -> date:
    try:
        return datetime.strptime((raw or "").strip(), DATE_FMT).date()
    except ValueError:
        raise BookingError(f"Invalid {label}. Use the format YYYY-MM-DD.") from None


def parse_datetime(raw: str) -> datetime:
    try:
        return datetime.strptime((raw or "").strip(), DT_FMT)
    except ValueError:
        raise BookingError("Invalid date/time. Use the format YYYY-MM-DD HH:MM (24-hour clock).") from None


def clean_text(raw: str, label: str, min_len: int, max_len: int) -> str:
    text = _CONTROL_CHARS.sub("", (raw or "")).strip()
    if not (min_len <= len(text) <= max_len):
        raise BookingError(f"The {label} must be between {min_len} and {max_len} characters.")
    return text


def mask_phone(phone: str) -> str:
    return f"{'*' * max(len(phone) - 4, 0)}{phone[-4:]}"


# --------------------------------------------------------------------------- service

@dataclass
class ClinicService:
    conn: sqlite3.Connection
    settings: Settings
    now_fn: Callable[[], datetime] | None = field(default=None)

    # ---- time ------------------------------------------------------------
    def now(self) -> datetime:
        """Current clinic-local time as a naive datetime (minute precision)."""
        if self.now_fn is not None:
            return self.now_fn()
        return datetime.now(self.settings.timezone).replace(tzinfo=None, second=0, microsecond=0)

    @contextmanager
    def _transaction(self) -> Iterator[None]:
        self.conn.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.conn.execute("COMMIT")
        except BaseException:
            self.conn.execute("ROLLBACK")
            raise

    # ---- reference data --------------------------------------------------
    def list_specialties(self) -> list[str]:
        rows = self.conn.execute(
            "SELECT DISTINCT specialty FROM doctors WHERE active = 1 ORDER BY specialty"
        ).fetchall()
        return [r["specialty"] for r in rows]

    def clinic_info(self) -> dict[str, Any]:
        s = self.settings
        return {
            "name": s.clinic_name,
            "address": s.clinic_address,
            "phone": s.clinic_phone,
            "emergency_number": s.emergency_number,
            "specialties": self.list_specialties(),
            "appointment_length_minutes": s.slot_minutes,
            "booking_rules": {
                "minimum_notice_minutes": s.min_notice_minutes,
                "book_up_to_days_ahead": s.booking_horizon_days,
                "max_upcoming_appointments_per_patient": s.max_active_appointments,
            },
        }

    def _doctor(self, doctor_id: int) -> sqlite3.Row:
        row = self.conn.execute(
            "SELECT id, name, specialty FROM doctors WHERE id = ? AND active = 1", (int(doctor_id),)
        ).fetchone()
        if row is None:
            raise BookingError("That doctor was not found. Use list_doctors to see available doctors.")
        return row

    def _schedules(self, doctor_id: int) -> dict[int, list[tuple[str, str]]]:
        rows = self.conn.execute(
            "SELECT weekday, start_time, end_time FROM doctor_schedules WHERE doctor_id = ? ORDER BY start_time",
            (doctor_id,),
        ).fetchall()
        out: dict[int, list[tuple[str, str]]] = {}
        for r in rows:
            out.setdefault(r["weekday"], []).append((r["start_time"], r["end_time"]))
        return out

    def list_doctors(self, specialty: str | None = None) -> list[dict[str, Any]]:
        days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        sql = "SELECT id, name, specialty FROM doctors WHERE active = 1"
        params: tuple[Any, ...] = ()
        if specialty:
            sql += " AND lower(specialty) = lower(?)"
            params = (specialty.strip(),)
        doctors = []
        for d in self.conn.execute(sql + " ORDER BY specialty, name", params).fetchall():
            sched = self._schedules(d["id"])
            hours = [f"{days[wd]} {s}-{e}" for wd in sorted(sched) for s, e in sched[wd]]
            doctors.append({"doctor_id": d["id"], "name": d["name"], "specialty": d["specialty"], "hours": hours})
        if specialty and not doctors:
            raise BookingError(
                f"No doctors found for '{specialty}'. Available specialties: {', '.join(self.list_specialties())}."
            )
        return doctors

    # ---- availability ----------------------------------------------------
    def _check_slot_rules(self, doctor_id: int, start: datetime) -> None:
        """Raise BookingError unless `start` is a bookable slot for the doctor (ignores existing bookings)."""
        s = self.settings
        now = self.now()
        if start.minute % s.slot_minutes != 0:
            raise BookingError(f"Appointments start on {s.slot_minutes}-minute boundaries (e.g. 10:00, 10:30).")
        if start < now + timedelta(minutes=s.min_notice_minutes):
            raise BookingError(f"Appointments must be booked at least {s.min_notice_minutes} minutes in advance.")
        if start.date() > now.date() + timedelta(days=s.booking_horizon_days):
            raise BookingError(f"Appointments can be booked up to {s.booking_horizon_days} days ahead.")
        off = self.conn.execute(
            "SELECT 1 FROM doctor_time_off WHERE doctor_id = ? AND date = ?",
            (doctor_id, start.strftime(DATE_FMT)),
        ).fetchone()
        if off:
            raise BookingError("The doctor is not available on that date.")
        end = start + timedelta(minutes=s.slot_minutes)
        for ws, we in self._schedules(doctor_id).get(start.weekday(), []):
            day = start.strftime(DATE_FMT)
            if datetime.strptime(f"{day} {ws}", DT_FMT) <= start and end <= datetime.strptime(f"{day} {we}", DT_FMT):
                return
        raise BookingError("That time is outside the doctor's working hours.")

    def find_available_slots(
        self,
        specialty: str | None = None,
        doctor_id: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> dict[str, Any]:
        s = self.settings
        now = self.now()
        start_day = parse_date(date_from, "date_from") if date_from else now.date()
        start_day = max(start_day, now.date())
        end_day = parse_date(date_to, "date_to") if date_to else start_day + timedelta(days=6)
        if end_day < start_day:
            raise BookingError("date_to must be on or after date_from.")
        end_day = min(end_day, start_day + timedelta(days=s.max_search_days - 1),
                      now.date() + timedelta(days=s.booking_horizon_days))

        if doctor_id is not None:
            doctors = [self._doctor(doctor_id)]
        else:
            doctors = [self._doctor(d["doctor_id"]) for d in self.list_doctors(specialty)]

        slots: list[dict[str, Any]] = []
        earliest = now + timedelta(minutes=s.min_notice_minutes)
        for doc in doctors:
            booked = {
                r["start_time"]
                for r in self.conn.execute(
                    "SELECT start_time FROM appointments WHERE doctor_id = ? AND status = 'booked' "
                    "AND start_time BETWEEN ? AND ?",
                    (doc["id"], f"{start_day:%Y-%m-%d} 00:00", f"{end_day:%Y-%m-%d} 23:59"),
                )
            }
            off = {
                r["date"]
                for r in self.conn.execute("SELECT date FROM doctor_time_off WHERE doctor_id = ?", (doc["id"],))
            }
            sched = self._schedules(doc["id"])
            day = start_day
            while day <= end_day:
                if day.strftime(DATE_FMT) not in off:
                    for ws, we in sched.get(day.weekday(), []):
                        t = datetime.strptime(f"{day:%Y-%m-%d} {ws}", DT_FMT)
                        stop = datetime.strptime(f"{day:%Y-%m-%d} {we}", DT_FMT)
                        while t + timedelta(minutes=s.slot_minutes) <= stop:
                            key = t.strftime(DT_FMT)
                            if t >= earliest and key not in booked:
                                slots.append({
                                    "doctor_id": doc["id"], "doctor_name": doc["name"],
                                    "specialty": doc["specialty"], "start_time": key,
                                    "weekday": t.strftime("%A"),
                                })
                            t += timedelta(minutes=s.slot_minutes)
                day += timedelta(days=1)

        slots.sort(key=lambda x: (x["start_time"], x["doctor_id"]))
        return {
            "searched_from": start_day.strftime(DATE_FMT),
            "searched_to": end_day.strftime(DATE_FMT),
            "slots": slots[: s.max_slots_returned],
            "more_available": len(slots) > s.max_slots_returned,
        }

    # ---- patients --------------------------------------------------------
    def _validate_dob(self, raw: str) -> str:
        dob = parse_date(raw, "date of birth")
        today = self.now().date()
        if dob > today or dob < today.replace(year=today.year - 120):
            raise BookingError("Please provide a valid date of birth.")
        return dob.strftime(DATE_FMT)

    def verify_patient(self, phone: str, date_of_birth: str) -> sqlite3.Row | None:
        phone_n = normalize_phone(phone)
        dob = self._validate_dob(date_of_birth)
        return self.conn.execute(
            "SELECT id, full_name FROM patients WHERE phone = ? AND date_of_birth = ?", (phone_n, dob)
        ).fetchone()

    def validate_registration(self, full_name: str, phone: str, date_of_birth: str,
                              email: str | None) -> dict[str, Any]:
        name = clean_text(full_name, "full name", 2, 100)
        if not _NAME_VALID.match(name):
            raise BookingError("Please provide the patient's full name using letters only.")
        data = {
            "full_name": name,
            "phone": normalize_phone(phone),
            "date_of_birth": self._validate_dob(date_of_birth),
            "email": None,
        }
        if email:
            email = email.strip()
            if not _EMAIL_VALID.match(email):
                raise BookingError("Please provide a valid email address, or leave it out.")
            data["email"] = email
        if self.conn.execute("SELECT 1 FROM patients WHERE phone = ?", (data["phone"],)).fetchone():
            # Do not reveal any details of the existing record.
            raise BookingError("This phone number is already registered. Please verify identity instead.")
        return data

    def register_patient(self, data: dict[str, Any]) -> int:
        try:
            with self._transaction():
                cur = self.conn.execute(
                    "INSERT INTO patients (full_name, phone, date_of_birth, email) VALUES (?, ?, ?, ?)",
                    (data["full_name"], data["phone"], data["date_of_birth"], data["email"]),
                )
        except sqlite3.IntegrityError:
            raise BookingError("This phone number is already registered. Please verify identity instead.") from None
        return int(cur.lastrowid)

    # ---- appointments ----------------------------------------------------
    def prepare_booking(self, patient_id: int, doctor_id: int, start_time: str, reason: str) -> dict[str, Any]:
        """Validate a booking request and return its details, without writing anything."""
        doc = self._doctor(doctor_id)
        start = parse_datetime(start_time)
        self._check_slot_rules(doc["id"], start)
        reason_c = clean_text(reason, "reason for visit", 3, 300)
        taken = self.conn.execute(
            "SELECT 1 FROM appointments WHERE doctor_id = ? AND start_time = ? AND status = 'booked'",
            (doc["id"], start.strftime(DT_FMT)),
        ).fetchone()
        if taken:
            raise BookingError("That slot is already booked. Please choose another time.")
        clash = self.conn.execute(
            "SELECT 1 FROM appointments WHERE patient_id = ? AND start_time = ? AND status = 'booked'",
            (patient_id, start.strftime(DT_FMT)),
        ).fetchone()
        if clash:
            raise BookingError("The patient already has an appointment at that time.")
        active = self.conn.execute(
            "SELECT COUNT(*) FROM appointments WHERE patient_id = ? AND status = 'booked' AND start_time >= ?",
            (patient_id, self.now().strftime(DT_FMT)),
        ).fetchone()[0]
        if active >= self.settings.max_active_appointments:
            raise BookingError(
                f"A patient may hold at most {self.settings.max_active_appointments} upcoming appointments. "
                "Please cancel one first or call the clinic."
            )
        end = start + timedelta(minutes=self.settings.slot_minutes)
        return {
            "patient_id": patient_id, "doctor_id": doc["id"], "doctor_name": doc["name"],
            "specialty": doc["specialty"], "start_time": start.strftime(DT_FMT),
            "end_time": end.strftime(DT_FMT), "weekday": start.strftime("%A"), "reason": reason_c,
        }

    def commit_booking(self, b: dict[str, Any]) -> int:
        try:
            with self._transaction():
                cur = self.conn.execute(
                    "INSERT INTO appointments (patient_id, doctor_id, start_time, end_time, reason) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (b["patient_id"], b["doctor_id"], b["start_time"], b["end_time"], b["reason"]),
                )
        except sqlite3.IntegrityError:
            # Race: someone else took the slot between prepare and commit.
            raise BookingError("Sorry, that slot was just taken. Please choose another time.") from None
        return int(cur.lastrowid)

    def _owned_upcoming(self, patient_id: int, appointment_id: int) -> sqlite3.Row:
        row = self.conn.execute(
            "SELECT a.id, a.doctor_id, a.start_time, a.status, d.name AS doctor_name, d.specialty "
            "FROM appointments a JOIN doctors d ON d.id = a.doctor_id "
            "WHERE a.id = ? AND a.patient_id = ?",
            (int(appointment_id), patient_id),
        ).fetchone()
        # Same message whether it doesn't exist or belongs to someone else (no enumeration).
        if row is None or row["status"] != "booked":
            raise BookingError("No active appointment with that ID was found for this patient.")
        if parse_datetime(row["start_time"]) <= self.now():
            raise BookingError("Past appointments cannot be changed.")
        return row

    def list_appointments(self, patient_id: int, include_past: bool = False) -> list[dict[str, Any]]:
        sql = (
            "SELECT a.id, a.start_time, a.status, a.reason, d.name AS doctor_name, d.specialty "
            "FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.patient_id = ?"
        )
        params: list[Any] = [patient_id]
        if not include_past:
            sql += " AND a.status = 'booked' AND a.start_time >= ?"
            params.append(self.now().strftime(DT_FMT))
        rows = self.conn.execute(sql + " ORDER BY a.start_time", params).fetchall()
        return [
            {"appointment_id": r["id"], "start_time": r["start_time"], "status": r["status"],
             "doctor_name": r["doctor_name"], "specialty": r["specialty"], "reason": r["reason"]}
            for r in rows
        ]

    def prepare_cancel(self, patient_id: int, appointment_id: int) -> dict[str, Any]:
        r = self._owned_upcoming(patient_id, appointment_id)
        return {"appointment_id": r["id"], "doctor_name": r["doctor_name"],
                "specialty": r["specialty"], "start_time": r["start_time"]}

    def commit_cancel(self, patient_id: int, appointment_id: int) -> None:
        with self._transaction():
            cur = self.conn.execute(
                "UPDATE appointments SET status = 'cancelled', updated_at = datetime('now') "
                "WHERE id = ? AND patient_id = ? AND status = 'booked'",
                (appointment_id, patient_id),
            )
            if cur.rowcount != 1:
                raise BookingError("No active appointment with that ID was found for this patient.")

    def prepare_reschedule(self, patient_id: int, appointment_id: int, new_start_time: str) -> dict[str, Any]:
        r = self._owned_upcoming(patient_id, appointment_id)
        new_start = parse_datetime(new_start_time)
        if new_start.strftime(DT_FMT) == r["start_time"]:
            raise BookingError("The new time is the same as the current appointment time.")
        self._check_slot_rules(r["doctor_id"], new_start)
        taken = self.conn.execute(
            "SELECT 1 FROM appointments WHERE doctor_id = ? AND start_time = ? AND status = 'booked'",
            (r["doctor_id"], new_start.strftime(DT_FMT)),
        ).fetchone()
        if taken:
            raise BookingError("That slot is already booked. Please choose another time.")
        return {
            "appointment_id": r["id"], "doctor_name": r["doctor_name"], "specialty": r["specialty"],
            "old_start_time": r["start_time"], "new_start_time": new_start.strftime(DT_FMT),
            "new_end_time": (new_start + timedelta(minutes=self.settings.slot_minutes)).strftime(DT_FMT),
        }

    def commit_reschedule(self, patient_id: int, plan: dict[str, Any]) -> None:
        try:
            with self._transaction():
                cur = self.conn.execute(
                    "UPDATE appointments SET start_time = ?, end_time = ?, updated_at = datetime('now') "
                    "WHERE id = ? AND patient_id = ? AND status = 'booked'",
                    (plan["new_start_time"], plan["new_end_time"], plan["appointment_id"], patient_id),
                )
                if cur.rowcount != 1:
                    raise BookingError("No active appointment with that ID was found for this patient.")
        except sqlite3.IntegrityError:
            raise BookingError("Sorry, that slot was just taken. Please choose another time.") from None

    # ---- human handoff ---------------------------------------------------
    def create_handoff(self, session_id: str, patient_id: int | None, callback_phone: str | None,
                       summary: str) -> int:
        summary_c = clean_text(summary, "summary", 5, 500)
        phone = normalize_phone(callback_phone) if callback_phone else None
        with self._transaction():
            cur = self.conn.execute(
                "INSERT INTO handoff_requests (session_id, patient_id, callback_phone, summary) VALUES (?, ?, ?, ?)",
                (session_id, patient_id, phone, summary_c),
            )
        return int(cur.lastrowid)
