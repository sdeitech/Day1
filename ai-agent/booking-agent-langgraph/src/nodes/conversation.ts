import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import { INJECTION_REFUSAL, detectInjection } from '../validators/injection.js';
import { isEmergency } from '../validators/emergency.js';
import { redactForLlm, sanitizeUserText } from '../validators/sanitize.js';
import { resolveTextSelection } from '../validators/selection.js';
import { naiveSummary } from '../services/ruleBased.js';
import { emptyTask, type Turn } from '../state/schema.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { reply, type Deps } from './context.js';

export const GREETING = 'Hi! I can book clinic appointments, reserve restaurant tables, and order food or products. What would you like to do?';

/** First node: sanitise, cap length, flag prompt injection, detect emergencies. No model and no tool is involved. */
export function receiveMessage(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const text = sanitizeUserText(state.userMessage);
    const emergency = isEmergency(text);
    const inj = detectInjection(text);
    if (inj.flagged) {
      deps.logger.warn({ sessionId: state.sessionId, severity: inj.severity, reasons: inj.reasons }, 'possible prompt injection');
    }
    if (emergency) deps.logger.warn({ sessionId: state.sessionId }, 'emergency short-circuit');
    const update: AgentUpdate = {
      userMessage: text,
      flags: { injection: inj.severity, injectionReasons: inj.reasons, emergency },
      response: { reply: '' },
      issues: [],
      errors: [],
      nextStep: 'continue',
      nextField: null,
      searchInfo: null,
      decision: null,
      intent: null,
      baseline: null,
    };
    if (!text && !state.selectionId) update.response = reply(GREETING);
    return update;
  };
}

export function emergencyResponse(deps: Deps) {
  return async (): Promise<AgentUpdate> => ({
    response: reply(deps.emergencyGuidance, { type: 'emergency', message: deps.emergencyGuidance }),
  });
}

export function refuseInjection() {
  return async (): Promise<AgentUpdate> => ({ response: reply(INJECTION_REFUSAL) });
}

/** Folds old turns into the summary so prompts stay small. Never throws. */
export async function compactConversation(
  deps: Deps, summary: string, recent: Turn[], profile: AgentState['profile'],
): Promise<{ summary: string; recent: Turn[] }> {
  const { recentMax, summarizeAfter } = deps.limits;
  if (recent.length <= summarizeAfter) return { summary, recent };
  const older = recent.slice(0, recent.length - recentMax);
  const kept = recent.slice(-recentMax);
  const safe = older.map((t) => ({ role: t.role, content: redactForLlm(t.content, profile) }));
  let next: string;
  try {
    next = await deps.llm.summarize({ previousSummary: redactForLlm(summary, profile), messages: safe });
  } catch (e) {
    deps.logger.warn({ err: e instanceof Error ? e.message : String(e) }, 'summarisation failed, using naive summary');
    next = naiveSummary(summary, safe);
  }
  return { summary: next, recent: kept };
}

/** Idle reset, clock, recent window, summarisation and deterministic "typed selection" detection. */
export function loadConversationState(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const nowIso = deps.clock().toISOString();
    let { summary, recent, task } = state;
    if (state.idleExpired) {
      task = emptyTask();
      const source = state.history.length ? state.history : recent;
      recent = source;
    } else if (recent.length === 0 && state.history.length) {
      recent = state.history;
    }
    if (recent.length > deps.limits.summarizeAfter) {
      const c = await compactConversation(deps, summary, recent, state.profile);
      summary = c.summary;
      recent = c.recent;
    }
    let selectionId = state.selectionId;
    if (!selectionId && state.userMessage && task.stage === 'selecting' && task.options.length && task.optionsKind) {
      const selectable = task.optionsKind !== 'MENU' && task.optionsKind !== 'PRODUCTS';
      if (selectable) selectionId = resolveTextSelection(state.userMessage, task.options);
    }
    return { nowIso, task, summary, recent, idleExpired: false, history: [], selectionId };
  };
}

/** Appends this turn to the rolling window and updates the summary. */
export function saveConversation(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const replyText = state.response.reply || 'Sorry, I could not process that. Could you rephrase?';
    const userContent = state.userMessage || (state.task.selected ? `(selected: ${state.task.selected.title})` : state.selectionId ? '(selected an option)' : '');
    const turns: Turn[] = [];
    if (userContent) turns.push({ role: 'user', content: userContent });
    turns.push({ role: 'assistant', content: replyText });
    const c = await compactConversation(deps, state.summary, [...state.recent, ...turns], state.profile);
    return {
      recent: c.recent,
      summary: c.summary,
      response: state.response.reply ? state.response : { ...state.response, reply: replyText },
      selectionId: null,
      confirmation: null,
    };
  };
}

export type NodeConfig = LangGraphRunnableConfig;
