import { AgentTool } from './tool.types';

export interface BookAppointmentArgs {
  title: string;
  attendeeName: string;
  date: string;
  timeSlot: string;
  notes?: string;
}

export const bookAppointmentTool: AgentTool<BookAppointmentArgs> = {
  name: 'bookAppointment',
  description:
    'Book a new appointment in browser localStorage. Checks whether the requested date and timeSlot are available; if already taken, returns the conflicting appointment instead of overwriting.',
  parameters: {
    type: 'OBJECT',
    properties: {
      title: {
        type: 'STRING',
        description: 'Short title or purpose of the appointment (e.g. "Dental Checkup", "Project Sync").',
      },
      attendeeName: {
        type: 'STRING',
        description: 'Name of the person attending or booking the appointment.',
      },
      date: {
        type: 'STRING',
        description: 'Appointment date in YYYY-MM-DD format (e.g. "2026-12-12").',
      },
      timeSlot: {
        type: 'STRING',
        description: 'Time slot for the appointment (e.g. "10:00 AM", "03:30 PM").',
      },
      notes: {
        type: 'STRING',
        description: 'Optional extra notes or agenda items.',
      },
    },
    required: ['title', 'attendeeName', 'date', 'timeSlot'],
  },
  statusLabel: (args) =>
    `Booking "${args.title || 'appointment'}" for ${args.date || 'selected date'}...`,
  async execute(args, { storage }) {
    if (!args.title?.trim() || !args.attendeeName?.trim() || !args.date?.trim() || !args.timeSlot?.trim()) {
      return {
        booked: false,
        error: 'Missing required fields: title, attendeeName, date, and timeSlot are all required.',
      };
    }

    const result = storage.bookAppointment({
      title: args.title,
      attendeeName: args.attendeeName,
      date: args.date,
      timeSlot: args.timeSlot,
      notes: args.notes,
    });

    if (!result.booked) {
      return {
        booked: false,
        conflict: true,
        message: `Slot conflict: ${args.date} at ${args.timeSlot} is already booked. Please ask the user for another time slot.`,
        existingAppointment: result.conflict,
      };
    }

    return {
      booked: true,
      conflict: false,
      message: 'Appointment confirmed and saved to browser localStorage.',
      appointment: result.appointment,
    };
  },
};

export const getAppointmentsTool: AgentTool<{ date?: string }> = {
  name: 'getAppointments',
  description:
    'Retrieve saved appointments from browser localStorage, optionally filtered by a specific date (YYYY-MM-DD).',
  parameters: {
    type: 'OBJECT',
    properties: {
      date: {
        type: 'STRING',
        description: 'Optional date filter in YYYY-MM-DD format. Omit to return all saved appointments.',
      },
    },
  },
  statusLabel: (args) =>
    args.date?.trim()
      ? `Checking appointments on ${args.date.trim()}...`
      : 'Loading saved appointments...',
  async execute(args, { storage }) {
    const appointments = storage.getAppointments(args.date);
    return {
      dateFilter: args.date?.trim() || null,
      count: appointments.length,
      appointments,
    };
  },
};
