import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import type { Logger } from 'pino';
import type { DomainRegistry } from '../domains/registry.js';
import type { DomainContext } from '../domains/types.js';
import type { LlmContext, LlmPort } from '../services/llm.js';
import type { BackendPort } from '../services/backendTypes.js';
import { ToolError } from '../services/errors.js';
import { PROFILE_SLOT_KEYS, emptyTask, type AgentResponse, type Task } from '../state/schema.js';
import type { AgentState } from '../state/state.js';
import { createTools, type Tools } from '../tools/index.js';
import type { ToolRuntime } from '../tools/define.js';
import { nowIn, safeZone } from '../validators/dates.js';
import { redactForLlm } from '../validators/sanitize.js';

export interface Limits {
  /** Messages kept verbatim in `recent`. */
  recentMax: number;
  /** When recent grows beyond this the oldest messages are folded into the summary. */
  summarizeAfter: number;
}

export interface Deps {
  llm: LlmPort;
  registry: DomainRegistry;
  clock: () => Date;
  logger: Logger;
  emergencyGuidance: string;
  toolRuntime: ToolRuntime;
  limits: Limits;
}

/**
 * Per-request, non-persisted context carried in config.configurable.request.
 * It is an object on purpose: checkpointers copy primitive configurable values into checkpoint metadata,
 * and the access token must never reach storage. The backend instance captures the token privately.
 */
export interface RequestContext {
  backend: BackendPort;
  hasToken: boolean;
}

export function getRequest(config: LangGraphRunnableConfig | undefined): RequestContext | undefined {
  const r = (config?.configurable as Record<string, unknown> | undefined)?.request;
  return r && typeof r === 'object' && 'backend' in r ? (r as RequestContext) : undefined;
}

export function requireTools(config: LangGraphRunnableConfig | undefined, deps: Deps): Tools {
  const req = getRequest(config);
  if (!req) throw new ToolError({ code: 'UNAUTHORIZED', message: 'No authenticated request context.', retryable: false });
  return createTools(req.backend, deps.toolRuntime);
}

export function domainContext(deps: Deps, state: AgentState, config: LangGraphRunnableConfig | undefined): DomainContext {
  const tz = safeZone(state.timeZoneId);
  return { tools: requireTools(config, deps), now: nowIn(state.nowIso, tz), tz, profile: state.profile };
}

/** Builds what a model is allowed to see: redacted text, no phone/e-mail/saved address, booleans for profile data. */
export function llmContext(state: AgentState, extra: { intent?: Task['intent']; focusField?: string | null } = {}): LlmContext {
  const p = state.profile;
  const t = state.task;
  const { contactPhone, deliveryAddress, postalCode, patientName, ...safeSlots } = t.slots;
  const slots: Record<string, unknown> = {
    ...safeSlots,
    hasPatientName: !!patientName,
    hasContactPhone: !!contactPhone,
    hasDeliveryAddress: !!deliveryAddress,
    hasPostalCode: !!postalCode,
  };
  return {
    userMessage: redactForLlm(state.userMessage, p),
    summary: redactForLlm(state.summary, p),
    recent: state.recent.map((r) => ({ role: r.role, content: redactForLlm(r.content, p) })),
    nowIso: state.nowIso,
    timeZoneId: safeZone(state.timeZoneId),
    profile: { hasName: !!p.fullName, hasPhone: !!p.phone, hasDefaultAddress: !!p.defaultAddress },
    task: {
      intent: t.intent,
      domain: t.domain,
      stage: t.stage,
      awaiting: t.awaiting,
      slots,
      options: t.options.slice(0, 20).map((o) => ({ id: o.id, title: o.title })),
    },
    injectionFlagged: state.flags.injection !== 'none',
    intent: extra.intent ?? undefined,
    focusField: extra.focusField ?? undefined,
  };
}

export function reply(text: string, ui?: AgentResponse['ui']): AgentResponse {
  return ui ? { reply: text, ui } : { reply: text };
}

/** Translates a failed tool call into a user-facing response. Never claims success. */
export function toolErrorResponse(e: unknown, action = 'that'): AgentResponse {
  if (e instanceof ToolError) {
    if (e.code === 'UNAUTHORIZED') {
      return reply('Your session has expired. Please sign in again to continue.', { type: 'error', message: 'Session expired', retryable: false });
    }
    if (e.code === 'FORBIDDEN') {
      return reply("You don't have access to that.", { type: 'error', message: 'Forbidden', retryable: false });
    }
    if (e.retryable) {
      return reply(
        `I'm having trouble reaching the booking system right now, so I haven't done ${action}. Nothing was changed. Please try again in a moment.`,
        { type: 'error', message: 'The booking system is temporarily unavailable.', retryable: true },
      );
    }
    const issueText = e.issues.map((i) => i.message).filter(Boolean).join(' ');
    const msg = issueText || e.message || "Sorry, I couldn't complete that.";
    return reply(msg, { type: 'error', message: msg, retryable: false });
  }
  return reply('Sorry, something went wrong on my side and nothing was changed. Please try again.', {
    type: 'error', message: 'Unexpected error', retryable: true,
  });
}

export function resetTaskKeepingProfile(task: Task): Task {
  const base = emptyTask();
  const slots: Record<string, unknown> = {};
  for (const k of PROFILE_SLOT_KEYS) if (task.slots[k] !== undefined) slots[k] = task.slots[k];
  return { ...base, slots };
}
