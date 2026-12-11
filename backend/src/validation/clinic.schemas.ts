import { z } from "zod";
import { email, idempotencyKey, isoDate, localDateTime, personName, phone, uuid } from "./common.schemas.js";

export const PatientDetailsSchema = z.object({
  fullName: personName,
  phone,
  email: email.optional(),
  dateOfBirth: isoDate.optional(),
});

export const ListDoctorsQuerySchema = z.object({
  specialization: z.string().trim().max(100).optional(),
  search: z.string().trim().max(100).optional(),
});

export const AvailabilityQuerySchema = z.object({
  date: isoDate,
});

export const DoctorIdParamsSchema = z.object({ doctorId: uuid });

export const BookAppointmentSchema = z.object({
  doctorId: uuid,
  startsAt: localDateTime,
  patient: PatientDetailsSchema,
  reason: z.string().trim().max(500).optional(),
});

export const AppointmentLookupSchema = z.object({
  referenceCode: z.string().trim().min(4).max(40).transform((v) => v.toUpperCase()),
  phone,
});

export const RescheduleAppointmentSchema = AppointmentLookupSchema.extend({
  newStartsAt: localDateTime,
});

export const CancelAppointmentSchema = AppointmentLookupSchema.extend({
  reason: z.string().trim().max(500).optional(),
});

export const ReferenceParamsSchema = z.object({ referenceCode: z.string().trim().min(4).max(40) });
export const PhoneQuerySchema = z.object({ phone });

export type PatientDetails = z.infer<typeof PatientDetailsSchema>;
export type BookAppointmentInput = z.infer<typeof BookAppointmentSchema> & { idempotencyKey?: string };
export type RescheduleAppointmentInput = z.infer<typeof RescheduleAppointmentSchema>;
export type CancelAppointmentInput = z.infer<typeof CancelAppointmentSchema>;
export type AppointmentLookupInput = z.infer<typeof AppointmentLookupSchema>;
export { idempotencyKey };
