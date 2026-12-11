import { z } from 'zod';
import { ToolError } from './errors.js';
import { parseDate } from './dates.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export { ISO_DATE };

export function createHandoff(ctx, reason) {
  const ticket = { ticketId: `ticket_${ctx.stores.tickets.length + 1}`, sessionId: ctx.session.id, taskId: ctx.task?.id ?? null, reason, createdAt: ctx.now().toISOString() };
  ctx.stores.tickets.push(ticket);
  ctx.audit.write({ sessionId: ctx.session.id, taskId: ctx.task?.id, event: 'handoff', input: { reason }, ticketId: ticket.ticketId });
  return ticket;
}

export const sharedTools = [
  {
    name: 'parse_date',
    lane: 'shared',
    description: 'Turn a phrase like "Thursday morning", "tomorrow" or "2026-12-18" into a date range. Always use this for dates. Never work out a date yourself.',
    schema: z.object({ text: z.string().min(1).max(100) }).strict(),
    handler: async ({ text }, ctx) => parseDate(text, { now: ctx.now(), timeZone: ctx.config.timeZone }),
  },
  {
    name: 'ask_user',
    lane: 'shared',
    description: 'Ask the person ONE short question when something needed is missing. The turn pauses until they answer.',
    schema: z.object({ question: z.string().min(3).max(300) }).strict(),
    pausesTurn: true,
    handler: async ({ question }) => ({ question }),
  },
  {
    name: 'send_confirmation',
    lane: 'shared',
    description: 'Send the person a confirmation message from a fixed template, after a booking, order or cancellation is done.',
    schema: z.object({
      templateId: z.enum(['appointment_booked', 'appointment_cancelled', 'order_placed', 'order_cancelled']),
      refId: z.string().min(1).max(60),
    }).strict(),
    requires: 'either',
    writes: true,
    handler: async ({ templateId, refId }, ctx) => {
      const { identity, stores } = ctx;
      const owned = templateId.startsWith('appointment')
        ? identity.patientId && stores.clinic.ownAnyStatus(refId, identity.patientId)
        : identity.customerId && stores.flowers.ownAnyStatus(refId, identity.customerId);
      if (!owned) throw new ToolError('NOT_FOUND', 'No such booking or order on this account.');
      const dup = stores.outbox.find((m) => m.templateId === templateId && m.refId === refId && m.to === (identity.patientId ?? identity.customerId));
      if (dup) return { sent: true, duplicate: true };
      // Fixed templates only. The destination comes from the account, never from the model.
      stores.outbox.push({ to: identity.patientId ?? identity.customerId, templateId, refId, at: ctx.now().toISOString() });
      return { sent: true };
    },
  },
  {
    name: 'handoff_to_human',
    lane: 'shared',
    description: 'Pass the conversation to a staff member when you cannot or should not continue, for example a medical question or something outside your tools.',
    schema: z.object({ reason: z.string().min(3).max(200) }).strict(),
    writes: true,
    handler: async ({ reason }, ctx) => ({ ticketId: createHandoff(ctx, reason).ticketId }),
  },
];
