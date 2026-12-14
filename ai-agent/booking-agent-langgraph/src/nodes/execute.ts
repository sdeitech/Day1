import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import type { ActionResultDto } from '../services/backendTypes.js';
import { ToolError } from '../services/errors.js';
import type { AgentResponse, Task, UiPayload } from '../state/schema.js';
import { SELECTION_SLOT_KEYS } from '../state/schema.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { reply, requireTools, resetTaskKeepingProfile, toolErrorResponse, type Deps } from './context.js';

export type ExecuteNode = 'execute_booking' | 'execute_order' | 'process_cancellation' | 'process_rescheduling';

/** Pending-action kind (as returned by prepare) -> node that executes it. */
export const ACTION_NODE: Record<string, ExecuteNode> = {
  BOOKAPPOINTMENT: 'execute_booking',
  BOOKTABLE: 'execute_booking',
  PLACEORDER: 'execute_order',
  CANCELAPPOINTMENT: 'process_cancellation',
  CANCELORDER: 'process_cancellation',
  RESCHEDULEAPPOINTMENT: 'process_rescheduling',
};

type ResultKind = Extract<UiPayload, { type: 'result' }>['kind'];

function resultKind(node: ExecuteNode, backendKind: string): ResultKind {
  if (node === 'process_cancellation') return 'CANCELLATION';
  const k = backendKind.toUpperCase();
  if (k === 'RESERVATION') return 'RESERVATION';
  if (k === 'ORDER') return 'ORDER';
  if (node === 'execute_order') return 'ORDER';
  return 'APPOINTMENT';
}

function successResponse(node: ExecuteNode, res: ActionResultDto): AgentResponse {
  const ref = res.reference?.trim();
  const text = ref ? `${res.message} Your reference is ${ref}.` : res.message;
  const ui: UiPayload = { type: 'result', kind: resultKind(node, res.kind), reference: ref ?? '', message: res.message };
  if (res.details !== undefined && res.details !== null) ui.details = res.details;
  return reply(text, ui);
}

function dropSelection(task: Task): Task {
  const slots = { ...task.slots };
  for (const k of SELECTION_SLOT_KEYS) delete slots[k];
  return { ...task, slots, options: [], optionsField: null, optionsKind: null, selected: null, pendingActionId: null, pendingKind: null };
}

/**
 * Executes a human-approved action. Success is reported ONLY when the backend returned 200; the reference shown is the
 * backend's. Every other outcome maps to a message that says nothing was done (or that the outcome is unknown).
 */
function executeFailure(node: ExecuteNode, e: unknown, task: Task): AgentUpdate {
  if (!(e instanceof ToolError)) return { response: toolErrorResponse(e, 'that'), nextStep: 'respond', task: { ...task, pendingActionId: null, pendingKind: null } };
  const cleared: Task = { ...task, pendingActionId: null, pendingKind: null, stage: 'collecting' };
  switch (e.code) {
    case 'NOT_CONFIRMED':
      return {
        task: cleared,
        nextStep: 'respond',
        response: reply("I haven't received your confirmation for this, so nothing was booked or changed. If you still want to go ahead, please tell me again and confirm when asked.", {
          type: 'error', message: 'The action was not confirmed.', retryable: false,
        }),
      };
    case 'CONFLICT':
    case 'UNAVAILABLE':
      if (node === 'execute_booking' || node === 'process_rescheduling') {
        const field = task.slots.startUtc ? 'table' : 'slot';
        return {
          task: dropSelection(task),
          issues: [{ field, message: 'Sorry, that time was just taken, so nothing was booked. Here are the current options.' }],
          nextField: field,
          nextStep: 'search',
        };
      }
      return {
        task: cleared,
        nextStep: 'respond',
        response: reply(`${e.message || 'That could not be completed because something changed.'} Nothing was changed.`, { type: 'error', message: e.message, retryable: false }),
      };
    case 'PAYMENT_FAILED': {
      const slots = { ...task.slots };
      delete slots.paymentMethod;
      return {
        task: { ...cleared, slots, awaiting: 'paymentMethod' },
        nextStep: 'respond',
        response: reply('The payment did not go through, so your order was not placed and nothing was charged. Would you like to try a different payment method?', {
          type: 'error', message: 'Payment failed.', retryable: true,
        }),
      };
    }
    case 'EXPIRED':
      return {
        task: resetTaskKeepingProfile(task),
        nextStep: 'respond',
        response: reply('That request expired before it was confirmed, so nothing was done. Please tell me again what you would like and I will set it up.', {
          type: 'error', message: 'The request expired.', retryable: false,
        }),
      };
    case 'NOT_FOUND':
    case 'FORBIDDEN':
      return { task: resetTaskKeepingProfile(task), nextStep: 'respond', response: reply("I couldn't find that request any more, so nothing was changed.", { type: 'error', message: 'Not found', retryable: false }) };
    default:
      if (e.retryable) {
        return {
          task: cleared,
          nextStep: 'respond',
          response: reply(
            "I couldn't get a confirmation from the booking system, so I can't tell whether this went through. Please check your appointments/orders before trying again.",
            { type: 'error', message: 'Outcome unknown.', retryable: false },
          ),
        };
      }
      return { task: cleared, nextStep: 'respond', response: toolErrorResponse(e, 'that') };
  }
}

function makeExecute(deps: Deps, node: ExecuteNode) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const task = state.task;
    const d = state.decision;
    if (!d || d.kind !== 'approved') {
      return { nextStep: 'respond', response: reply("I haven't received your confirmation, so nothing was done.") };
    }
    try {
      const tools = requireTools(config, deps);
      // Never retried: execute is a write.
      const res = await tools.executeAction.run({ actionId: d.actionId });
      deps.logger.info({ sessionId: state.sessionId, node, kind: res.kind }, 'action executed');
      return { response: successResponse(node, res), task: resetTaskKeepingProfile(task), nextStep: 'respond', issues: [] };
    } catch (e) {
      deps.logger.warn({ sessionId: state.sessionId, node, code: e instanceof ToolError ? e.code : 'unknown' }, 'execute failed');
      return { ...executeFailure(node, e, task), errors: [e instanceof Error ? e.message : String(e)] };
    }
  };
}

export const executeBooking = (deps: Deps) => makeExecute(deps, 'execute_booking');
export const executeOrder = (deps: Deps) => makeExecute(deps, 'execute_order');
export const processCancellation = (deps: Deps) => makeExecute(deps, 'process_cancellation');
export const processRescheduling = (deps: Deps) => makeExecute(deps, 'process_rescheduling');
