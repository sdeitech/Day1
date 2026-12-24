import { load, save, nextId } from "../store.js";
import { parseDate, isPast, validPhone, requireFields, ToolError } from "./common.js";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function findDoctor(id) {
  const doc = load().clinic.doctors.find((d) => d.id === id);
  if (!doc) throw new ToolError(`No doctor with id "${id}". Use list_doctors to get valid ids.`);
  return doc;
}

function freeSlots(doc, date) {
  const d = parseDate(date);
  if (!d) throw new ToolError(`Invalid date "${date}". Use YYYY-MM-DD.`);
  if (!doc.days.includes(d.getUTCDay())) return [];
  const taken = new Set(
    load().clinic.appointments
      .filter((a) => a.doctor_id === doc.id && a.date === date && a.status === "confirmed")
      .map((a) => a.time),
  );
  return doc.hours.filter((h) => !taken.has(h));
}

export const clinicTools = [
  {
    name: "list_doctors",
    description: "List the clinic's doctors with specialty, consultation fee and working days. Optionally filter by specialty (e.g. 'dentist', 'skin').",
    input_schema: {
      type: "object",
      properties: { specialty: { type: "string", description: "Optional free-text specialty filter." } },
    },
    run({ specialty }) {
      const q = (specialty || "").toLowerCase();
      return load().clinic.doctors
        .filter((d) => !q || d.specialty.toLowerCase().includes(q) || q.includes(d.specialty.toLowerCase()))
        .map((d) => ({ id: d.id, name: d.name, specialty: d.specialty, fee: d.fee, working_days: d.days.map((n) => DAY_NAMES[n]) }));
    },
  },
  {
    name: "check_availability",
    description: "Get free appointment time slots for a doctor on a given date.",
    input_schema: {
      type: "object",
      properties: {
        doctor_id: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["doctor_id", "date"],
    },
    run({ doctor_id, date }) {
      const doc = findDoctor(doctor_id);
      if (isPast(date)) throw new ToolError("That date is in the past.");
      const slots = freeSlots(doc, date);
      return {
        doctor: doc.name,
        date,
        free_slots: slots,
        note: slots.length ? undefined : `${doc.name} does not work that day or is fully booked. Works on: ${doc.days.map((n) => DAY_NAMES[n]).join(", ")}.`,
      };
    },
  },
  {
    name: "book_appointment",
    description: "Book a confirmed appointment. Only call after the patient has given name, phone, doctor, date, time and reason, and has confirmed the summary.",
    input_schema: {
      type: "object",
      properties: {
        patient_name: { type: "string" },
        phone: { type: "string" },
        doctor_id: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM, must be one of the free slots" },
        reason: { type: "string", description: "Short reason for visit" },
      },
      required: ["patient_name", "phone", "doctor_id", "date", "time", "reason"],
    },
    run(input) {
      requireFields(input, ["patient_name", "phone", "doctor_id", "date", "time", "reason"]);
      if (!validPhone(input.phone)) throw new ToolError("Phone number looks invalid (need at least 10 digits).");
      const doc = findDoctor(input.doctor_id);
      if (isPast(input.date)) throw new ToolError("That date is in the past.");
      if (!freeSlots(doc, input.date).includes(input.time)) throw new ToolError(`Slot ${input.time} on ${input.date} is not available for ${doc.name}.`);
      const appt = {
        id: `APT-${nextId("appointment")}`,
        patient_name: input.patient_name,
        phone: input.phone,
        doctor_id: doc.id,
        doctor: doc.name,
        specialty: doc.specialty,
        date: input.date,
        time: input.time,
        reason: input.reason,
        fee: doc.fee,
        status: "confirmed",
        created_at: new Date().toISOString(),
      };
      load().clinic.appointments.push(appt);
      save();
      return appt;
    },
  },
  {
    name: "find_appointments",
    description: "Look up appointments by appointment id or patient phone number.",
    input_schema: {
      type: "object",
      properties: { appointment_id: { type: "string" }, phone: { type: "string" } },
    },
    run({ appointment_id, phone }) {
      if (!appointment_id && !phone) throw new ToolError("Provide appointment_id or phone.");
      const digits = phone ? phone.replace(/\D/g, "") : null;
      return load().clinic.appointments.filter(
        (a) => (appointment_id && a.id.toLowerCase() === appointment_id.toLowerCase()) || (digits && a.phone.replace(/\D/g, "") === digits),
      );
    },
  },
  {
    name: "cancel_appointment",
    description: "Cancel an appointment by id. Only call after the user confirms the cancellation.",
    input_schema: {
      type: "object",
      properties: { appointment_id: { type: "string" } },
      required: ["appointment_id"],
    },
    run({ appointment_id }) {
      const a = load().clinic.appointments.find((x) => x.id.toLowerCase() === String(appointment_id).toLowerCase());
      if (!a) throw new ToolError(`Appointment ${appointment_id} not found.`);
      if (a.status === "cancelled") return { ...a, note: "Already cancelled." };
      a.status = "cancelled";
      save();
      return a;
    },
  },
];
