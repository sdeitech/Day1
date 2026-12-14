import { switchIntent } from '../state/merge.js';
import {
  INTENT_DOMAIN, type Intent, type IntentResult, type Task,
} from '../state/schema.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { classifyByRules } from '../services/ruleBased.js';
import { llmContext, reply, type Deps } from './context.js';

const PASSIVE_INTENTS: readonly Intent[] = ['GENERAL_QUERY', 'UNKNOWN', 'HUMAN_SUPPORT'];

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Deterministic pre-check: a short message while the assistant is waiting for a field is an ANSWER to that
 * question, not a new request. A clear request for another action (per the keyword rules) is not.
 */
export function isContinuation(task: Task, message: string): boolean {
  if (!task.intent || task.intent === 'UNKNOWN' || task.intent === 'GENERAL_QUERY') return false;
  if (task.stage !== 'collecting' && task.stage !== 'selecting') return false;
  if (wordCount(message) > 12) return false;
  const rule = classifyByRules(message, null);
  if (rule.intent === 'UNKNOWN') return true;
  return rule.intent === task.intent;
}

export const MODIFY_UNSUPPORTED =
  "I can't change an order after it has been placed. I can cancel it and you can place a new one, or connect you with our support team. What would you like to do?";

export function detectIntent(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const task = state.task;
    let result: IntentResult;
    if (isContinuation(task, state.userMessage)) {
      result = {
        intent: task.intent!,
        confidence: 1,
        domain: task.domain ?? INTENT_DOMAIN[task.intent!],
        entities: {},
        missingFields: [],
        requiresClarification: false,
        requiresConfirmation: false,
      };
      return { intent: result, task: { ...task } };
    }
    result = await deps.llm.classifyIntent(llmContext(state));
    // The model's domain is advisory; the domain always follows from the intent.
    result = { ...result, domain: INTENT_DOMAIN[result.intent] };

    if (PASSIVE_INTENTS.includes(result.intent)) {
      // Questions and escalations never destroy a task in progress.
      return { intent: result };
    }

    let intent = result.intent;
    if (intent === 'MODIFY_FOOD_ORDER') {
      const ordering = task.domain === 'FOOD_ORDER' && task.intent === 'ORDER_FOOD' && (task.slots.items?.length ?? 0) > 0;
      if (!ordering) {
        return { intent: { ...result, intent: 'UNKNOWN' }, response: reply(MODIFY_UNSUPPORTED), nextStep: 'respond' };
      }
      // Editing the basket before confirmation: same task, re-quoted at confirmation time.
      intent = 'ORDER_FOOD';
    }
    const next = switchIntent(task, intent, INTENT_DOMAIN[intent]);
    return { intent: { ...result, intent, domain: INTENT_DOMAIN[intent] }, task: next };
  };
}
