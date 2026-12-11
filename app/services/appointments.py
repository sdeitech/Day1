"""Business 1 - Evergreen Wellness Center: providers and appointment bookings."""
from __future__ import annotations

import sqlite3
from datetime import date

from app.database import Database
from app.services.common import clean, error, new_reference, normalize_time, now_iso, parse_iso_date

ACTIVE = "status != 'cancelled'"


class AppointmentService:
    def __init__(self, db: Database, ref_prefix: str = "APT"):
        self.db = db
        self.ref_prefix = ref_prefix

    # ---------------------------------------------------------------- providers
    def list_providers(self, specialty: str | None = None) -> dict:
        specialty = clean(specialty)
        with self.db.connect() as conn:
            if specialty:
                rows = conn.execute(
                    "SELECT * FROM providers WHERE lower(specialty) LIKE ? ORDER BY id",
                    (f"%{specialty.lower()}%",),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM providers ORDER BY id").fetchall()
        providers = [dict(r) for r in rows]
        out = {"ok": True, "count": len(providers), "providers": providers}
        if specialty:
            out["specialty"] = specialty
        return out

    def _all_providers(self, conn: sqlite3.Connection) -> list[dict]:
        return [dict(r) for r in conn.execute("SELECT * FROM providers ORDER BY id").fetchall()]

    def _resolve_provider(self, conn, doctor_name: str | None, specialty: str | None):
        providers = self._all_providers(conn)
        if not providers:
            return None, error("No providers are configured.")
        listing = ", ".join(f"{p['name']} ({p['specialty']})" for p in providers)
        if doctor_name:
            wanted = doctor_name.lower().replace("dr.", "").replace("doctor", "").strip()
            wanted = wanted[3:] if wanted.startswith("dr ") else wanted
            for p in providers:
                if p["name"].lower() == doctor_name.lower():
                    return p, None
            for p in providers:
                bare = p["name"].lower().replace("dr.", "").strip()
                if wanted and (wanted == bare or wanted in bare or any(
                        part == wanted for part in bare.split())):
                    return p, None
            return None, error(
                f"No provider named '{doctor_name}'. Available providers: {listing}.",
                field="doctor_name",
                available=[p["name"] for p in providers],
            )
        if specialty:
            for p in providers:
                if specialty.lower() in p["specialty"].lower():
                    return p, None
            return None, error(
                f"No provider offers '{specialty}'. Available providers: {listing}.",
                field="specialty",
                available=[p["name"] for p in providers],
            )
        return providers[0], None

    # ------------------------------------------------------------- appointments
    def _get(self, conn, booking_ref: str) -> dict | None:
        row = conn.execute(
            "SELECT * FROM appointments WHERE upper(booking_ref) = upper(?)", (booking_ref.strip(),)
        ).fetchone()
        return dict(row) if row else None

    @staticmethod
    def _conflict(conn, doctor: str, day: str, time: str, exclude_id: int | None = None) -> bool:
        sql = (f"SELECT 1 FROM appointments WHERE doctor_name = ? AND appointment_date = ? "
               f"AND appointment_time = ? AND {ACTIVE}")
        params: list = [doctor, day, time]
        if exclude_id is not None:
            sql += " AND id != ?"
            params.append(exclude_id)
        return conn.execute(sql, params).fetchone() is not None

    @staticmethod
    def _check_when(day_value, time_value, date_field: str, time_field: str):
        day = parse_iso_date(day_value)
        if not day:
            return None, None, error(f"'{day_value}' is not a valid date. Use YYYY-MM-DD.", field=date_field)
        if day < date.today():
            return None, None, error(f"{day.isoformat()} is in the past. Please choose a future date.",
                                     field=date_field)
        time = normalize_time(time_value)
        if not time:
            return None, None, error(f"'{time_value}' is not a valid time. Use e.g. 10:30 or 3pm.",
                                     field=time_field)
        return day.isoformat(), time, None

    def book_appointment(self, patient_name: str | None = None, appointment_date: str | None = None,
                         appointment_time: str | None = None, patient_phone: str | None = None,
                         doctor_name: str | None = None, specialty: str | None = None,
                         reason: str | None = None) -> dict:
        patient_name, doctor_name, specialty = clean(patient_name), clean(doctor_name), clean(specialty)
        required = {"patient_name": ("name", patient_name), "appointment_date": ("date", clean(appointment_date)),
                    "appointment_time": ("time", clean(appointment_time))}
        missing = [key for key, (_, value) in required.items() if not value]
        if missing:
            labels = ", ".join(required[k][0] for k in missing)
            return error(f"Missing required field(s): {labels}.", field=missing[0], missing=missing)

        day, time, err = self._check_when(appointment_date, appointment_time,
                                          "appointment_date", "appointment_time")
        if err:
            return err
        with self.db.connect() as conn:
            provider, err = self._resolve_provider(conn, doctor_name, specialty)
            if err:
                return err
            if self._conflict(conn, provider["name"], day, time):
                return error(f"{provider['name']} is already booked on {day} at {time}. "
                             f"Please choose another time.", field="appointment_time")
            ref = new_reference(conn, "appointments", "booking_ref", self.ref_prefix)
            conn.execute(
                "INSERT INTO appointments (booking_ref, patient_name, patient_phone, doctor_name, specialty, "
                "appointment_date, appointment_time, reason, status, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)",
                (ref, patient_name, clean(patient_phone), provider["name"], provider["specialty"],
                 day, time, clean(reason), now_iso()),
            )
            appointment = self._get(conn, ref)
        return {"ok": True, "appointment": appointment,
                "message": f"Appointment {ref} confirmed with {provider['name']} on {day} at {time}."}

    def list_appointments(self, booking_ref: str | None = None, patient_name: str | None = None,
                          include_cancelled: bool = True) -> dict:
        sql, params = "SELECT * FROM appointments WHERE 1=1", []
        if clean(booking_ref):
            sql += " AND upper(booking_ref) = upper(?)"
            params.append(clean(booking_ref))
        if clean(patient_name):
            sql += " AND lower(patient_name) LIKE ?"
            params.append(f"%{clean(patient_name).lower()}%")
        if not include_cancelled:
            sql += f" AND {ACTIVE}"
        sql += " ORDER BY created_at DESC, id DESC"
        with self.db.connect() as conn:
            rows = [dict(r) for r in conn.execute(sql, params).fetchall()]
        return {"ok": True, "count": len(rows), "appointments": rows}

    def reschedule_appointment(self, booking_ref: str | None = None, new_date: str | None = None,
                               new_time: str | None = None) -> dict:
        if not clean(booking_ref):
            return error("A booking reference is required.", field="booking_ref")
        if not clean(new_date) or not clean(new_time):
            return error("Both a new date and a new time are required.",
                         field="new_date" if not clean(new_date) else "new_time")
        day, time, err = self._check_when(new_date, new_time, "new_date", "new_time")
        if err:
            return err
        with self.db.connect() as conn:
            appt = self._get(conn, booking_ref)
            if not appt:
                return error(f"No appointment found with reference {booking_ref.upper()}.", field="booking_ref")
            if appt["status"] == "cancelled":
                return error(f"Appointment {appt['booking_ref']} is cancelled and can't be rescheduled.")
            if self._conflict(conn, appt["doctor_name"], day, time, exclude_id=appt["id"]):
                return error(f"{appt['doctor_name']} is already booked on {day} at {time}. "
                             f"Please choose another time.", field="new_time")
            conn.execute(
                "UPDATE appointments SET appointment_date = ?, appointment_time = ?, status = 'rescheduled' "
                "WHERE id = ?", (day, time, appt["id"]))
            updated = self._get(conn, appt["booking_ref"])
        return {"ok": True, "appointment": updated,
                "message": f"Appointment {updated['booking_ref']} moved to {day} at {time}."}

    def cancel_appointment(self, booking_ref: str | None = None) -> dict:
        if not clean(booking_ref):
            return error("A booking reference is required.", field="booking_ref")
        with self.db.connect() as conn:
            appt = self._get(conn, booking_ref)
            if not appt:
                return error(f"No appointment found with reference {booking_ref.upper()}.", field="booking_ref")
            if appt["status"] == "cancelled":
                return error(f"Appointment {appt['booking_ref']} is already cancelled.")
            conn.execute("UPDATE appointments SET status = 'cancelled' WHERE id = ?", (appt["id"],))
            updated = self._get(conn, appt["booking_ref"])
        return {"ok": True, "appointment": updated,
                "message": f"Appointment {updated['booking_ref']} has been cancelled."}
