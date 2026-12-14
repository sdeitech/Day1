import type { AppointmentDto, DoctorDto, SlotDto } from '../services/backendTypes.js';
import { ToolError } from '../services/errors.js';
import type { Intent, Option, Slots, Task } from '../state/schema.js';
import { describeFilter, hasTimeFilter, normalizeWhen, timeFilter } from './common.js';
import type { DomainContext, DomainModule, NormalizeResult, Question, SearchOutcome, SelectionResult } from './types.js';

const INTENTS = [
  'BOOK_CLINIC_APPOINTMENT',
  'SEARCH_DOCTOR',
  'CHECK_DOCTOR_AVAILABILITY',
  'RESCHEDULE_APPOINTMENT',
  'CANCEL_APPOINTMENT',
] as const satisfies readonly Intent[];

const slotId = (s: { doctorId: string; startUtc: string }) => `${s.doctorId}|${s.startUtc}`;

function doctorOption(d: DoctorDto): Option {
  return {
    id: d.id,
    title: d.name,
    subtitle: `${d.specialty} - ${d.clinicName}`,
    meta: d.clinicAddress ?? undefined,
    data: { doctorId: d.id, doctorName: d.name, specialty: d.specialty },
  };
}

function slotOption(s: SlotDto): Option {
  return {
    id: slotId(s),
    title: s.localDisplay,
    subtitle: `${s.doctorName} - ${s.clinicName}`,
    data: { doctorId: s.doctorId, doctorName: s.doctorName, startUtc: s.startUtc, localDisplay: s.localDisplay },
  };
}

function appointmentOption(a: AppointmentDto): Option {
  return {
    id: a.id,
    title: `${a.specialty} with ${a.doctorName}`,
    subtitle: a.localDisplay,
    meta: a.reference,
    data: { appointmentId: a.id, reference: a.reference, doctorId: a.doctorId, specialty: a.specialty },
  };
}

export const clinicModule: DomainModule = {
  domain: 'CLINIC',
  intents: INTENTS,
  actionKinds: ['BOOKAPPOINTMENT', 'RESCHEDULEAPPOINTMENT', 'CANCELAPPOINTMENT'],
  searchFields: ['specialty', 'results', 'slot', 'appointment'],

  requiredFields(task: Task): string[] {
    const s = task.slots;
    const missing: string[] = [];
    const slotChosen = !!(s.slotDoctorId && s.slotStartUtc);
    switch (task.intent) {
      case 'BOOK_CLINIC_APPOINTMENT':
        if (!s.specialty && !s.doctorId) missing.push('specialty');
        if (!s.date) missing.push('date');
        if (!slotChosen && !hasTimeFilter(s) && !s.timeAsked) missing.push('timePreference');
        if (!slotChosen) missing.push('slot');
        if (!s.patientName) missing.push('patientName');
        break;
      case 'CHECK_DOCTOR_AVAILABILITY':
        if (!s.specialty && !s.doctorId) missing.push('specialty');
        if (!s.date) missing.push('date');
        if (!slotChosen) missing.push('slot');
        break;
      case 'SEARCH_DOCTOR':
        if (!s.specialty && !s.doctorName) missing.push('specialty');
        else if (!(task.optionsField === 'results' && task.options.length > 0)) missing.push('results');
        break;
      case 'RESCHEDULE_APPOINTMENT':
        if (!s.appointmentId) missing.push('appointment');
        if (!s.date) missing.push('date');
        if (!slotChosen && !hasTimeFilter(s) && !s.timeAsked) missing.push('timePreference');
        if (!slotChosen) missing.push('slot');
        break;
      case 'CANCEL_APPOINTMENT':
        if (!s.appointmentId) missing.push('appointment');
        break;
      default:
        break;
    }
    return missing;
  },

  fieldQuestion(field: string, task: Task): Question {
    switch (field) {
      case 'specialty':
        return { text: 'Which type of doctor would you like to see (for example dentist, dermatologist or general practitioner)?' };
      case 'date':
        return { text: task.intent === 'RESCHEDULE_APPOINTMENT' ? 'Which new date would you like?' : 'Which date would you like? For example "tomorrow" or "next Friday".' };
      case 'timePreference':
        return {
          text: 'Do you prefer a time of day (morning, afternoon, evening) or a specific time such as "after 4 PM"? Say "any time" if it does not matter.',
          sets: { timeAsked: true },
        };
      case 'patientName':
        return { text: "What is the patient's full name for this appointment?" };
      default:
        return { text: 'Could you tell me a bit more?' };
    }
  },

  async normalize(task: Task, ctx: DomainContext): Promise<NormalizeResult> {
    const slots: Slots = { ...task.slots };
    const issues = normalizeWhen(slots, ctx);
    if (!slots.patientName && ctx.profile.fullName && task.intent === 'BOOK_CLINIC_APPOINTMENT') {
      slots.patientName = ctx.profile.fullName;
    }
    return { slots, issues };
  },

  async search(task: Task, field: string, ctx: DomainContext): Promise<SearchOutcome> {
    const s = task.slots;
    const { tools } = ctx;
    switch (field) {
      case 'specialty': {
        const services = await tools.getClinicServices.run({});
        const options: Option[] = services.map((x) => ({
          id: x.specialty,
          title: x.specialty,
          subtitle: `${x.doctorCount} doctor${x.doctorCount === 1 ? '' : 's'}`,
          data: { specialty: x.specialty },
        }));
        return {
          field, kind: 'SPECIALTIES', title: 'Available specialties', selectable: true, options,
          message: options.length ? 'Which type of doctor would you like to see?' : 'No clinic services are available right now.',
        };
      }
      case 'results': {
        const docs = await tools.searchDoctors.run({ specialty: s.specialty, name: s.doctorName });
        const options = docs.map(doctorOption);
        return {
          field, kind: 'DOCTORS', title: 'Doctors', selectable: true, options,
          message: options.length
            ? `I found ${options.length} doctor${options.length === 1 ? '' : 's'}. Choose one to see their availability.`
            : "I couldn't find a matching doctor. Try another specialty or name.",
          clearSlots: options.length ? undefined : ['specialty', 'doctorName'],
        };
      }
      case 'slot': {
        const date = s.date!;
        try {
          const res = s.doctorId
            ? await tools.getDoctorAvailability.run({ doctorId: s.doctorId, date, ...timeFilter(s) })
            : await tools.getAvailableAppointmentSlots.run({ specialty: s.specialty!, date, ...timeFilter(s) });
          const options = res.slots.map(slotOption);
          if (options.length === 0) {
            const next = res.nextAvailableDate ?? null;
            const filter = describeFilter(s);
            return {
              field, kind: 'APPOINTMENT_SLOTS', title: 'Available times', selectable: true, options: [],
              nextAvailableDate: next,
              clearSlots: ['date'],
              message: next
                ? `There are no free times on ${date}${filter ? ' ' + filter : ''}. The next available date is ${next}. Would you like me to check ${next}?`
                : `There are no free times on ${date}${filter ? ' ' + filter : ''}, and nothing opens up in the next two weeks. Would you like to try a different date?`,
            };
          }
          return {
            field, kind: 'APPOINTMENT_SLOTS', title: `Available times on ${res.date}`, selectable: true, options,
            message: `Here are the available times on ${res.date}. Which one would you like?`,
          };
        } catch (e) {
          if (e instanceof ToolError && e.code === 'NOT_FOUND') {
            return {
              field, kind: 'APPOINTMENT_SLOTS', title: 'Available times', selectable: true, options: [],
              clearSlots: ['specialty', 'doctorId', 'doctorName'],
              message: "I couldn't find a matching doctor. Which type of doctor would you like to see?",
            };
          }
          throw e;
        }
      }
      case 'appointment': {
        const list = await tools.listMyAppointments.run({ upcoming: true });
        const active = list.filter((a) => a.status.toUpperCase() === 'SCHEDULED');
        const options = active.map(appointmentOption);
        if (options.length === 0) {
          return {
            field, kind: 'APPOINTMENTS', title: 'Your appointments', selectable: true, options: [], endTask: true,
            message: "You don't have any upcoming appointments.",
          };
        }
        const verb = task.intent === 'RESCHEDULE_APPOINTMENT' ? 'reschedule' : 'cancel';
        return {
          field, kind: 'APPOINTMENTS', title: 'Your upcoming appointments', selectable: true, options,
          message: `Which appointment would you like to ${verb}?`,
        };
      }
      default:
        throw new Error(`clinic: cannot search field ${field}`);
    }
  },

  applySelection(task: Task, option: Option): SelectionResult {
    const d = (option.data ?? {}) as Record<string, string>;
    switch (task.optionsField) {
      case 'specialty':
        return { slots: { specialty: d.specialty ?? option.id } };
      case 'results':
        return {
          slots: { doctorId: d.doctorId, doctorName: d.doctorName, specialty: d.specialty },
          intent: 'CHECK_DOCTOR_AVAILABILITY',
        };
      case 'slot':
        return {
          slots: { slotDoctorId: d.doctorId, slotStartUtc: d.startUtc, slotLabel: d.localDisplay },
          intent: task.intent === 'CHECK_DOCTOR_AVAILABILITY' ? 'BOOK_CLINIC_APPOINTMENT' : undefined,
        };
      case 'appointment':
        return { slots: { appointmentId: d.appointmentId, appointmentRef: d.reference, doctorId: d.doctorId, specialty: d.specialty } };
      default:
        return { slots: {} };
    }
  },

  async prepare(task: Task, ctx: DomainContext) {
    const s = task.slots;
    switch (task.intent) {
      case 'BOOK_CLINIC_APPOINTMENT':
        return ctx.tools.prepareAppointment.run({
          doctorId: s.slotDoctorId!,
          startUtc: s.slotStartUtc!,
          appointmentType: undefined,
          patientName: s.patientName!,
          contactPhone: s.contactPhone ?? ctx.profile.phone ?? undefined,
        });
      case 'RESCHEDULE_APPOINTMENT':
        return ctx.tools.prepareReschedule.run({ appointmentId: s.appointmentId!, newStartUtc: s.slotStartUtc! });
      case 'CANCEL_APPOINTMENT':
        return ctx.tools.prepareCancelAppointment.run({ appointmentId: s.appointmentId! });
      default:
        throw new Error(`clinic: nothing to prepare for ${String(task.intent)}`);
    }
  },
};
