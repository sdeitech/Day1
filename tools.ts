/** Tool definitions the agent can call, and the dispatcher that runs them. */

import type Anthropic from "@anthropic-ai/sdk";
import * as db from "./clinic_db.ts";

// Tools that change the schedule. The agent loop asks the human at the
// terminal (the front-desk operator or the patient) to approve these.
export const WRITE_TOOLS = new Set([
  "register_patient",
  "book_appointment",
  "cancel_appointment",
  "reschedule_appointment",
]);

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
): Anthropic.Beta.BetaTool {
  return {
    name,
    description,
    strict: true,
    input_schema: { type: "object", properties, required, additionalProperties: false },
  };
}

const INT = { type: "integer" };
const STR = { type: "string" };

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  tool(
    "list_doctors",
    "List the clinic's doctors with specialty, working days and hours. " +
      "Pass an empty string for specialty to list everyone.",
    { specialty: { ...STR, description: "Filter, e.g. 'Cardio'. Empty string for all." } },
    ["specialty"],
  ),
  tool(
    "check_availability",
    "Get a doctor's free appointment slots on one date. Always call this before " +
      "offering times or booking; never guess a slot.",
    { doctor_id: INT, date: { ...STR, description: "YYYY-MM-DD" } },
    ["doctor_id", "date"],
  ),
  tool("find_patient", "Look up a registered patient by phone number.", { phone: STR }, ["phone"]),
  tool(
    "register_patient",
    "Register a new patient. Only after find_patient returned found=false.",
    { name: STR, phone: STR, dob: { ...STR, description: "Date of birth, YYYY-MM-DD" } },
    ["name", "phone", "dob"],
  ),
  tool(
    "book_appointment",
    "Book a free slot for a patient. Only after the patient has confirmed doctor, date and time.",
    {
      patient_id: INT,
      doctor_id: INT,
      start: { ...STR, description: "Slot exactly as returned by check_availability, 'YYYY-MM-DD HH:MM'" },
      reason: { ...STR, description: "Short reason for visit, in the patient's words" },
    },
    ["patient_id", "doctor_id", "start", "reason"],
  ),
  tool(
    "list_patient_appointments",
    "List a patient's active appointments.",
    { patient_id: INT, include_past: { type: "boolean" } },
    ["patient_id", "include_past"],
  ),
  tool(
    "cancel_appointment",
    "Cancel one of the patient's appointments, after they confirm which one.",
    { appointment_id: INT, patient_id: INT },
    ["appointment_id", "patient_id"],
  ),
  tool(
    "reschedule_appointment",
    "Move one of the patient's appointments to another free slot with the same doctor.",
    { appointment_id: INT, patient_id: INT, new_start: { ...STR, description: "'YYYY-MM-DD HH:MM'" } },
    ["appointment_id", "patient_id", "new_start"],
  ),
];

type Args = Record<string, any>;

const HANDLERS: Record<string, (c: db.DB, a: Args) => unknown> = {
  list_doctors: (c, a) => db.listDoctors(c, a.specialty || null),
  check_availability: (c, a) => db.checkAvailability(c, a.doctor_id, a.date),
  find_patient: (c, a) => db.findPatient(c, a.phone),
  register_patient: (c, a) => db.registerPatient(c, a.name, a.phone, a.dob),
  book_appointment: (c, a) => db.bookAppointment(c, a.patient_id, a.doctor_id, a.start, a.reason),
  list_patient_appointments: (c, a) => db.listPatientAppointments(c, a.patient_id, a.include_past),
  cancel_appointment: (c, a) => db.cancelAppointment(c, a.appointment_id, a.patient_id),
  reschedule_appointment: (c, a) => db.rescheduleAppointment(c, a.appointment_id, a.patient_id, a.new_start),
};

/** Run a tool. Returns [jsonText, isError]. */
export function runTool(conn: db.DB, name: string, args: Args): [string, boolean] {
  const handler = HANDLERS[name];
  if (!handler) return [JSON.stringify({ error: `Unknown tool ${name}` }), true];
  try {
    return [JSON.stringify(handler(conn, args)), false];
  } catch (e) {
    if (e instanceof db.BookingError) return [JSON.stringify({ error: e.message }), true];
    throw e;
  }
}
