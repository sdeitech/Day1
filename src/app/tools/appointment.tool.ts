import { inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { AppointmentStorageService } from '../services/appointment-storage.service';
import { addDaysIso, getIstNow, isValidIsoDate, normalizeTimeSlot } from '../utils/ist-time';
import { AgentTool } from './agent-tool';

const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';

export interface BookAppointmentArgs {
  title: string;
  attendeeName: string;
  date: string;
  timeSlot: string;
  notes?: string;
}

export interface GetAppointmentsArgs {
  date?: string;
}

export function bookAppointmentTool(): AgentTool<BookAppointmentArgs> {
  const storage = inject(AppointmentStorageService);
  const { maxAppointments, maxBookingDaysAhead } = environment.guardrails;

  return {
    name: 'bookAppointment',
    description:
      'Book an appointment in the user\'s local calendar. Only call this once you know the title, attendee name, date and time. ' +
      'If the slot is already taken the booking is NOT made and the conflict is returned — then ask the user for another time.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'What the appointment is for, e.g. "Dentist check-up"', maxLength: 100 },
        attendeeName: { type: 'string', description: 'Name of the person attending', maxLength: 60 },
        date: { type: 'string', description: 'Date in YYYY-MM-DD (IST)', pattern: DATE_PATTERN },
        timeSlot: { type: 'string', description: 'Start time in 24-hour HH:mm IST, e.g. "15:30"', maxLength: 10 },
        notes: { type: 'string', description: 'Optional extra notes', maxLength: 500 },
      },
      required: ['title', 'attendeeName', 'date', 'timeSlot'],
    },
    statusMessage: (a) => `Booking "${a.title}" on ${a.date} at ${a.timeSlot}…`,

    async execute(args) {
      const timeSlot = normalizeTimeSlot(args.timeSlot);
      if (!timeSlot) return { booked: false, error: `Invalid timeSlot "${args.timeSlot}". Use 24-hour HH:mm, e.g. "15:30".` };
      if (!isValidIsoDate(args.date)) return { booked: false, error: `Invalid date "${args.date}". Use a real date in YYYY-MM-DD.` };

      const now = getIstNow();
      if (args.date < now.date || (args.date === now.date && timeSlot <= now.time)) {
        return { booked: false, error: `${args.date} ${timeSlot} IST is in the past (now: ${now.date} ${now.time} IST).` };
      }
      const lastAllowed = addDaysIso(now.date, maxBookingDaysAhead);
      if (args.date > lastAllowed) {
        return { booked: false, error: `Bookings are only allowed up to ${maxBookingDaysAhead} days ahead (until ${lastAllowed}).` };
      }

      const result = storage.book(
        { title: args.title, attendeeName: args.attendeeName, date: args.date, timeSlot, notes: args.notes },
        maxAppointments,
      );
      if (result.ok) return { booked: true, appointment: result.appointment };
      if (result.reason === 'SLOT_TAKEN') {
        const c = result.conflict;
        return {
          booked: false,
          reason: 'SLOT_TAKEN',
          conflict: { title: c.title, attendeeName: c.attendeeName, date: c.date, timeSlot: c.timeSlot },
          instruction: 'Tell the user this slot is taken and ask them to choose a different time.',
        };
      }
      return { booked: false, reason: result.reason, error: result.message };
    },
  };
}

export function getAppointmentsTool(): AgentTool<GetAppointmentsArgs> {
  const storage = inject(AppointmentStorageService);
  return {
    name: 'getAppointments',
    description: 'List the user\'s saved appointments. Optionally filter by a single date (YYYY-MM-DD).',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Optional date filter in YYYY-MM-DD', pattern: DATE_PATTERN },
      },
    },
    statusMessage: ({ date }) => (date ? `Checking your schedule for ${date}…` : 'Checking your schedule…'),

    async execute({ date }) {
      const appointments = storage.list(date);
      return { date: date ?? 'all', count: appointments.length, appointments };
    },
  };
}
