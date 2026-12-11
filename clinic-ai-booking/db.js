// SQLite storage using Node's built-in node:sqlite (no native deps to install).
// Times are stored as clinic-local strings "YYYY-MM-DDTHH:MM" — one clinic, one timezone.
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
export const db = new DatabaseSync(path.join(here, "clinic.db"));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS doctors (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL,
    specialty    TEXT NOT NULL,
    bio          TEXT NOT NULL,
    work_days    TEXT NOT NULL,          -- comma list of weekday numbers, 0=Sun..6=Sat
    start_time   TEXT NOT NULL,          -- "09:00"
    end_time     TEXT NOT NULL,          -- "17:00"
    lunch_start  TEXT,                   -- "13:00" (one-hour break)
    slot_minutes INTEGER NOT NULL DEFAULT 30,
    fee          INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS patients (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    phone      TEXT NOT NULL UNIQUE,
    email      TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id         INTEGER PRIMARY KEY,
    doctor_id  INTEGER NOT NULL REFERENCES doctors(id),
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    start_at   TEXT NOT NULL,
    end_at     TEXT NOT NULL,
    reason     TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'booked',   -- booked | cancelled
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- The database itself refuses double-booking a doctor's slot.
  CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_slot
    ON appointments(doctor_id, start_at) WHERE status = 'booked';
`);

const count = db.prepare("SELECT COUNT(*) AS n FROM doctors").get().n;
if (count === 0) {
  const insert = db.prepare(`INSERT INTO doctors
    (name, specialty, bio, work_days, start_time, end_time, lunch_start, slot_minutes, fee)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const seed = [
    ["Dr. Ananya Mehta", "General Physician", "Fever, cold, infections, routine check-ups and referrals.", "1,2,3,4,5,6", "09:00", "17:00", "13:00", 20, 500],
    ["Dr. Rohan Kapoor", "Cardiologist", "Chest pain, blood pressure, palpitations, ECG review.", "1,3,5", "10:00", "16:00", "13:00", 30, 1200],
    ["Dr. Sara Thomas", "Dermatologist", "Acne, rashes, hair fall, skin allergies.", "2,4,6", "11:00", "18:00", "14:00", 30, 900],
    ["Dr. Vikram Singh", "Orthopedic", "Joint pain, back pain, sports injuries, fractures.", "1,2,4,5", "09:30", "15:30", "12:30", 30, 1000],
    ["Dr. Priya Nair", "Pediatrician", "Children's health, vaccinations, growth check-ups.", "1,2,3,4,5", "09:00", "14:00", null, 20, 700],
  ];
  for (const d of seed) insert.run(...d);
}
