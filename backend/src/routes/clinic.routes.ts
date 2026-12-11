import { Router } from "express";
import { createClinicController } from "../controllers/clinic.controller.js";
import { idempotent } from "../middleware/idempotency.js";
import { validate } from "../middleware/validate.js";
import type { Services } from "../services/index.js";
import {
  AvailabilityQuerySchema,
  BookAppointmentSchema,
  CancelAppointmentSchema,
  DoctorIdParamsSchema,
  ListDoctorsQuerySchema,
  PhoneQuerySchema,
  ReferenceParamsSchema,
  RescheduleAppointmentSchema,
} from "../validation/clinic.schemas.js";

export function clinicRoutes(services: Services): Router {
  const c = createClinicController(services);
  const r = Router();
  r.get("/specializations", c.listSpecializations);
  r.get("/doctors", validate("query", ListDoctorsQuerySchema), c.listDoctors);
  r.get("/doctors/:doctorId", validate("params", DoctorIdParamsSchema), c.getDoctor);
  r.get("/doctors/:doctorId/availability", validate("params", DoctorIdParamsSchema), validate("query", AvailabilityQuerySchema), c.getAvailability);
  r.post("/appointments", validate("body", BookAppointmentSchema), idempotent("clinic.book", services.idempotency), c.bookAppointment);
  r.get("/appointments/:referenceCode", validate("params", ReferenceParamsSchema), validate("query", PhoneQuerySchema), c.trackAppointment);
  r.post("/appointments/reschedule", validate("body", RescheduleAppointmentSchema), c.rescheduleAppointment);
  r.post("/appointments/cancel", validate("body", CancelAppointmentSchema), c.cancelAppointment);
  return r;
}
