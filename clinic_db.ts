/**
 * SQLite storage and business rules for the clinic: doctors, patients, appointments.
 *
 * Everything here is plain TypeScript with no LLM involvement, so the rules
 * (working hours, no double booking, no booking in the past) are enforced
 * by code, not by the model.
 */

import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export type DB = DatabaseSync;
type Row = Record<string, any>;

export const DB_PATH = fileURLToPath(new URL("./clinic.db", import.meta.url));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS doctors (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL,
    specialty     TEXT NOT NULL,
    work_days     TEXT NOT NULL,          -- e.g. "0,1,2,3,4" (Mon=0)
    start_hour    INTEGER NOT NULL,       -- 24h clock
    end_hour      INTEGER NOT NULL,
    slot_minutes  INTEGER NOT NULL DEFAULT 30
);
CREATE TABLE IF NOT EXISTS patients (
    id     INTEGER PRIMARY KEY,
    name   TEXT NOT NULL,
    phone  TEXT NOT NULL UNIQUE,
    dob    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
    id          INTEGER PRIMARY KEY,
    patient_id  INTEGER NOT NULL REFERENCES patients(id),
    doctor_id   INTEGER NOT NULL REFERENCES doctors(id),
    start       TEXT NOT NULL,            -- "YYYY-MM-DD HH:MM"
    reason      TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'booked',   -- booked | cancelled
    created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- A doctor can never have two active appointments at the same time.
CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_slot
    ON appointments(doctor_id, start) WHERE status = 'booked';
`;

// name, specialty, work_days, start_hour, end_hour, slot_minutes
const SEED_DOCTORS: [string, string, string, number, number, number][] = [
  ["Dr. Asha Rao", "General Physician", "0,1,2,3,4,5", 9, 17, 30],
  ["Dr. Vikram Singh", "Cardiologist", "0,2,4", 10, 16, 30],
  ["Dr. Meera Iyer", "Pediatrician", "0,1,2,3,4", 9, 13, 20],
  ["Dr. Rohan Kapoor", "Dermatologist", "1,3,5", 11, 18, 30],
];

/** A request broke a booking rule; the message is safe to show the model. */
export class BookingError extends Error {
  override name = "BookingError";
}

export function connect(path: string = DB_PATH): DB {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM doctors").get() as Row;
  if (n === 0) {
    const insert = db.prepare(
      "INSERT INTO doctors (name, specialty, work_days, start_hour, end_hour, slot_minutes)" +
        " VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const d of SEED_DOCTORS) insert.run(...d);
  }
  return db;
}

// ---------- date helpers (local time, like the Python version) ----------

const pad = (n: number) => String(n).padStart(2, "0");
export const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fmtDateTime = (d: Date) => `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** Monday = 0 ... Sunday = 6 */
const weekday = (d: Date) => (d.getDay() + 6) % 7;

function parseDate(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const d = m && new Date(+m[1], +m[2] - 1, +m[3]);
  if (!d || fmtDate(d) !== value) throw new BookingError(`Invalid date '${value}'. Use YYYY-MM-DD.`);
  return d;
}

function parseDateTime(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(value);
  const d = m && new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  if (!d || fmtDateTime(d) !== value) {
    throw new BookingError(`Invalid date/time '${value}'. Use 'YYYY-MM-DD HH:MM' (24h).`);
  }
  return d;
}

// ---------- row helpers ----------

function getDoctor(db: DB, doctorId: number): Row {
  const row = db.prepare("SELECT * FROM doctors WHERE id = ?").get(doctorId) as Row | undefined;
  if (!row) throw new BookingError(`No doctor with id ${doctorId}.`);
  return row;
}

function getPatient(db: DB, patientId: number): Row {
  const row = db.prepare("SELECT * FROM patients WHERE id = ?").get(patientId) as Row | undefined;
  if (!row) throw new BookingError(`No patient with id ${patientId}.`);
  return row;
}

function getAppointment(db: DB, appointmentId: number): Row {
  return db.prepare("SELECT * FROM appointments WHERE id = ?").get(appointmentId) as Row;
}

function activeAppointment(db: DB, appointmentId: number): Row {
  const row = getAppointment(db, appointmentId) as Row | undefined;
  if (!row) throw new BookingError(`No appointment with id ${appointmentId}.`);
  if (row.status !== "booked") throw new BookingError(`Appointment ${appointmentId} is already ${row.status}.`);
  return row;
}

function allSlots(doc: Row, day: Date): Date[] {
  if (!String(doc.work_days).split(",").includes(String(weekday(day)))) return [];
  const out: Date[] = [];
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), doc.end_hour);
  let slot = new Date(day.getFullYear(), day.getMonth(), day.getDate(), doc.start_hour);
  const step = doc.slot_minutes * 60_000;
  while (slot.getTime() + step <= end.getTime()) {
    out.push(slot);
    slot = new Date(slot.getTime() + step);
  }
  return out;
}

function freeSlots(db: DB, doc: Row, day: Date, now: Date, ignoreAppt: number | null = null): string[] {
  const taken = new Set(
    (
      db
        .prepare(
          "SELECT start FROM appointments WHERE doctor_id = ? AND status = 'booked'" +
            " AND start LIKE ? AND id IS NOT ?",
        )
        .all(doc.id, `${fmtDate(day)}%`, ignoreAppt) as Row[]
    ).map((r) => r.start as string),
  );
  return allSlots(doc, day)
    .filter((s) => s > now && !taken.has(fmtDateTime(s)))
    .map(fmtDateTime);
}

function apptDict(db: DB, row: Row) {
  const doc = getDoctor(db, row.doctor_id);
  return {
    appointment_id: row.id as number,
    doctor: doc.name as string,
    specialty: doc.specialty as string,
    start: row.start as string,
    reason: row.reason as string,
    status: row.status as string,
  };
}

const isUniqueViolation = (e: unknown) => e instanceof Error && /UNIQUE constraint failed/.test(e.message);

// ---------- operations (each one becomes an agent tool) ----------

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function listDoctors(db: DB, specialty?: string | null) {
  const rows = (
    specialty
      ? db.prepare("SELECT * FROM doctors WHERE specialty LIKE ?").all(`%${specialty}%`)
      : db.prepare("SELECT * FROM doctors").all()
  ) as Row[];
  return rows.map((d) => ({
    doctor_id: d.id as number,
    name: d.name as string,
    specialty: d.specialty as string,
    days: String(d.work_days)
      .split(",")
      .map((i) => DAY_NAMES[Number(i)])
      .join(", "),
    hours: `${pad(d.start_hour)}:00-${pad(d.end_hour)}:00`,
    slot_minutes: d.slot_minutes as number,
  }));
}

export function checkAvailability(db: DB, doctorId: number, day: string, now: Date = new Date()) {
  const doc = getDoctor(db, doctorId);
  const d = parseDate(day);
  if (day < fmtDate(now)) throw new BookingError(`${day} is in the past.`);
  const result: { doctor: string; date: string; weekday: string; free_slots: string[]; note?: string } = {
    doctor: doc.name,
    date: day,
    weekday: DAY_NAMES[weekday(d)],
    free_slots: freeSlots(db, doc, d, now),
  };
  if (allSlots(doc, d).length === 0) result.note = `${doc.name} does not work on ${DAY_NAMES[weekday(d)]}.`;
  return result;
}

export function findPatient(db: DB, phone: string) {
  const row = db.prepare("SELECT * FROM patients WHERE phone = ?").get(phone.trim()) as Row | undefined;
  if (!row) return { found: false as const };
  return { found: true as const, patient_id: row.id as number, name: row.name as string, dob: row.dob as string };
}

export function registerPatient(db: DB, name: string, phone: string, dob: string) {
  parseDate(dob);
  if (findPatient(db, phone).found) {
    throw new BookingError("A patient with this phone number is already registered; use find_patient.");
  }
  const res = db
    .prepare("INSERT INTO patients (name, phone, dob) VALUES (?, ?, ?)")
    .run(name.trim(), phone.trim(), dob);
  return { patient_id: Number(res.lastInsertRowid), name: name.trim() };
}

export function bookAppointment(
  db: DB,
  patientId: number,
  doctorId: number,
  start: string,
  reason: string,
  now: Date = new Date(),
) {
  getPatient(db, patientId);
  const doc = getDoctor(db, doctorId);
  const when = parseDateTime(start);
  if (!freeSlots(db, doc, when, now).includes(start)) {
    throw new BookingError(`${start} is not a free slot for ${doc.name}. Call check_availability first.`);
  }
  let id: number;
  try {
    const res = db
      .prepare("INSERT INTO appointments (patient_id, doctor_id, start, reason) VALUES (?, ?, ?, ?)")
      .run(patientId, doctorId, start, reason.trim());
    id = Number(res.lastInsertRowid);
  } catch (e) {
    if (isUniqueViolation(e)) throw new BookingError(`${start} was just taken. Check availability again.`);
    throw e;
  }
  return apptDict(db, getAppointment(db, id));
}

export function listPatientAppointments(db: DB, patientId: number, includePast = false, now: Date = new Date()) {
  getPatient(db, patientId);
  const rows = db
    .prepare("SELECT * FROM appointments WHERE patient_id = ? AND status = 'booked' ORDER BY start")
    .all(patientId) as Row[];
  const cutoff = fmtDateTime(now);
  return rows.filter((r) => includePast || r.start >= cutoff).map((r) => apptDict(db, r));
}

export function cancelAppointment(db: DB, appointmentId: number, patientId: number) {
  const row = activeAppointment(db, appointmentId);
  if (row.patient_id !== patientId) throw new BookingError("That appointment does not belong to this patient.");
  db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(appointmentId);
  return { cancelled: true, ...apptDict(db, row), status: "cancelled" };
}

export function rescheduleAppointment(
  db: DB,
  appointmentId: number,
  patientId: number,
  newStart: string,
  now: Date = new Date(),
) {
  const row = activeAppointment(db, appointmentId);
  if (row.patient_id !== patientId) throw new BookingError("That appointment does not belong to this patient.");
  const doc = getDoctor(db, row.doctor_id);
  const when = parseDateTime(newStart);
  if (!freeSlots(db, doc, when, now, appointmentId).includes(newStart)) {
    throw new BookingError(`${newStart} is not a free slot for ${doc.name}.`);
  }
  try {
    db.prepare("UPDATE appointments SET start = ? WHERE id = ?").run(newStart, appointmentId);
  } catch (e) {
    if (isUniqueViolation(e)) throw new BookingError(`${newStart} was just taken. Check availability again.`);
    throw e;
  }
  return apptDict(db, getAppointment(db, appointmentId));
}
