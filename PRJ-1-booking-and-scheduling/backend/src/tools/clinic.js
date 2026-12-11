import { z } from 'zod';
import { ISO_DATE } from './shared.js';
import { friendlyWhen } from './dates.js';

const REASONS = ['checkup', 'follow_up', 'new_concern', 'medication_review'];
const REASON_LABEL = { checkup: 'a check-up', follow_up: 'a follow-up', new_concern: 'a new concern', medication_review: 'a medication review' };
const when = (a) => friendlyWhen(a.date, a.time);

export const clinicTools = [
  {
    name: 'clinic_list_providers',
    lane: 'clinic',
    description: 'List the clinicians and the visit types they see.',
    schema: z.object({}).strict(),
    requires: 'patient',
    handler: async (_in, { stores }) => ({ providers: stores.clinic.providers() }),
  },
  {
    name: 'clinic_find_slots',
    lane: 'clinic',
    description: 'Find up to 5 free appointment slots in a date range. Give time (HH:MM) when the person wants a particular time. Read-only.',
    schema: z.object({
      reasonCode: z.enum(REASONS),
      dateFrom: z.string().regex(ISO_DATE),
      dateTo: z.string().regex(ISO_DATE),
      timeOfDay: z.enum(['morning', 'afternoon', 'evening']).optional(),
      time: z.string().regex(/^\d{2}:\d{2}$/).optional(), // a wanted time: the closest free slots come first
      providerId: z.string().max(40).optional(),
    }).strict(),
    requires: 'patient',
    handler: async (input, { stores }) => ({ slots: stores.clinic.findSlots(input).map((x) => ({ ...x, when: friendlyWhen(x.date, x.time) })) }),
  },
  {
    name: 'clinic_hold_slot',
    lane: 'clinic',
    description: 'Hold one slot for 5 minutes so nobody else takes it. Do this before booking.',
    schema: z.object({ slotId: z.string().min(5).max(60) }).strict(),
    requires: 'patient',
    writes: true,
    handler: async ({ slotId }, { stores, identity }) => stores.clinic.hold(identity.patientId, slotId),
  },
  {
    name: 'clinic_book_appointment',
    lane: 'clinic',
    description: 'Book the held slot. The patient is asked to confirm first, automatically. Do not ask for a yes yourself.',
    schema: z.object({ holdId: z.string().min(1).max(40), reasonCode: z.enum(REASONS) }).strict(),
    requires: 'patient',
    writes: true,
    needsConfirm: true,
    completes: true,
    confirmKey: ({ holdId }) => `book:${holdId}`,
    extraCheck: ({ holdId }, { stores, identity }) =>
      stores.clinic.getHold(holdId, identity.patientId) ? null : { reason: 'The hold has expired or does not exist. Hold a slot again.' },
    summarize: ({ holdId, reasonCode }, { stores, identity }) => {
      const h = stores.clinic.getHold(holdId, identity.patientId);
      return `Book ${REASON_LABEL[reasonCode]} with ${stores.clinic.providerName(h.providerId)} on ${when(h)}?`;
    },
    verify: (out) => Boolean(out?.id),
    handler: async ({ holdId, reasonCode }, { stores, identity }) => {
      const a = stores.clinic.book({ holdId, patientId: identity.patientId, reasonCode });
      return { appointmentId: a.id, id: a.id, date: a.date, time: a.time, when: when(a), provider: stores.clinic.providerName(a.providerId) };
    },
  },
  {
    name: 'clinic_list_my_appointments',
    lane: 'clinic',
    description: "List the signed-in patient's own upcoming appointments. Use it to find an appointment id to cancel or move.",
    schema: z.object({}).strict(),
    requires: 'patient',
    handler: async (_in, { stores, identity }) => ({
      appointments: stores.clinic.listFor(identity.patientId).map((a) => ({ appointmentId: a.id, date: a.date, time: a.time, when: when(a), provider: stores.clinic.providerName(a.providerId) })),
    }),
  },
  {
    name: 'clinic_cancel_appointment',
    lane: 'clinic',
    description: "Cancel one of the signed-in patient's own appointments. The patient is asked to confirm first, automatically.",
    schema: z.object({ appointmentId: z.string().min(1).max(40) }).strict(),
    requires: 'patient',
    writes: true,
    needsConfirm: true,
    completes: true,
    confirmKey: ({ appointmentId }) => `cancel:${appointmentId}`,
    extraCheck: ({ appointmentId }, { stores, identity }) => (stores.clinic.own(appointmentId, identity.patientId) ? null : { reason: 'No such appointment on this account.' }),
    summarize: ({ appointmentId }, { stores, identity }) => `Cancel your appointment on ${when(stores.clinic.own(appointmentId, identity.patientId))}?`,
    verify: (out) => out?.status === 'cancelled',
    handler: async ({ appointmentId }, { stores, identity }) => {
      const a = stores.clinic.cancel(appointmentId, identity.patientId);
      return { appointmentId: a.id, status: a.status };
    },
  },
  {
    name: 'clinic_reschedule_appointment',
    lane: 'clinic',
    description: "Move one of the signed-in patient's own appointments to a free slot. The patient is asked to confirm first, automatically.",
    schema: z.object({ appointmentId: z.string().min(1).max(40), newSlotId: z.string().min(5).max(60) }).strict(),
    requires: 'patient',
    writes: true,
    needsConfirm: true,
    completes: true,
    confirmKey: ({ appointmentId, newSlotId }) => `resched:${appointmentId}:${newSlotId}`,
    extraCheck: ({ appointmentId, newSlotId }, { stores, identity }) =>
      !stores.clinic.own(appointmentId, identity.patientId) ? { reason: 'No such appointment on this account.' } : stores.clinic.getSlot(newSlotId) ? null : { reason: 'That slot does not exist. Find slots again.' },
    summarize: ({ appointmentId, newSlotId }, { stores, identity }) =>
      `Move your appointment from ${when(stores.clinic.own(appointmentId, identity.patientId))} to ${when(stores.clinic.getSlot(newSlotId))}?`,
    verify: (out) => Boolean(out?.appointmentId),
    handler: async ({ appointmentId, newSlotId }, { stores, identity }) => {
      const a = stores.clinic.reschedule(appointmentId, identity.patientId, newSlotId);
      return { appointmentId: a.id, date: a.date, time: a.time, when: when(a) };
    },
  },
];
