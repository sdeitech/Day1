/**
 * Clinic domain — the CAPABILITY layer.
 *
 * These tools are plain functions over the database. They hold no intelligence:
 * they do not decide when to run or in what order. That belongs to the
 * intelligence layer. Each does one narrow thing and returns structured JSON.
 */

import { tool } from "@langchain/core/tools";
import * as z from "zod";
import {
  createAppointment,
  findDoctors,
  getDoctor,
  listCities,
  listSpecialties,
  openSlots,
} from "./data.js";

const json = (value: unknown) => JSON.stringify(value, null, 2);

export const listSpecialtiesTool = tool(
  async () => json({ specialties: listSpecialties(), cities: listCities() }),
  {
    name: "clinic_list_specialties",
    description:
      "List the medical specialties and cities this clinic network covers. " +
      "Call this first when the user describes a symptom but not a specialty, " +
      "so you can map the symptom to a specialty that actually exists.",
    schema: z.object({}),
  },
);

export const findDoctorsTool = tool(
  async ({ specialty, city }: { specialty?: string; city?: string }) => {
    const matches = findDoctors({ specialty, city });
    if (matches.length === 0) {
      return json({
        found: 0,
        doctors: [],
        hint: `No match. Available specialties: ${listSpecialties().join(", ")}. Available cities: ${listCities().join(", ")}.`,
      });
    }
    return json({ found: matches.length, doctors: matches });
  },
  {
    name: "clinic_find_doctors",
    description:
      "Find doctors, optionally filtered by specialty and/or city. " +
      "Returns doctor ids you will need for checking availability and booking.",
    schema: z.object({
      specialty: z
        .string()
        .optional()
        .describe("e.g. 'Dentist', 'Dermatologist', 'Cardiologist'. Omit to list all."),
      city: z.string().optional().describe("e.g. 'Pune' or 'Mumbai'. Omit to search all cities."),
    }),
  },
);

export const checkAvailabilityTool = tool(
  async ({ doctorId, date }: { doctorId: string; date?: string }) => {
    const doctor = getDoctor(doctorId);
    if (!doctor) {
      return json({
        error: `Unknown doctorId '${doctorId}'. Call clinic_find_doctors first to get a valid id.`,
      });
    }
    const open = openSlots(doctorId, date);
    return json({
      doctor: { id: doctor.id, name: doctor.name, specialty: doctor.specialty, feeInr: doctor.feeInr },
      openSlots: open,
      note: open.length === 0 ? "No free slots for that filter. Try another date or another doctor." : undefined,
    });
  },
  {
    name: "clinic_check_availability",
    description:
      "List the free appointment slots for one doctor. " +
      "Returns slotIds. You must have a real slotId before you can book.",
    schema: z.object({
      doctorId: z.string().describe("Doctor id from clinic_find_doctors, e.g. 'doc_01'."),
      date: z.string().optional().describe("Optional YYYY-MM-DD filter."),
    }),
  },
);

export const bookAppointmentTool = tool(
  async ({
    doctorId,
    slotId,
    patientName,
    reason,
  }: {
    doctorId: string;
    slotId: string;
    patientName: string;
    reason?: string;
  }) => {
    const result = createAppointment({
      doctorId,
      slotId,
      patientName,
      reason: reason ?? "general consultation",
    });
    if (!result.ok) return json({ error: result.error });

    const doctor = getDoctor(doctorId)!;
    return json({
      status: "CONFIRMED",
      appointment: result.appointment,
      clinic: doctor.clinic,
      city: doctor.city,
      persisted: true,
    });
  },
  {
    name: "clinic_book_appointment",
    description:
      "COMMIT a clinic appointment. This writes to the database and cannot be undone here. " +
      "Only call it once you have a real doctorId, a real free slotId, and the patient's name — " +
      "and only after the user has confirmed those details.",
    schema: z.object({
      doctorId: z.string().describe("Doctor id, e.g. 'doc_01'."),
      slotId: z.string().describe("A free slotId from clinic_check_availability."),
      patientName: z.string().describe("Name the appointment is booked under."),
      reason: z.string().optional().describe("Short reason for the visit."),
    }),
  },
);

export const clinicTools = [
  listSpecialtiesTool,
  findDoctorsTool,
  checkAvailabilityTool,
  bookAppointmentTool,
];
