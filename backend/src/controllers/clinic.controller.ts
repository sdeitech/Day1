import type { Request, Response } from "express";
import { validated } from "../middleware/validate.js";
import type { Services } from "../services/index.js";
import type {
  AppointmentLookupInput,
  BookAppointmentInput,
  CancelAppointmentInput,
  RescheduleAppointmentInput,
} from "../validation/clinic.schemas.js";

export function createClinicController({ clinic }: Services) {
  return {
    listSpecializations: async (_req: Request, res: Response) => {
      res.json({ specializations: await clinic.listSpecializations() });
    },
    listDoctors: async (_req: Request, res: Response) => {
      res.json({ doctors: await clinic.listDoctors(validated(res, "query")) });
    },
    getDoctor: async (_req: Request, res: Response) => {
      const { doctorId } = validated<{ doctorId: string }>(res, "params");
      res.json({ doctor: await clinic.getDoctor(doctorId) });
    },
    getAvailability: async (_req: Request, res: Response) => {
      const { doctorId } = validated<{ doctorId: string }>(res, "params");
      const { date } = validated<{ date: string }>(res, "query");
      res.json(await clinic.getAvailability(doctorId, date));
    },
    bookAppointment: async (_req: Request, res: Response) => {
      const input = validated<BookAppointmentInput>(res, "body");
      const { appointment, replayed } = await clinic.bookAppointment({ ...input, idempotencyKey: res.locals.idempotencyKey as string });
      res.status(replayed ? 200 : 201).json({ appointment });
    },
    trackAppointment: async (_req: Request, res: Response) => {
      const { referenceCode } = validated<{ referenceCode: string }>(res, "params");
      const { phone } = validated<{ phone: string }>(res, "query");
      res.json({ appointment: await clinic.trackAppointment({ referenceCode: referenceCode.toUpperCase(), phone } satisfies AppointmentLookupInput) });
    },
    rescheduleAppointment: async (_req: Request, res: Response) => {
      res.json({ appointment: await clinic.rescheduleAppointment(validated<RescheduleAppointmentInput>(res, "body")) });
    },
    cancelAppointment: async (_req: Request, res: Response) => {
      res.json({ appointment: await clinic.cancelAppointment(validated<CancelAppointmentInput>(res, "body")) });
    },
  };
}
