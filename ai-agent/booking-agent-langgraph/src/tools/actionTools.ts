import { z } from 'zod';
import type { BackendPort } from '../services/backendTypes.js';
import { writeTool } from './define.js';
import { OrderRequestSchema } from './commerceTools.js';

/**
 * Write path: prepare_* creates a PENDING action on the backend, a human confirms it through the API gateway,
 * then execute_action runs it. None of these tools accepts a user id, role or token.
 */
export function actionTools(b: BackendPort) {
  return {
    prepareAppointment: writeTool(
      'prepare_appointment', 'Propose booking an appointment (needs human confirmation).',
      z.object({ doctorId: z.string(), startUtc: z.string(), appointmentType: z.string().optional(), patientName: z.string().min(1), contactPhone: z.string().optional() }),
      (i) => b.prepareAppointment(i),
    ),
    prepareReschedule: writeTool(
      'prepare_reschedule', 'Propose rescheduling an appointment.',
      z.object({ appointmentId: z.string(), newStartUtc: z.string() }),
      (i) => b.prepareReschedule(i),
    ),
    prepareCancelAppointment: writeTool(
      'prepare_cancel_appointment', 'Propose cancelling an appointment.',
      z.object({ appointmentId: z.string() }),
      (i) => b.prepareCancelAppointment(i),
    ),
    prepareTable: writeTool(
      'prepare_table', 'Propose reserving a table.',
      z.object({ restaurantId: z.string(), startUtc: z.string(), partySize: z.number().int().min(1), specialRequests: z.string().optional() }),
      (i) => b.prepareTable(i),
    ),
    prepareOrder: writeTool('prepare_order', 'Propose placing an order (backend prices it).', OrderRequestSchema, (i) => b.prepareOrder(i)),
    prepareCancelOrder: writeTool('prepare_cancel_order', 'Propose cancelling an order.', z.object({ orderId: z.string() }), (i) => b.prepareCancelOrder(i)),
    executeAction: writeTool(
      'execute_action', 'Execute a previously prepared AND human-confirmed action.',
      z.object({ actionId: z.string().min(1) }),
      (i) => b.executeAction(i.actionId),
    ),
    escalate: writeTool('escalate', 'Open a human support ticket.', z.object({ reason: z.string().min(1).max(1000) }), (i) => b.escalate(i.reason)),
  };
}
