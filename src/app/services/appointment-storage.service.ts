import { Injectable, computed, signal } from '@angular/core';
import { Appointment, NewAppointment } from '../models/appointment.model';
import { newId } from '../models/chat.models';

export const APPOINTMENTS_STORAGE_KEY = 'india-ai-agent.appointments.v1';

export type BookingResult =
  | { ok: true; appointment: Appointment }
  | { ok: false; reason: 'SLOT_TAKEN'; conflict: Appointment }
  | { ok: false; reason: 'LIMIT_REACHED' | 'STORAGE_ERROR'; message: string };

/** All appointment persistence lives here, so swapping localStorage for a real backend later is one file. */
@Injectable({ providedIn: 'root' })
export class AppointmentStorageService {
  private readonly _appointments = signal<Appointment[]>(this.read());

  /** Live, sorted list for the UI. */
  readonly appointments = computed(() =>
    [...this._appointments()].sort((a, b) => `${a.date} ${a.timeSlot}`.localeCompare(`${b.date} ${b.timeSlot}`)),
  );

  list(date?: string): Appointment[] {
    const all = this.appointments();
    return date ? all.filter((a) => a.date === date) : all;
  }

  findConflict(date: string, timeSlot: string): Appointment | undefined {
    return this.read().find((a) => a.date === date && a.timeSlot === timeSlot);
  }

  /** Atomic check-and-save. Re-reads storage so bookings from another tab are respected. */
  book(input: NewAppointment, maxAppointments = Infinity): BookingResult {
    const current = this.read();
    const conflict = current.find((a) => a.date === input.date && a.timeSlot === input.timeSlot);
    if (conflict) return { ok: false, reason: 'SLOT_TAKEN', conflict };
    if (current.length >= maxAppointments) {
      return { ok: false, reason: 'LIMIT_REACHED', message: `Maximum of ${maxAppointments} appointments reached.` };
    }
    const appointment: Appointment = {
      id: newId(),
      title: input.title,
      attendeeName: input.attendeeName,
      date: input.date,
      timeSlot: input.timeSlot,
      ...(input.notes ? { notes: input.notes } : {}),
      createdAt: new Date().toISOString(),
    };
    try {
      this.write([...current, appointment]);
    } catch {
      return { ok: false, reason: 'STORAGE_ERROR', message: 'Browser storage is full or unavailable.' };
    }
    return { ok: true, appointment };
  }

  remove(id: string): void {
    this.write(this.read().filter((a) => a.id !== id));
  }

  clear(): void {
    localStorage.removeItem(APPOINTMENTS_STORAGE_KEY);
    this._appointments.set([]);
  }

  private read(): Appointment[] {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(APPOINTMENTS_STORAGE_KEY) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter(isAppointment) : [];
    } catch {
      return []; // corrupted storage should never crash the app
    }
  }

  private write(list: Appointment[]): void {
    localStorage.setItem(APPOINTMENTS_STORAGE_KEY, JSON.stringify(list));
    this._appointments.set(list);
  }
}

function isAppointment(v: unknown): v is Appointment {
  const a = v as Appointment;
  return !!a && typeof a.id === 'string' && typeof a.date === 'string' && typeof a.timeSlot === 'string' && typeof a.title === 'string';
}
