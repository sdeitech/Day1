import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone


class AppointmentDatabase:
    def __init__(self, path="appointments.db"):
        self.path = path
        self.initialize()

    @contextmanager
    def _connect(self):
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("PRAGMA busy_timeout = 10000")
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self):
        with self._connect() as connection:
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS appointments (
                    appointment_id TEXT PRIMARY KEY,
                    patient_name TEXT NOT NULL,
                    phone TEXT NOT NULL,
                    location TEXT NOT NULL,
                    specialty TEXT NOT NULL,
                    appointment_date TEXT NOT NULL,
                    preferred_time TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'booked',
                    created_at TEXT NOT NULL
                )
                """
            )
            connection.execute(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS unique_active_appointment_slot
                ON appointments(
                    appointment_date, preferred_time, lower(specialty), lower(location)
                )
                WHERE status = 'booked'
                """
            )

    @staticmethod
    def _slot_values(fields):
        return (
            fields["appointment_date"],
            fields["preferred_time"],
            fields["specialty"].strip().casefold(),
            fields["location"].strip().casefold(),
        )

    def is_available(self, fields):
        appointment_date, preferred_time, specialty, location = self._slot_values(fields)
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT 1 FROM appointments
                WHERE appointment_date = ? AND preferred_time = ?
                  AND lower(specialty) = ? AND lower(location) = ? AND status = 'booked'
                LIMIT 1
                """,
                (appointment_date, preferred_time, specialty, location),
            ).fetchone()
        return row is None

    def create_appointment(self, fields):
        appointment_id = str(uuid.uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO appointments (
                    appointment_id, patient_name, phone, location, specialty,
                    appointment_date, preferred_time, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'booked', ?)
                """,
                (
                    appointment_id,
                    fields["patient_name"],
                    fields["phone"],
                    fields["location"],
                    fields["specialty"],
                    fields["appointment_date"],
                    fields["preferred_time"],
                    created_at,
                ),
            )
        return appointment_id

    def get_appointment(self, appointment_id):
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM appointments WHERE appointment_id = ?",
                (appointment_id,),
            ).fetchone()
        return dict(row) if row else None

    def cancel_appointment(self, appointment_id):
        with self._connect() as connection:
            cursor = connection.execute(
                "UPDATE appointments SET status = 'cancelled' "
                "WHERE appointment_id = ? AND status = 'booked'",
                (appointment_id,),
            )
        return cursor.rowcount == 1
