import { mergeEntities, reconcileTask } from '../state/merge.js';
import { cleanEntities, type Entities, type Task } from '../state/schema.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { extractRuleEntities, extractSpecialty, isAffirmative, isNegative, wantsAnyTime } from '../services/ruleBased.js';
import { ToolError } from '../services/errors.js';
import { getRequest, domainContext, llmContext, reply, toolErrorResponse, type Deps } from './context.js';
import type { LangGraphRunnableConfig } from '@langchain/langgraph';

/** Answers to the field the assistant just asked about, interpreted by code (no model needed, no PII to a model). */
export function focusedAnswer(field: string | null, message: string, state: AgentState): Entities {
  if (!field) return {};
  const msg = message.trim();
  if (!msg) return {};
  const words = msg.split(/\s+/).length;
  switch (field) {
    case 'patientName': {
      const cleaned = msg.replace(/^(?:it'?s|it is|my name is|the patient is|patient is|for|name is|this is)\s+/i, '').replace(/[.!]+$/g, '').trim();
      if (/^[\p{L}][\p{L}\s'.-]{1,59}$/u.test(cleaned) && cleaned.split(/\s+/).length <= 5) return { patientName: cleaned };
      return {};
    }
    case 'deliveryAddress': {
      if (isAffirmative(msg)) return state.profile.defaultAddress ? { useDefaultAddress: true } : {};
      if (isNegative(msg)) return { useDefaultAddress: false };
      const cleaned = msg.replace(/^(?:deliver(?:y)? to|send (?:it )?to|to|address(?: is)?:?)\s+/i, '').trim();
      return cleaned.length >= 5 ? { deliveryAddress: cleaned, useDefaultAddress: false } : {};
    }
    case 'postalCode':
      return /^[A-Za-z0-9][A-Za-z0-9 -]{2,9}$/.test(msg) ? { postalCode: msg.toUpperCase() } : {};
    case 'timePreference':
    case 'time':
      return wantsAnyTime(msg) ? { noTimePreference: true } : {};
    case 'partySize': {
      const n = /^\d{1,3}$/.test(msg) ? parseInt(msg, 10) : undefined;
      return n && n >= 1 ? { partySize: n } : {};
    }
    case 'paymentMethod':
      if (/\bcash\b/i.test(msg)) return { paymentMethod: 'CashOnDelivery' };
      if (/\bcard\b/i.test(msg)) return { paymentMethod: 'CardOnFile' };
      if (/\bonline\b/i.test(msg)) return { paymentMethod: 'Online' };
      return {};
    case 'fulfillment':
      if (/\b(deliver|delivery)\b/i.test(msg)) return { fulfillment: 'Delivery' };
      if (/\b(pick ?up|collect|takeaway|take away)\b/i.test(msg)) return { fulfillment: 'Pickup' };
      return {};
    case 'specialty': {
      const s = extractSpecialty(msg);
      if (s) return { specialty: s };
      return words <= 3 && /^[a-z\s]+$/i.test(msg) ? { specialty: msg.toLowerCase() } : {};
    }
    case 'date':
      return words <= 4 ? { dateText: msg } : {};
    default:
      return {};
  }
}

export function extractEntities(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const task = state.task;
    const intent = state.intent?.intent ?? task.intent;
    const message = state.userMessage;
    const focus = task.awaiting;

    let e: Entities = cleanEntities(state.intent?.entities);
    if (Object.keys(e).length === 0 && message) {
      e = cleanEntities(await deps.llm.extractEntities(llmContext(state, { intent, focusField: focus })));
    }
    // Code-level supplements: values the model must not see/handle (phone) or that are exact patterns (order reference).
    const rule = extractRuleEntities(message, intent);
    const supplements: Entities = {};
    if (rule.contactPhone) supplements.contactPhone = rule.contactPhone;
    if (rule.orderReference) supplements.orderReference = rule.orderReference;
    const focused = focusedAnswer(focus, message, state);
    let merged: Entities = { ...supplements, ...e, ...focused };
    // "yes" to "shall I check <next available date>?"
    if (task.suggestedDate && isAffirmative(message)) merged = { ...merged, dateText: task.suggestedDate };

    const slots = mergeEntities(task.slots, merged);
    let next: Task = { ...task, slots };
    if (task.slots.restaurantId && !slots.restaurantId) next = { ...next, catalog: [] };
    return { task: next, baseline: task.slots };
  };
}

export function validateUser() {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const req = getRequest(config);
    if (!req || !req.hasToken) {
      return {
        response: reply('Your session has expired. Please sign in again to continue.', { type: 'error', message: 'Not signed in', retryable: false }),
        nextStep: 'respond',
      };
    }
    void state;
    return {};
  };
}

/** Module normalisation (dates, defaults, catalogue matching) + invalidation of stale options. Issues go back to the user. */
export function validateRequest(deps: Deps) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const task = state.task;
    const module = task.domain ? deps.registry.forDomain(task.domain) : undefined;
    if (!module || !task.intent) return { nextStep: 'respond', response: reply("Sorry, I didn't understand that. What would you like to do?") };
    try {
      const res = await module.normalize(task, domainContext(deps, state, config));
      const before: Task = { ...task, slots: state.baseline ?? task.slots };
      let next = reconcileTask(before, res.slots);
      if (res.catalog) next = { ...next, catalog: res.catalog };
      return { task: next, issues: res.issues, nextStep: 'continue' };
    } catch (e) {
      if (e instanceof ToolError) deps.logger.warn({ code: e.code, sessionId: state.sessionId }, 'normalisation tool failed');
      return { response: toolErrorResponse(e), nextStep: 'respond', errors: [e instanceof Error ? e.message : String(e)] };
    }
  };
}
