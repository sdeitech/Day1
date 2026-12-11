// The tools the AI agent can call. Each has a JSON schema (sent to Claude) and a run() that
// touches the database. The agent never writes SQL — it can only do what these functions allow,
// and every rule (working hours, no double booking, phone must match) is enforced here in code.
import { db } from "./db.js";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const pad = (n) => String(n).padStart(2, "0");

// "YYYY-MM-DDTHH:MM" in clinic-local time
export function localStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const toMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const parseDate = (s) => { const [y, mo, d] = s.split("-").map(Number); return new Date(y, mo - 1, d); };
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const normPhone = (p) => String(p || "").replace(/[^\d+]/g, "");

function doctorSlotsOn(doc, day) {
  if (!doc.work_days.split(",").map(Number).includes(day.getDay())) return [];
  const slots = [];
  const lunch = doc.lunch_start ? toMin(doc.lunch_start) : null;
  for (let m = toMin(doc.start_time); m + doc.slot_minutes <= toMin(doc.end_time); m += doc.slot_minutes) {
    if (lunch !== null && m < lunch + 60 && m + doc.slot_minutes > lunch) continue;
    slots.push(fromMin(m));
  }
  return slots;
}

function isValidSlot(doc, stamp) {
  const [d, t] = stamp.split("T");
  return doctorSlotsOn(doc, parseDate(d)).includes(t);
}

const addMinutes = (stamp, mins) => {
  const [d, t] = stamp.split("T");
  const dt = parseDate(d); dt.setMinutes(toMin(t) + mins);
  return localStamp(dt);
};

const getDoctor = (id) => db.prepare("SELECT * FROM doctors WHERE id = ?").get(id);

function apptView(a) {
  return {
    appointment_id: a.id, doctor: a.doctor_name, specialty: a.specialty,
    start_at: a.start_at, end_at: a.end_at, reason: a.reason, status: a.status,
    patient: a.patient_name,
  };
}
const APPT_SQL = `SELECT a.*, d.name AS doctor_name, d.specialty, p.name AS patient_name, p.phone
  FROM appointments a JOIN doctors d ON d.id = a.doctor_id JOIN patients p ON p.id = a.patient_id`;

// ---------- tool implementations ----------

const impl = {
  list_doctors({ specialty }) {
    let rows = db.prepare("SELECT * FROM doctors ORDER BY id").all();
    if (specialty) {
      const s = specialty.toLowerCase();
      rows = rows.filter((r) => r.specialty.toLowerCase().includes(s));
    }
    return rows.map((r) => ({
      doctor_id: r.id, name: r.name, specialty: r.specialty, treats: r.bio,
      days: r.work_days.split(",").map((n) => DAY_NAMES[n]).join(", "),
      hours: `${r.start_time}-${r.end_time}`, slot_minutes: r.slot_minutes, fee_inr: r.fee,
    }));
  },

  find_available_slots({ doctor_id, date_from, date_to }) {
    if (!DATE_RE.test(date_from)) throw new Error("date_from must be YYYY-MM-DD");
    const to = date_to && DATE_RE.test(date_to) ? date_to : date_from;
    const doc = getDoctor(doctor_id);
    if (!doc) throw new Error(`No doctor with id ${doctor_id}`);
    const now = localStamp();
    const taken = new Set(db.prepare(
      "SELECT start_at FROM appointments WHERE doctor_id = ? AND status = 'booked' AND start_at BETWEEN ? AND ?"
    ).all(doctor_id, `${date_from}T00:00`, `${to}T23:59`).map((r) => r.start_at));

    const days = [];
    const end = parseDate(to);
    for (let d = parseDate(date_from), i = 0; d <= end && i < 14; d.setDate(d.getDate() + 1), i++) {
      const ds = dateStr(d);
      const free = doctorSlotsOn(doc, d).filter((t) => `${ds}T${t}` > now && !taken.has(`${ds}T${t}`));
      days.push({ date: ds, weekday: DAY_NAMES[d.getDay()], free_slots: free, note: free.length ? undefined : (doctorSlotsOn(doc, d).length ? "fully booked or past" : "doctor not working") });
    }
    return { doctor: doc.name, slot_minutes: doc.slot_minutes, days };
  },

  book_appointment({ doctor_id, start_at, patient_name, phone, email, reason }) {
    if (!STAMP_RE.test(start_at)) throw new Error("start_at must be YYYY-MM-DDTHH:MM");
    const doc = getDoctor(doctor_id);
    if (!doc) throw new Error(`No doctor with id ${doctor_id}`);
    if (start_at <= localStamp()) throw new Error("That time is in the past.");
    if (!isValidSlot(doc, start_at)) throw new Error(`${start_at} is not one of ${doc.name}'s bookable slots. Call find_available_slots first.`);
    const ph = normPhone(phone);
    if (ph.replace("+", "").length < 7) throw new Error("A valid phone number is required.");

    db.exec("BEGIN");
    try {
      let patient = db.prepare("SELECT * FROM patients WHERE phone = ?").get(ph);
      if (!patient) {
        const r = db.prepare("INSERT INTO patients (name, phone, email) VALUES (?, ?, ?)").run(patient_name.trim(), ph, email || null);
        patient = { id: Number(r.lastInsertRowid), name: patient_name.trim() };
      }
      const r = db.prepare(
        "INSERT INTO appointments (doctor_id, patient_id, start_at, end_at, reason) VALUES (?, ?, ?, ?, ?)"
      ).run(doctor_id, patient.id, start_at, addMinutes(start_at, doc.slot_minutes), reason);
      db.exec("COMMIT");
      const appt = db.prepare(`${APPT_SQL} WHERE a.id = ?`).get(Number(r.lastInsertRowid));
      return { booked: true, ...apptView(appt), fee_inr: doc.fee };
    } catch (e) {
      db.exec("ROLLBACK");
      if (String(e.message).includes("UNIQUE")) throw new Error("Sorry, that slot was just taken. Pick another free slot.");
      throw e;
    }
  },

  find_my_appointments({ phone }) {
    const rows = db.prepare(`${APPT_SQL} WHERE p.phone = ? AND a.status = 'booked' AND a.start_at >= ? ORDER BY a.start_at`)
      .all(normPhone(phone), localStamp());
    return rows.length ? rows.map(apptView) : { message: "No upcoming appointments for this phone number." };
  },

  cancel_appointment({ appointment_id, phone }) {
    const a = db.prepare(`${APPT_SQL} WHERE a.id = ?`).get(appointment_id);
    if (!a || a.phone !== normPhone(phone)) throw new Error("No appointment with that id for this phone number.");
    if (a.status !== "booked") throw new Error("That appointment is already cancelled.");
    db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(appointment_id);
    return { cancelled: true, ...apptView({ ...a, status: "cancelled" }) };
  },

  reschedule_appointment({ appointment_id, phone, new_start_at }) {
    if (!STAMP_RE.test(new_start_at)) throw new Error("new_start_at must be YYYY-MM-DDTHH:MM");
    const a = db.prepare(`${APPT_SQL} WHERE a.id = ?`).get(appointment_id);
    if (!a || a.phone !== normPhone(phone) || a.status !== "booked") throw new Error("No active appointment with that id for this phone number.");
    const doc = getDoctor(a.doctor_id);
    if (new_start_at <= localStamp()) throw new Error("That time is in the past.");
    if (!isValidSlot(doc, new_start_at)) throw new Error(`${new_start_at} is not a bookable slot for ${doc.name}.`);
    try {
      db.prepare("UPDATE appointments SET start_at = ?, end_at = ? WHERE id = ?")
        .run(new_start_at, addMinutes(new_start_at, doc.slot_minutes), appointment_id);
    } catch (e) {
      if (String(e.message).includes("UNIQUE")) throw new Error("That new slot is already taken.");
      throw e;
    }
    return { rescheduled: true, ...apptView(db.prepare(`${APPT_SQL} WHERE a.id = ?`).get(appointment_id)) };
  },
};

// ---------- schemas sent to Claude ----------

const obj = (properties, required) => ({ type: "object", properties, required, additionalProperties: false });

export const toolDefs = [
  {
    name: "list_doctors",
    description: "List the clinic's doctors with specialty, what they treat, working days/hours and fee. Use this to pick the right doctor for the patient's problem.",
    input_schema: obj({ specialty: { type: "string", description: "Optional filter, e.g. 'derma' or 'cardio'" } }, []),
  },
  {
    name: "find_available_slots",
    description: "Get free appointment slots for one doctor across a date range (max 14 days). Always call this before offering or booking times.",
    input_schema: obj({
      doctor_id: { type: "integer" },
      date_from: { type: "string", description: "YYYY-MM-DD" },
      date_to: { type: "string", description: "YYYY-MM-DD, optional; defaults to date_from" },
    }, ["doctor_id", "date_from"]),
  },
  {
    name: "book_appointment",
    description: "Book a slot. Only call after the patient has explicitly confirmed the doctor, date, time, their name and phone number.",
    input_schema: obj({
      doctor_id: { type: "integer" },
      start_at: { type: "string", description: "Slot start, YYYY-MM-DDTHH:MM, exactly as returned by find_available_slots" },
      patient_name: { type: "string" },
      phone: { type: "string" },
      email: { type: "string" },
      reason: { type: "string", description: "Short reason for visit in the patient's words" },
    }, ["doctor_id", "start_at", "patient_name", "phone", "reason"]),
  },
  {
    name: "find_my_appointments",
    description: "Look up a patient's upcoming appointments by phone number.",
    input_schema: obj({ phone: { type: "string" } }, ["phone"]),
  },
  {
    name: "cancel_appointment",
    description: "Cancel an appointment. Requires the appointment id and the phone number it was booked with. Confirm with the patient first.",
    input_schema: obj({ appointment_id: { type: "integer" }, phone: { type: "string" } }, ["appointment_id", "phone"]),
  },
  {
    name: "reschedule_appointment",
    description: "Move an existing appointment to a new free slot with the same doctor. Check availability first and confirm with the patient.",
    input_schema: obj({
      appointment_id: { type: "integer" },
      phone: { type: "string" },
      new_start_at: { type: "string", description: "YYYY-MM-DDTHH:MM" },
    }, ["appointment_id", "phone", "new_start_at"]),
  },
];

// Runs a tool; errors come back as is_error results so the agent can recover and tell the patient.
export function runTool(name, input) {
  const fn = impl[name];
  if (!fn) return { ok: false, content: `Unknown tool ${name}` };
  try {
    return { ok: true, content: JSON.stringify(fn(input ?? {})) };
  } catch (e) {
    return { ok: false, content: `Error: ${e.message}` };
  }
}

// Used by the dashboard
export const dashboard = {
  doctors: () => impl.list_doctors({}),
  upcoming: () => db.prepare(`${APPT_SQL} WHERE a.start_at >= ? ORDER BY a.start_at LIMIT 100`).all(localStamp().slice(0, 10) + "T00:00")
    .map((a) => ({ ...apptView(a), phone: a.phone })),
  stats: () => db.prepare(`SELECT
      SUM(status='booked' AND start_at >= ?) AS upcoming,
      SUM(status='booked' AND substr(start_at,1,10) = ?) AS today,
      SUM(status='cancelled') AS cancelled,
      (SELECT COUNT(*) FROM patients) AS patients
    FROM appointments`).get(localStamp(), localStamp().slice(0, 10)),
  cancel: (id) => db.prepare("UPDATE appointments SET status='cancelled' WHERE id = ? AND status='booked'").run(id).changes,
};
