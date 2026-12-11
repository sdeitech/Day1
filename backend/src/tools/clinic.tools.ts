import { z } from "zod";
import { AppointmentLookupSchema, BookAppointmentSchema, CancelAppointmentSchema, RescheduleAppointmentSchema } from "../validation/clinic.schemas.js";
import { isoDate, uuid } from "../validation/common.schemas.js";
import { defineTool } from "./types.js";

const CONFIRM_HINT =
  "Nothing has been booked yet. Show the user this summary and ask them to explicitly confirm (they can reply 'yes' or press Confirm).";

export const clinicTools = [
  defineTool({
    name: "list_specializations",
    business: "CLINIC",
    description: "CareWell Clinic: list medical specializations offered and how many doctors practise each.",
    schema: z.object({}),
    handler: async (_args, { services }) => ({ specializations: await services.clinic.listSpecializations() }),
  }),
  defineTool({
    name: "list_doctors",
    business: "CLINIC",
    description:
      "CareWell Clinic: list active doctors with their id, specialization and consultation fee. Optionally filter by specialization (e.g. 'cardio') or doctor name. Use the returned id for availability and booking.",
    schema: z.object({
      specialization: z.string().max(100).optional().describe("Specialization name or part of it"),
      search: z.string().max(100).optional().describe("Part of the doctor's name"),
    }),
    handler: async (args, { services }) => ({ doctors: await services.clinic.listDoctors(args) }),
  }),
  defineTool({
    name: "check_doctor_availability",
    business: "CLINIC",
    description:
      "CareWell Clinic: real-time free appointment slots for one doctor on one date. Only offer slots returned here. Slot times are business-local 'YYYY-MM-DDTHH:mm'.",
    schema: z.object({ doctorId: uuid.describe("Doctor id from list_doctors"), date: isoDate }),
    handler: async (args, { services }) => {
      const result = await services.clinic.getAvailability(args.doctorId, args.date);
      return {
        doctor: { id: result.doctor.id, fullName: result.doctor.fullName, specialization: result.doctor.specialization },
        date: result.date,
        slots: result.slots,
        message: result.slots.length === 0 ? "No free slots on this date. Suggest another date." : undefined,
      };
    },
  }),
  defineTool({
    name: "prepare_appointment_booking",
    business: "CLINIC",
    description:
      "CareWell Clinic: validate a new appointment against live availability and create a booking SUMMARY awaiting the user's confirmation. Does NOT book. Requires doctorId, startsAt (an exact slot from check_doctor_availability) and patient fullName + phone (email/dateOfBirth optional).",
    schema: BookAppointmentSchema,
    handler: async (args, ctx) => {
      const action = await ctx.services.pendingActions.prepareAppointment(ctx.conversationId, args);
      ctx.turn.pendingAction = action;
      return { pendingActionId: action.id, status: "AWAITING_USER_CONFIRMATION", summary: action.summary, instructions: CONFIRM_HINT };
    },
  }),
  defineTool({
    name: "track_appointment",
    business: "CLINIC",
    description: "CareWell Clinic: look up an existing appointment. Requires the reference code (e.g. CW-ABC123) and the phone number used when booking.",
    schema: AppointmentLookupSchema,
    handler: async (args, { services }) => ({ appointment: await services.clinic.trackAppointment(args) }),
  }),
  defineTool({
    name: "prepare_appointment_reschedule",
    business: "CLINIC",
    description:
      "CareWell Clinic: prepare moving an existing appointment to a new free slot with the same doctor. Creates a SUMMARY awaiting confirmation; does NOT reschedule. Check availability first.",
    schema: RescheduleAppointmentSchema,
    handler: async (args, ctx) => {
      const action = await ctx.services.pendingActions.prepareReschedule(ctx.conversationId, args);
      ctx.turn.pendingAction = action;
      return { pendingActionId: action.id, status: "AWAITING_USER_CONFIRMATION", summary: action.summary, instructions: CONFIRM_HINT };
    },
  }),
  defineTool({
    name: "prepare_appointment_cancellation",
    business: "CLINIC",
    description:
      "CareWell Clinic: prepare cancelling an existing appointment (reference code + phone). Creates a SUMMARY awaiting confirmation; does NOT cancel.",
    schema: CancelAppointmentSchema,
    handler: async (args, ctx) => {
      const action = await ctx.services.pendingActions.prepareAppointmentCancellation(ctx.conversationId, args);
      ctx.turn.pendingAction = action;
      return { pendingActionId: action.id, status: "AWAITING_USER_CONFIRMATION", summary: action.summary, instructions: CONFIRM_HINT };
    },
  }),
];
