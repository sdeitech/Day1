import { interrupt, type LangGraphRunnableConfig } from '@langchain/langgraph';
import { formatMoney } from '../domains/common.js';
import type { PendingActionDto } from '../services/backendTypes.js';
import { ToolError } from '../services/errors.js';
import type { Slots, Task } from '../state/schema.js';
import { SELECTION_SLOT_KEYS } from '../state/schema.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { domainContext, reply, resetTaskKeepingProfile, toolErrorResponse, type Deps } from './context.js';

/** Value the API/service passes to Command({resume}) while the graph waits for the human. */
export type ResumeValue =
  | { type: 'confirmation'; actionId: string; approved: boolean }
  | { type: 'superseded'; text?: string; selectionId?: string | null };

interface QuoteLike {
  lines?: { quantity: number; name: string; optionsText?: string | null; lineTotal: number }[];
  subtotal?: number; discount?: number | null; deliveryFee?: number | null; tax?: number | null; total?: number; currency?: string;
}

/** Reads the backend quote out of the prepared action (for orders). Money is never computed here. */
function quoteText(details: unknown): string {
  const q = (details as { quote?: QuoteLike } | null | undefined)?.quote;
  if (!q || typeof q.total !== 'number') return '';
  const lines = (q.lines ?? []).map((l) => `- ${l.quantity} x ${l.name}${l.optionsText ? ` (${l.optionsText})` : ''}: ${formatMoney(l.lineTotal, q.currency)}`);
  const parts = [...lines];
  if (q.subtotal !== undefined) parts.push(`Subtotal: ${formatMoney(q.subtotal, q.currency)}`);
  if (q.discount) parts.push(`Discount: -${formatMoney(q.discount, q.currency)}`);
  if (q.deliveryFee) parts.push(`Delivery fee: ${formatMoney(q.deliveryFee, q.currency)}`);
  if (q.tax) parts.push(`Tax: ${formatMoney(q.tax, q.currency)}`);
  parts.push(`Total: ${formatMoney(q.total, q.currency)}`);
  return parts.join('\n');
}

function confirmationReply(pa: PendingActionDto): string {
  const q = quoteText(pa.details);
  return [pa.summary, q, 'Please confirm to go ahead (Yes / No). Nothing is booked or ordered until you confirm.'].filter(Boolean).join('\n\n');
}

function schedulingSearchField(slots: Slots): string | null {
  if (slots.slotStartUtc) return 'slot';
  if (slots.startUtc) return 'table';
  return null;
}

function dropSelection(task: Task): Task {
  const slots: Slots = { ...task.slots };
  for (const k of SELECTION_SLOT_KEYS) delete slots[k];
  return { ...task, slots, options: [], optionsField: null, optionsKind: null, selected: null, pendingActionId: null, pendingKind: null };
}

/** Calls the domain's prepare_* tool, stores the pending action id and shows the confirmation card. */
export function requestConfirmation(deps: Deps) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const task = state.task;
    const module = task.domain ? deps.registry.forDomain(task.domain) : undefined;
    if (!module?.prepare) return { nextStep: 'respond', response: reply("Sorry, I can't prepare that right now.") };
    try {
      const pa = await module.prepare(task, domainContext(deps, state, config));
      const kind = pa.kind.toUpperCase();
      return {
        task: { ...task, pendingActionId: pa.id, pendingKind: kind, stage: 'confirming', awaiting: null },
        response: reply(confirmationReply(pa), {
          type: 'confirmation', actionId: pa.id, kind: pa.kind, summary: pa.summary, details: pa.details ?? {}, expiresAtUtc: pa.expiresAtUtc,
        }),
        nextStep: 'confirm',
      };
    } catch (e) {
      if (!(e instanceof ToolError)) {
        deps.logger.error({ err: e instanceof Error ? e.message : String(e), sessionId: state.sessionId }, 'prepare failed unexpectedly');
        return { response: toolErrorResponse(e), nextStep: 'respond' };
      }
      deps.logger.warn({ code: e.code, sessionId: state.sessionId }, 'prepare rejected');
      const searchField = schedulingSearchField(task.slots);
      const issueText = e.issues.map((i) => i.message).filter(Boolean).join(' ');
      if ((e.code === 'CONFLICT' || e.code === 'UNAVAILABLE') && searchField) {
        return {
          task: dropSelection(task),
          issues: [{ field: searchField, message: `${e.message || 'That option is no longer available.'} Let me find other options.` }],
          nextField: searchField,
          nextStep: 'search',
        };
      }
      if (e.code === 'VALIDATION_FAILED' && e.issues.length > 0) {
        const schedulingIssue = searchField && e.issues.some((i) => /start|doctor|table|slot|time|date/i.test(i.field ?? ''));
        if (schedulingIssue) {
          return {
            task: dropSelection(task),
            issues: [{ field: searchField!, message: `${issueText} Let me find other options.` }],
            nextField: searchField!,
            nextStep: 'search',
          };
        }
        const itemIssue = e.issues.some((i) => /item|quantity|stock/i.test(`${i.field ?? ''} ${i.code}`));
        const next: Task = { ...task, pendingActionId: null, pendingKind: null, stage: 'collecting', awaiting: itemIssue ? 'items' : task.awaiting };
        return {
          task: next,
          response: reply(`${issueText} Tell me what you'd like to change.`, { type: 'error', message: issueText, retryable: false }),
          nextStep: 'respond',
        };
      }
      return { task: { ...task, pendingActionId: null, pendingKind: null, stage: 'collecting' }, response: toolErrorResponse(e, 'that'), nextStep: 'respond' };
    }
  };
}

/**
 * The ONLY thing before interrupt() is reading state: LangGraph re-runs this node from the top on resume,
 * so any side effect placed above it would execute twice.
 */
export function awaitConfirmation() {
  return async (state: AgentState): Promise<AgentUpdate> => {
    const task = state.task;
    const resume = interrupt({ type: 'confirmation', actionId: task.pendingActionId, kind: task.pendingKind }) as ResumeValue;

    if (resume.type === 'superseded') {
      // The user moved on. The pending action simply expires server-side; nothing was executed.
      return {
        decision: { kind: 'superseded' },
        userMessage: resume.text ?? '',
        selectionId: resume.selectionId ?? null,
        task: { ...task, pendingActionId: null, pendingKind: null, stage: 'collecting' },
      };
    }
    if (!task.pendingActionId || resume.actionId !== task.pendingActionId) {
      return {
        decision: { kind: 'stale' },
        // Keep showing the current confirmation card (state.response still holds it on resume).
        response: reply(
          `That confirmation belongs to an earlier request, so I ignored it and changed nothing.

${state.response.reply}`,
          state.response.ui,
        ),
      };
    }
    if (!resume.approved) {
      return {
        decision: { kind: 'rejected', actionId: resume.actionId },
        task: resetTaskKeepingProfile(task),
        response: reply("Okay, I haven't changed anything. Is there anything else I can help with?"),
      };
    }
    return { decision: { kind: 'approved', actionId: resume.actionId } };
  };
}
