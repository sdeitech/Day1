import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CLINICIANS, type Clinician, type Specialty } from './data.ts';
import {
  addDays,
  addMinutes,
  clinicNow,
  daysBetween,
  isDate,
  isSlot,
  slotMinutes,
  toSlot,
  weekday,
  weekdayName,
} from './time.ts';

export type VisitMode = 'in_person' | 'telehealth';
export type PartOfDay = 'morning' | 'afternoon' | 'evening';

export interface Appointment {
  id: string;
  patientId: string;
  clinicianId: string;
  start: string;
  end: string;
  mode: VisitMode;
  reason: string;
  status: 'booked' | 'cancelled';
  createdAt: string;
}

export interface BookingRequest {
  clinicianId: string;
  slotStart: string;
  mode: VisitMode;
  reason: string;
}

export interface DaySlots {
  date: string;
  weekday: string;
  times: string[];
}

/** A problem the caller can fix (bad id, slot taken…). Safe to show the model. */
export class BookingError extends Error {}

const MAX_SEARCH_DAYS = 14;
const BOOKING_HORIZON_DAYS = 60;
const MAX_SLOTS_RETURNED = 60;
const LUNCH_START = 12 * 60;
const LUNCH_END = 13 * 60;

// Stand-in for other patients' bookings, so the sample diary isn't wide open.
const hash = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};
const takenByOthers = (clinicianId: string, slot: string): boolean =>
  hash(`${clinicianId}|${slot}`) % 10 < 4;

const inPartOfDay = (slot: string, part: PartOfDay | null): boolean => {
  if (!part) return true;
  const m = slotMinutes(slot);
  if (part === 'morning') return m < 12 * 60;
  if (part === 'afternoon') return m >= 12 * 60 && m < 17 * 60;
  return m >= 17 * 60;
};

export interface StoreOptions {
  /** JSON file to persist bookings in. Omit to keep them in memory. */
  filePath?: string;
  timeZone?: string;
  /** Injectable clock for tests. */
  now?: () => Date;
}

export class AppointmentStore {
  private appointments: Appointment[] = [];
  private readonly filePath: string | undefined;
  readonly timeZone: string;
  private readonly now: () => Date;

  constructor(options: StoreOptions = {}) {
    this.filePath = options.filePath;
    this.timeZone = options.timeZone ?? 'Australia/Sydney';
    this.now = options.now ?? (() => new Date());
    if (this.filePath && existsSync(this.filePath)) {
      this.appointments = JSON.parse(
        readFileSync(this.filePath, 'utf8'),
      ) as Appointment[];
    }
  }

  currentTime(): string {
    return clinicNow(this.timeZone, this.now());
  }

  today(): string {
    return this.currentTime().slice(0, 10);
  }

  getClinician(id: string): Clinician {
    const clinician = CLINICIANS.find(c => c.id === id);
    if (!clinician) {
      throw new BookingError(
        `No clinician with id "${id}". Use search_clinicians to get valid ids.`,
      );
    }
    return clinician;
  }

  searchClinicians(filter: {
    specialty: Specialty | null;
    name: string | null;
    suburb: string | null;
    telehealthOnly: boolean;
  }): Clinician[] {
    const name = filter.name?.trim().toLowerCase();
    const suburb = filter.suburb?.trim().toLowerCase();
    return CLINICIANS.filter(
      c =>
        (!filter.specialty || c.specialty === filter.specialty) &&
        (!name || c.name.toLowerCase().includes(name)) &&
        (!suburb ||
          c.suburb.toLowerCase().includes(suburb) ||
          c.clinic.toLowerCase().includes(suburb)) &&
        (!filter.telehealthOnly || c.telehealth),
    );
  }

  private isBooked(clinicianId: string, slot: string): boolean {
    return this.appointments.some(
      a =>
        a.status === 'booked' &&
        a.clinicianId === clinicianId &&
        a.start === slot,
    );
  }

  private slotsOn(clinician: Clinician, date: string): string[] {
    if (!clinician.workingDays.includes(weekday(date))) return [];
    const now = this.currentTime();
    const slots: string[] = [];
    for (
      let m = clinician.startHour * 60;
      m + clinician.slotMinutes <= clinician.endHour * 60;
      m += clinician.slotMinutes
    ) {
      const overlapsLunch =
        m < LUNCH_END && m + clinician.slotMinutes > LUNCH_START;
      const slot = toSlot(date, m);
      if (
        !overlapsLunch &&
        slot > now &&
        !takenByOthers(clinician.id, slot) &&
        !this.isBooked(clinician.id, slot)
      ) {
        slots.push(slot);
      }
    }
    return slots;
  }

  getAvailableSlots(
    clinicianId: string,
    fromDate: string,
    toDate: string,
    partOfDay: PartOfDay | null,
  ): { days: DaySlots[]; truncated: boolean } {
    const clinician = this.getClinician(clinicianId);
    if (!isDate(fromDate) || !isDate(toDate)) {
      throw new BookingError('Dates must be YYYY-MM-DD.');
    }
    const today = this.today();
    const from = fromDate < today ? today : fromDate;
    if (toDate < from) {
      throw new BookingError(
        `to_date is before from_date (today is ${today}; past dates cannot be searched).`,
      );
    }
    if (daysBetween(from, toDate) >= MAX_SEARCH_DAYS) {
      throw new BookingError(
        `Search at most ${MAX_SEARCH_DAYS} days at a time.`,
      );
    }
    if (daysBetween(today, from) > BOOKING_HORIZON_DAYS) {
      throw new BookingError(
        `Bookings open up to ${BOOKING_HORIZON_DAYS} days ahead.`,
      );
    }

    const days: DaySlots[] = [];
    let count = 0;
    let truncated = false;
    for (let date = from; date <= toDate; date = addDays(date, 1)) {
      const times = this.slotsOn(clinician, date)
        .filter(slot => inPartOfDay(slot, partOfDay))
        .map(slot => slot.slice(11));
      if (times.length === 0) continue;
      if (count + times.length > MAX_SLOTS_RETURNED) {
        truncated = true;
        break;
      }
      count += times.length;
      days.push({ date, weekday: weekdayName(date), times });
    }
    return { days, truncated };
  }

  /** Throws BookingError if this booking could not go ahead right now. */
  assertBookable(
    patientId: string,
    request: BookingRequest,
    ignoreAppointmentId?: string,
  ): Clinician {
    const clinician = this.getClinician(request.clinicianId);
    if (!isSlot(request.slotStart)) {
      throw new BookingError('slot_start must be YYYY-MM-DDTHH:mm.');
    }
    if (request.mode === 'telehealth' && !clinician.telehealth) {
      throw new BookingError(
        `${clinician.name} does not offer telehealth; use in_person or pick another clinician.`,
      );
    }
    const date = request.slotStart.slice(0, 10);
    if (daysBetween(this.today(), date) > BOOKING_HORIZON_DAYS) {
      throw new BookingError(
        `Bookings open up to ${BOOKING_HORIZON_DAYS} days ahead.`,
      );
    }
    if (!this.slotsOn(clinician, date).includes(request.slotStart)) {
      throw new BookingError(
        `${request.slotStart} is not an open slot for ${clinician.name}. Call get_available_slots again and offer current times.`,
      );
    }
    const end = addMinutes(request.slotStart, clinician.slotMinutes);
    const clash = this.appointments.find(
      a =>
        a.status === 'booked' &&
        a.patientId === patientId &&
        a.id !== ignoreAppointmentId &&
        a.start < end &&
        request.slotStart < a.end,
    );
    if (clash) {
      throw new BookingError(
        `The patient already has appointment ${clash.id} at ${clash.start}, which overlaps this time.`,
      );
    }
    return clinician;
  }

  book(patientId: string, request: BookingRequest): Appointment {
    const clinician = this.assertBookable(patientId, request);
    const appointment: Appointment = {
      id: `apt_${randomUUID().slice(0, 8)}`,
      patientId,
      clinicianId: clinician.id,
      start: request.slotStart,
      end: addMinutes(request.slotStart, clinician.slotMinutes),
      mode: request.mode,
      reason: request.reason.trim().slice(0, 300),
      status: 'booked',
      createdAt: this.now().toISOString(),
    };
    this.appointments.push(appointment);
    this.save();
    return appointment;
  }

  /** The patient's own upcoming booked appointment, or a BookingError. */
  getUpcoming(patientId: string, appointmentId: string): Appointment {
    const appointment = this.appointments.find(
      a => a.id === appointmentId && a.patientId === patientId,
    );
    if (!appointment) {
      throw new BookingError(
        `No appointment "${appointmentId}" for this patient. Use list_my_appointments to get valid ids.`,
      );
    }
    if (appointment.status !== 'booked') {
      throw new BookingError(`Appointment ${appointmentId} is already cancelled.`);
    }
    if (appointment.start <= this.currentTime()) {
      throw new BookingError(
        `Appointment ${appointmentId} has already started or passed and cannot be changed.`,
      );
    }
    return appointment;
  }

  cancel(patientId: string, appointmentId: string): Appointment {
    const appointment = this.getUpcoming(patientId, appointmentId);
    appointment.status = 'cancelled';
    this.save();
    return appointment;
  }

  reschedule(
    patientId: string,
    appointmentId: string,
    newSlotStart: string,
  ): Appointment {
    const appointment = this.getUpcoming(patientId, appointmentId);
    const clinician = this.assertBookable(
      patientId,
      {
        clinicianId: appointment.clinicianId,
        slotStart: newSlotStart,
        mode: appointment.mode,
        reason: appointment.reason,
      },
      appointment.id,
    );
    appointment.start = newSlotStart;
    appointment.end = addMinutes(newSlotStart, clinician.slotMinutes);
    this.save();
    return appointment;
  }

  list(patientId: string, includePastAndCancelled = false): Appointment[] {
    const now = this.currentTime();
    return this.appointments
      .filter(
        a =>
          a.patientId === patientId &&
          (includePastAndCancelled || (a.status === 'booked' && a.end > now)),
      )
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  private save(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(this.appointments, null, 2));
  }
}
