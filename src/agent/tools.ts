import type Anthropic from '@anthropic-ai/sdk';
import { SPECIALTIES, type Clinician, type Specialty } from '../clinic/data.ts';
import {
  BookingError,
  type Appointment,
  type AppointmentStore,
  type PartOfDay,
  type VisitMode,
} from '../clinic/store.ts';
import { formatSlot } from '../clinic/time.ts';

type Tool = Anthropic.Beta.BetaTool;

const nullable = (type: string, description: string) => ({
  type: [type, 'null'],
  description,
});

// strict: true makes the API guarantee inputs match these schemas exactly,
// so every property is required and optional ones are nullable.
export const TOOLS: Tool[] = [
  {
    name: 'search_clinicians',
    description:
      'Find clinicians at the clinic group. All filters are optional; pass null to skip one. Returns ids needed by the other tools, plus clinic, suburb, appointment length, languages and whether telehealth is offered.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        specialty: {
          type: ['string', 'null'],
          enum: [...SPECIALTIES, null],
          description: 'Clinical specialty to filter by.',
        },
        name: nullable('string', 'Part of the clinician’s name.'),
        suburb: nullable('string', 'Suburb or clinic name.'),
        telehealth_only: {
          type: 'boolean',
          description: 'True to return only clinicians who offer telehealth.',
        },
      },
      required: ['specialty', 'name', 'suburb', 'telehealth_only'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_available_slots',
    description:
      'List open appointment start times for one clinician between two dates (inclusive, at most 14 days apart, clinic local time). Slots change as people book, so call this again before proposing times if a few turns have passed.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        clinician_id: { type: 'string' },
        from_date: { type: 'string', description: 'YYYY-MM-DD' },
        to_date: { type: 'string', description: 'YYYY-MM-DD' },
        part_of_day: {
          type: ['string', 'null'],
          enum: ['morning', 'afternoon', 'evening', null],
          description:
            'morning = before 12:00, afternoon = 12:00–17:00, evening = after 17:00.',
        },
      },
      required: ['clinician_id', 'from_date', 'to_date', 'part_of_day'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_my_appointments',
    description:
      'List the signed-in patient’s appointments. By default only upcoming booked ones.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        include_past_and_cancelled: { type: 'boolean' },
      },
      required: ['include_past_and_cancelled'],
      additionalProperties: false,
    },
  },
  {
    name: 'book_appointment',
    description:
      'Book an appointment for the signed-in patient. The app shows the patient a confirmation card and only books if they approve, so call this as soon as the clinician, time, visit mode and reason are settled — do not ask "shall I book it?" in text first.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        clinician_id: { type: 'string' },
        slot_start: {
          type: 'string',
          description:
            'YYYY-MM-DDTHH:mm, exactly as returned by get_available_slots.',
        },
        mode: { type: 'string', enum: ['in_person', 'telehealth'] },
        reason: {
          type: 'string',
          description:
            'Short reason for the visit in the patient’s own words, for the clinician.',
        },
      },
      required: ['clinician_id', 'slot_start', 'mode', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'reschedule_appointment',
    description:
      'Move one of the patient’s upcoming appointments to another open slot with the same clinician. The app asks the patient to confirm before it happens.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: {
        appointment_id: { type: 'string' },
        new_slot_start: { type: 'string', description: 'YYYY-MM-DDTHH:mm' },
      },
      required: ['appointment_id', 'new_slot_start'],
      additionalProperties: false,
    },
  },
  {
    name: 'cancel_appointment',
    description:
      'Cancel one of the patient’s upcoming appointments. The app asks the patient to confirm before it happens.',
    strict: true,
    input_schema: {
      type: 'object',
      properties: { appointment_id: { type: 'string' } },
      required: ['appointment_id'],
      additionalProperties: false,
    },
  },
];

/** Tools that change something and therefore need the patient's approval. */
const GATED = new Set([
  'book_appointment',
  'reschedule_appointment',
  'cancel_appointment',
]);
export const isGated = (name: string): boolean => GATED.has(name);

export interface ToolContext {
  store: AppointmentStore;
  patientId: string;
}

export interface ToolOutcome {
  content: string;
  isError: boolean;
}

export interface Confirmation {
  action: 'book' | 'reschedule' | 'cancel';
  title: string;
  lines: { label: string; value: string }[];
}

type Input = Record<string, unknown>;

const text = (input: Input, key: string): string => {
  const value = input[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new BookingError(`"${key}" is required.`);
  }
  return value.trim();
};
const optionalText = (input: Input, key: string): string | null => {
  const value = input[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
};
const oneOf = <T extends string>(
  input: Input,
  key: string,
  allowed: readonly T[],
): T => {
  const value = text(input, key);
  if (!(allowed as readonly string[]).includes(value)) {
    throw new BookingError(`"${key}" must be one of: ${allowed.join(', ')}.`);
  }
  return value as T;
};
const optionalOneOf = <T extends string>(
  input: Input,
  key: string,
  allowed: readonly T[],
): T | null => (optionalText(input, key) ? oneOf(input, key, allowed) : null);

const MODES: readonly VisitMode[] = ['in_person', 'telehealth'];
const PARTS: readonly PartOfDay[] = ['morning', 'afternoon', 'evening'];
const modeLabel = (mode: VisitMode): string =>
  mode === 'telehealth' ? 'Telehealth (video)' : 'In person';

const bookingRequest = (input: Input) => ({
  clinicianId: text(input, 'clinician_id'),
  slotStart: text(input, 'slot_start'),
  mode: oneOf(input, 'mode', MODES),
  reason: text(input, 'reason'),
});

const clinicianView = (c: Clinician) => ({
  id: c.id,
  name: c.name,
  specialty: c.specialty,
  clinic: c.clinic,
  suburb: c.suburb,
  telehealth: c.telehealth,
  appointment_minutes: c.slotMinutes,
  languages: c.languages,
});

const appointmentView = (a: Appointment, store: AppointmentStore) => {
  const c = store.getClinician(a.clinicianId);
  return {
    id: a.id,
    status: a.status,
    start: a.start,
    end: a.end,
    mode: a.mode,
    reason: a.reason,
    clinician_id: c.id,
    clinician: c.name,
    specialty: c.specialty,
    clinic: `${c.clinic}, ${c.suburb}`,
  };
};

/**
 * What the patient is asked to approve. Built from validated data, never from
 * the model's wording, and throws BookingError if the action can't go ahead —
 * so nobody is asked to confirm something that would then fail.
 */
export const describeGatedAction = (
  name: string,
  input: Input,
  { store, patientId }: ToolContext,
): Confirmation => {
  if (name === 'book_appointment') {
    const request = bookingRequest(input);
    const c = store.assertBookable(patientId, request);
    return {
      action: 'book',
      title: 'Book this appointment?',
      lines: [
        { label: 'Clinician', value: `${c.name} (${c.specialty.replace('_', ' ')})` },
        { label: 'When', value: `${formatSlot(request.slotStart)} · ${c.slotMinutes} min` },
        { label: 'Where', value: request.mode === 'telehealth' ? modeLabel(request.mode) : `${c.clinic}, ${c.suburb}` },
        { label: 'Reason', value: request.reason },
      ],
    };
  }
  const appointment = store.getUpcoming(patientId, text(input, 'appointment_id'));
  const c = store.getClinician(appointment.clinicianId);
  if (name === 'reschedule_appointment') {
    const newStart = text(input, 'new_slot_start');
    store.assertBookable(
      patientId,
      { clinicianId: c.id, slotStart: newStart, mode: appointment.mode, reason: appointment.reason },
      appointment.id,
    );
    return {
      action: 'reschedule',
      title: 'Move this appointment?',
      lines: [
        { label: 'Clinician', value: c.name },
        { label: 'From', value: formatSlot(appointment.start) },
        { label: 'To', value: formatSlot(newStart) },
      ],
    };
  }
  return {
    action: 'cancel',
    title: 'Cancel this appointment?',
    lines: [
      { label: 'Clinician', value: c.name },
      { label: 'When', value: formatSlot(appointment.start) },
      { label: 'Where', value: appointment.mode === 'telehealth' ? modeLabel(appointment.mode) : `${c.clinic}, ${c.suburb}` },
    ],
  };
};

const run = (name: string, input: Input, { store, patientId }: ToolContext): unknown => {
  switch (name) {
    case 'search_clinicians': {
      const clinicians = store
        .searchClinicians({
          specialty: optionalOneOf<Specialty>(input, 'specialty', SPECIALTIES),
          name: optionalText(input, 'name'),
          suburb: optionalText(input, 'suburb'),
          telehealthOnly: input.telehealth_only === true,
        })
        .map(clinicianView);
      return { count: clinicians.length, clinicians };
    }
    case 'get_available_slots': {
      const { days, truncated } = store.getAvailableSlots(
        text(input, 'clinician_id'),
        text(input, 'from_date'),
        text(input, 'to_date'),
        optionalOneOf(input, 'part_of_day', PARTS),
      );
      return {
        clinician_id: text(input, 'clinician_id'),
        days,
        note: truncated
          ? 'More slots exist later in the range; narrow the dates to see them.'
          : days.length === 0
            ? 'No open slots in this range.'
            : undefined,
      };
    }
    case 'list_my_appointments':
      return {
        appointments: store
          .list(patientId, input.include_past_and_cancelled === true)
          .map(a => appointmentView(a, store)),
      };
    case 'book_appointment':
      return { booked: appointmentView(store.book(patientId, bookingRequest(input)), store) };
    case 'reschedule_appointment':
      return {
        rescheduled: appointmentView(
          store.reschedule(patientId, text(input, 'appointment_id'), text(input, 'new_slot_start')),
          store,
        ),
      };
    case 'cancel_appointment':
      return {
        cancelled: appointmentView(store.cancel(patientId, text(input, 'appointment_id')), store),
      };
    default:
      throw new BookingError(`Unknown tool "${name}".`);
  }
};

/** Runs a tool. Fixable problems come back as error results the model can act on. */
export const executeTool = (name: string, input: unknown, context: ToolContext): ToolOutcome => {
  try {
    const record = typeof input === 'object' && input !== null ? (input as Input) : {};
    return { content: JSON.stringify(run(name, record, context)), isError: false };
  } catch (error) {
    if (error instanceof BookingError) {
      return { content: error.message, isError: true };
    }
    throw error;
  }
};

/** One-line progress note for the chat UI. */
export const activityLabel = (name: string): string =>
  ({
    search_clinicians: 'Searched clinicians',
    get_available_slots: 'Checked available times',
    list_my_appointments: 'Looked up your appointments',
    book_appointment: 'Booked appointment',
    reschedule_appointment: 'Moved appointment',
    cancel_appointment: 'Cancelled appointment',
  })[name] ?? name;
