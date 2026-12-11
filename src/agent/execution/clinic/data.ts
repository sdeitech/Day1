/**
 * Clinic data access — real SQL against the SQLite database.
 *
 * Availability is DERIVED (`slots` LEFT JOIN `appointments`), never stored as a
 * mutable flag. A slot is free because nothing references it, which cannot drift
 * out of sync the way a boolean can.
 */

import { getDb, nextId } from "../db.js";

export type Doctor = {
  id: string;
  name: string;
  specialty: string;
  clinic: string;
  city: string;
  feeInr: number;
};

export type OpenSlot = { slotId: string; date: string; time: string };

export type Appointment = {
  id: string;
  doctorId: string;
  doctorName: string;
  slotId: string;
  date: string;
  time: string;
  patientName: string;
  reason: string;
  feeInr: number;
  createdAt: string;
};

type DoctorRow = {
  id: string; name: string; specialty: string; clinic: string; city: string; fee_inr: number;
};

const toDoctor = (row: DoctorRow): Doctor => ({
  id: row.id,
  name: row.name,
  specialty: row.specialty,
  clinic: row.clinic,
  city: row.city,
  feeInr: row.fee_inr,
});

export function listSpecialties(): string[] {
  const rows = getDb().prepare("SELECT DISTINCT specialty FROM doctors ORDER BY specialty").all() as {
    specialty: string;
  }[];
  return rows.map((r) => r.specialty);
}

export function listCities(): string[] {
  const rows = getDb().prepare("SELECT DISTINCT city FROM doctors ORDER BY city").all() as { city: string }[];
  return rows.map((r) => r.city);
}

export function findDoctors(filter: { specialty?: string; city?: string }): Doctor[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM doctors
       WHERE (? IS NULL OR LOWER(specialty) LIKE '%' || LOWER(?) || '%')
         AND (? IS NULL OR LOWER(city) = LOWER(?))
       ORDER BY name`,
    )
    .all(
      filter.specialty ?? null, filter.specialty ?? "",
      filter.city ?? null, filter.city ?? "",
    ) as DoctorRow[];
  return rows.map(toDoctor);
}

export function getDoctor(id: string): Doctor | undefined {
  const row = getDb().prepare("SELECT * FROM doctors WHERE id = ?").get(id) as DoctorRow | undefined;
  return row ? toDoctor(row) : undefined;
}

/** Free slots = slots with no appointment pointing at them. */
export function openSlots(doctorId: string, date?: string): OpenSlot[] {
  return getDb()
    .prepare(
      `SELECT s.id AS slotId, s.date, s.time
         FROM slots s
         LEFT JOIN appointments a ON a.slot_id = s.id
        WHERE s.doctor_id = ?
          AND a.id IS NULL
          AND (? IS NULL OR s.date = ?)
        ORDER BY s.date, s.time`,
    )
    .all(doctorId, date ?? null, date ?? "") as OpenSlot[];
}

export function slotBelongsTo(slotId: string, doctorId: string): boolean {
  const row = getDb().prepare("SELECT 1 AS ok FROM slots WHERE id = ? AND doctor_id = ?").get(slotId, doctorId);
  return row !== undefined;
}

/**
 * Book a slot, atomically.
 *
 * If two requests race for the same slot, the UNIQUE constraint on
 * appointments.slot_id makes the second one fail — the database decides, not us.
 */
export function createAppointment(input: {
  doctorId: string;
  slotId: string;
  patientName: string;
  reason: string;
}): { ok: true; appointment: Appointment } | { ok: false; error: string } {
  const db = getDb();
  const doctor = getDoctor(input.doctorId);
  if (!doctor) return { ok: false, error: `Unknown doctorId '${input.doctorId}'.` };

  const slot = db
    .prepare("SELECT id, date, time FROM slots WHERE id = ? AND doctor_id = ?")
    .get(input.slotId, input.doctorId) as { id: string; date: string; time: string } | undefined;
  if (!slot) return { ok: false, error: `Slot '${input.slotId}' does not belong to ${input.doctorId}.` };

  const createdAt = new Date().toISOString();
  db.exec("BEGIN IMMEDIATE");
  try {
    const id = nextId("appointments", "apt");
    db.prepare("INSERT INTO appointments VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      id, input.slotId, input.doctorId, input.patientName, input.reason, doctor.feeInr, createdAt,
    );
    db.exec("COMMIT");
    return {
      ok: true,
      appointment: {
        id,
        doctorId: doctor.id,
        doctorName: doctor.name,
        slotId: slot.id,
        date: slot.date,
        time: slot.time,
        patientName: input.patientName,
        reason: input.reason,
        feeInr: doctor.feeInr,
        createdAt,
      },
    };
  } catch (error) {
    db.exec("ROLLBACK");
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("UNIQUE")) {
      return { ok: false, error: `Slot '${input.slotId}' was already taken. Re-check availability and pick another.` };
    }
    return { ok: false, error: `Could not book: ${message}` };
  }
}

export function getAppointment(id: string): Appointment | undefined {
  const row = getDb()
    .prepare(
      `SELECT a.id, a.slot_id AS slotId, a.doctor_id AS doctorId, d.name AS doctorName,
              s.date, s.time, a.patient_name AS patientName, a.reason,
              a.fee_inr AS feeInr, a.created_at AS createdAt
         FROM appointments a
         JOIN doctors d ON d.id = a.doctor_id
         JOIN slots   s ON s.id = a.slot_id
        WHERE a.id = ?`,
    )
    .get(id) as Appointment | undefined;
  return row;
}

export function countAppointments(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM appointments").get() as { n: number }).n;
}
