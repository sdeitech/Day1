import type { Db, DbOrTx } from "../config/database.js";
import { env } from "../config/env.js";
import type { Prisma } from "../generated/prisma/client.js";
import { AppError, isUniqueViolation, notFound } from "../utils/errors.js";
import { newAppointmentReference } from "../utils/codes.js";
import { formatMoney } from "../utils/money.js";
import { maskEmail, maskPhone, normalizePhone } from "../utils/phone.js";
import {
  addDays,
  addMinutes,
  businessNow,
  formatLocalDateTime,
  parseDate,
  parseLocalDateTime,
  startOfDay,
  toDateString,
  toLocalDateTimeString,
} from "../utils/time.js";
import type {
  AppointmentLookupInput,
  BookAppointmentInput,
  CancelAppointmentInput,
  PatientDetails,
  RescheduleAppointmentInput,
} from "../validation/clinic.schemas.js";

const ACTIVE_STATUSES = ["BOOKED", "RESCHEDULED"] as const;
/** How far ahead patients may book. */
const BOOKING_HORIZON_DAYS = 60;

export interface Slot {
  startsAt: string; // YYYY-MM-DDTHH:mm business-local
  endsAt: string;
  label: string;
}

export interface DoctorDto {
  id: string;
  fullName: string;
  specialization: string;
  bio: string | null;
  consultationFee: string;
  consultationFeeCents: number;
  isDemo: boolean;
}

export interface AppointmentDto {
  referenceCode: string;
  status: string;
  doctor: { id: string; fullName: string; specialization: string };
  startsAt: string;
  endsAt: string;
  when: string;
  reason: string | null;
  patient: { fullName: string; phone: string; email: string | null };
  consultationFee: string;
  isDemo: boolean;
  createdAt: string;
}

const appointmentInclude = {
  doctor: { include: { specialization: true } },
  patient: true,
} satisfies Prisma.AppointmentInclude;

type AppointmentWithRelations = Prisma.AppointmentGetPayload<{ include: typeof appointmentInclude }>;

const doctorSlotKey = (doctorId: string, startsAt: Date): string => `${doctorId}|${startsAt.toISOString()}`;
const patientSlotKey = (patientId: string, startsAt: Date): string => `${patientId}|${startsAt.toISOString()}`;

export class ClinicService {
  constructor(private readonly db: Db) {}

  async listSpecializations(): Promise<Array<{ id: string; name: string; description: string | null; doctorCount: number }>> {
    const rows = await this.db.specialization.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { doctors: { where: { isActive: true } } } } },
    });
    return rows.map((s) => ({ id: s.id, name: s.name, description: s.description, doctorCount: s._count.doctors }));
  }

  async listDoctors(filter: { specialization?: string; search?: string } = {}): Promise<DoctorDto[]> {
    const doctors = await this.db.doctor.findMany({
      where: {
        isActive: true,
        ...(filter.specialization
          ? { specialization: { name: { contains: filter.specialization, mode: "insensitive" } } }
          : {}),
        ...(filter.search ? { fullName: { contains: filter.search, mode: "insensitive" } } : {}),
      },
      include: { specialization: true },
      orderBy: { fullName: "asc" },
    });
    return doctors.map(toDoctorDto);
  }

  async getDoctor(doctorId: string): Promise<DoctorDto> {
    return this.getDoctorFrom(this.db, doctorId);
  }

  /** Real-time free slots for a doctor on a date, computed from schedule, time off and live bookings. */
  async getAvailability(doctorId: string, dateStr: string, db: DbOrTx = this.db): Promise<{ doctor: DoctorDto; date: string; slots: Slot[] }> {
    const doctor = await this.getDoctorFrom(db, doctorId);
    let day: Date;
    try {
      day = parseDate(dateStr);
    } catch (e) {
      throw new AppError("VALIDATION_ERROR", (e as Error).message);
    }
    const now = businessNow();
    const today = startOfDay(now);
    if (day < today) throw new AppError("VALIDATION_ERROR", "That date is in the past. Please choose today or a future date.");
    if (day > addDays(today, BOOKING_HORIZON_DAYS)) {
      throw new AppError("VALIDATION_ERROR", `Appointments can be booked at most ${BOOKING_HORIZON_DAYS} days ahead.`);
    }

    const dayEnd = addDays(day, 1);
    const [schedule, timeOff, booked] = await Promise.all([
      db.doctorAvailability.findMany({ where: { doctorId, dayOfWeek: day.getUTCDay() }, orderBy: { startMinute: "asc" } }),
      db.doctorTimeOff.findMany({ where: { doctorId, startsAt: { lt: dayEnd }, endsAt: { gt: day } } }),
      db.appointment.findMany({
        where: { doctorId, status: { in: [...ACTIVE_STATUSES] }, startsAt: { lt: dayEnd }, endsAt: { gt: day } },
        select: { startsAt: true, endsAt: true },
      }),
    ]);

    const slots: Slot[] = [];
    for (const block of schedule) {
      for (let m = block.startMinute; m + block.slotMinutes <= block.endMinute; m += block.slotMinutes) {
        const start = addMinutes(day, m);
        const end = addMinutes(start, block.slotMinutes);
        if (start <= now) continue;
        const overlaps = (r: { startsAt: Date; endsAt: Date }): boolean => r.startsAt < end && r.endsAt > start;
        if (timeOff.some(overlaps) || booked.some(overlaps)) continue;
        slots.push({ startsAt: toLocalDateTimeString(start), endsAt: toLocalDateTimeString(end), label: formatLocalDateTime(start) });
      }
    }
    return { doctor, date: toDateString(day), slots };
  }

  private async getDoctorFrom(db: DbOrTx, doctorId: string): Promise<DoctorDto> {
    const d = await db.doctor.findFirst({ where: { id: doctorId, isActive: true }, include: { specialization: true } });
    if (!d) throw notFound("Doctor");
    return toDoctorDto(d);
  }

  /** Throws SLOT_UNAVAILABLE unless `startsAt` is a currently free slot. Returns the slot. */
  async assertSlotBookable(doctorId: string, startsAtStr: string, db: DbOrTx = this.db): Promise<{ slot: Slot; doctor: DoctorDto }> {
    let startsAt: Date;
    try {
      startsAt = parseLocalDateTime(startsAtStr);
    } catch (e) {
      throw new AppError("VALIDATION_ERROR", (e as Error).message);
    }
    const date = toDateString(startsAt);
    const availability = await this.getAvailability(doctorId, date, db);
    const wanted = toLocalDateTimeString(startsAt);
    const slot = availability.slots.find((s) => s.startsAt === wanted);
    if (!slot) {
      throw new AppError("SLOT_UNAVAILABLE", `${formatLocalDateTime(startsAt)} is not available with ${availability.doctor.fullName}.`, 409, {
        alternatives: availability.slots.slice(0, 6),
      });
    }
    return { slot, doctor: availability.doctor };
  }

  /**
   * Books an appointment inside a transaction. Double-booking is prevented by the
   * slot check plus UNIQUE constraints on the active slot keys (race-safe).
   * Repeating a call with the same idempotency key returns the original appointment.
   */
  async bookAppointment(input: BookAppointmentInput): Promise<{ appointment: AppointmentDto; replayed: boolean }> {
    if (input.idempotencyKey) {
      const existing = await this.db.appointment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: appointmentInclude });
      if (existing) return { appointment: toAppointmentDto(existing), replayed: true };
    }

    try {
      const created = await this.db.$transaction(async (tx) => {
        const { slot } = await this.assertSlotBookable(input.doctorId, input.startsAt, tx);
        const patient = await upsertPatient(tx, input.patient);
        const startsAt = parseLocalDateTime(slot.startsAt);
        const endsAt = parseLocalDateTime(slot.endsAt);
        return tx.appointment.create({
          data: {
            referenceCode: newAppointmentReference(env.DEMO_MODE),
            doctorId: input.doctorId,
            patientId: patient.id,
            startsAt,
            endsAt,
            status: "BOOKED",
            reason: input.reason ?? null,
            doctorSlotKey: doctorSlotKey(input.doctorId, startsAt),
            patientSlotKey: patientSlotKey(patient.id, startsAt),
            idempotencyKey: input.idempotencyKey ?? null,
            isDemo: env.DEMO_MODE,
          },
          include: appointmentInclude,
        });
      });
      return { appointment: toAppointmentDto(created), replayed: false };
    } catch (error) {
      if (isUniqueViolation(error, "idempotencyKey") && input.idempotencyKey) {
        const existing = await this.db.appointment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: appointmentInclude });
        if (existing) return { appointment: toAppointmentDto(existing), replayed: true };
      }
      throw mapBookingConflict(error);
    }
  }

  async rescheduleAppointment(input: RescheduleAppointmentInput): Promise<AppointmentDto> {
    try {
      const updated = await this.db.$transaction(async (tx) => {
        const appt = await findOwnedAppointment(tx, input);
        assertActive(appt);
        if (appt.startsAt <= businessNow()) throw new AppError("INVALID_STATE", "Past appointments cannot be rescheduled.", 409);
        const { slot } = await this.assertSlotBookable(appt.doctorId, input.newStartsAt, tx);
        const startsAt = parseLocalDateTime(slot.startsAt);
        const endsAt = parseLocalDateTime(slot.endsAt);
        const result = await tx.appointment.updateMany({
          where: { id: appt.id, status: { in: [...ACTIVE_STATUSES] }, updatedAt: appt.updatedAt },
          data: {
            startsAt,
            endsAt,
            status: "RESCHEDULED",
            doctorSlotKey: doctorSlotKey(appt.doctorId, startsAt),
            patientSlotKey: patientSlotKey(appt.patientId, startsAt),
            rescheduleCount: { increment: 1 },
          },
        });
        if (result.count !== 1) throw new AppError("INVALID_STATE", "The appointment was changed by another request. Please try again.", 409);
        return tx.appointment.findUniqueOrThrow({ where: { id: appt.id }, include: appointmentInclude });
      });
      return toAppointmentDto(updated);
    } catch (error) {
      throw mapBookingConflict(error);
    }
  }

  async cancelAppointment(input: CancelAppointmentInput): Promise<AppointmentDto> {
    const updated = await this.db.$transaction(async (tx) => {
      const appt = await findOwnedAppointment(tx, input);
      assertActive(appt);
      const result = await tx.appointment.updateMany({
        where: { id: appt.id, status: { in: [...ACTIVE_STATUSES] } },
        data: {
          status: "CANCELLED",
          doctorSlotKey: null,
          patientSlotKey: null,
          cancelledAt: new Date(),
          cancellationReason: input.reason ?? null,
        },
      });
      if (result.count !== 1) throw new AppError("INVALID_STATE", "This appointment is no longer active.", 409);
      return tx.appointment.findUniqueOrThrow({ where: { id: appt.id }, include: appointmentInclude });
    });
    return toAppointmentDto(updated);
  }

  /** Lookup requires reference code AND the patient's phone, so codes alone don't leak patient data. */
  async trackAppointment(input: AppointmentLookupInput): Promise<AppointmentDto> {
    return toAppointmentDto(await findOwnedAppointment(this.db, input));
  }

  /** Validates a booking without writing anything; used to build the confirmation summary. */
  async previewBooking(input: BookAppointmentInput): Promise<{ doctor: DoctorDto; slot: Slot; patient: PatientDetails }> {
    const { slot, doctor } = await this.assertSlotBookable(input.doctorId, input.startsAt);
    if (input.patient.dateOfBirth) {
      const dob = parseDate(input.patient.dateOfBirth);
      if (dob > businessNow()) throw new AppError("VALIDATION_ERROR", "Date of birth cannot be in the future.");
    }
    return { doctor, slot, patient: input.patient };
  }

  async previewReschedule(input: RescheduleAppointmentInput): Promise<{ appointment: AppointmentDto; slot: Slot }> {
    const appt = await findOwnedAppointment(this.db, input);
    assertActive(appt);
    const { slot } = await this.assertSlotBookable(appt.doctorId, input.newStartsAt);
    return { appointment: toAppointmentDto(appt), slot };
  }

  async previewCancel(input: AppointmentLookupInput): Promise<AppointmentDto> {
    const appt = await findOwnedAppointment(this.db, input);
    assertActive(appt);
    return toAppointmentDto(appt);
  }
}

function toDoctorDto(d: Prisma.DoctorGetPayload<{ include: { specialization: true } }>): DoctorDto {
  return {
    id: d.id,
    fullName: d.fullName,
    specialization: d.specialization.name,
    bio: d.bio,
    consultationFee: formatMoney(d.consultationFeeCents),
    consultationFeeCents: d.consultationFeeCents,
    isDemo: d.isDemo,
  };
}

async function upsertPatient(tx: DbOrTx, details: PatientDetails) {
  const phone = normalizePhone(details.phone);
  return tx.patient.upsert({
    where: { phone },
    create: {
      fullName: details.fullName,
      phone,
      email: details.email ?? null,
      dateOfBirth: details.dateOfBirth ? parseDate(details.dateOfBirth) : null,
    },
    update: {
      fullName: details.fullName,
      ...(details.email ? { email: details.email } : {}),
      ...(details.dateOfBirth ? { dateOfBirth: parseDate(details.dateOfBirth) } : {}),
    },
  });
}

async function findOwnedAppointment(db: DbOrTx, input: AppointmentLookupInput): Promise<AppointmentWithRelations> {
  const appt = await db.appointment.findUnique({ where: { referenceCode: input.referenceCode.toUpperCase() }, include: appointmentInclude });
  // Same error for "unknown code" and "wrong phone" so codes cannot be enumerated.
  if (!appt || appt.patient.phone !== normalizePhone(input.phone)) {
    throw new AppError("VERIFICATION_FAILED", "No appointment matches that reference code and phone number.", 404);
  }
  return appt;
}

function assertActive(appt: AppointmentWithRelations): void {
  if (!(ACTIVE_STATUSES as readonly string[]).includes(appt.status)) {
    throw new AppError("INVALID_STATE", `This appointment is ${appt.status.toLowerCase()} and can no longer be changed.`, 409);
  }
}

function mapBookingConflict(error: unknown): unknown {
  if (isUniqueViolation(error, "doctorSlotKey")) {
    return new AppError("SLOT_UNAVAILABLE", "Sorry, that slot was just taken. Please choose another time.", 409);
  }
  if (isUniqueViolation(error, "patientSlotKey")) {
    return new AppError("DUPLICATE_APPOINTMENT", "This patient already has an appointment at that time.", 409);
  }
  return error;
}

export function toAppointmentDto(a: AppointmentWithRelations, options: { maskContact?: boolean } = {}): AppointmentDto {
  const mask = options.maskContact ?? true;
  return {
    referenceCode: a.referenceCode,
    status: a.status,
    doctor: { id: a.doctor.id, fullName: a.doctor.fullName, specialization: a.doctor.specialization.name },
    startsAt: toLocalDateTimeString(a.startsAt),
    endsAt: toLocalDateTimeString(a.endsAt),
    when: formatLocalDateTime(a.startsAt),
    reason: a.reason,
    patient: {
      fullName: a.patient.fullName,
      phone: mask ? maskPhone(a.patient.phone) : a.patient.phone,
      email: mask ? maskEmail(a.patient.email) : a.patient.email,
    },
    consultationFee: formatMoney(a.doctor.consultationFeeCents),
    isDemo: a.isDemo,
    createdAt: a.createdAt.toISOString(),
  };
}
