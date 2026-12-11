import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import type { ConversationMessage, Prisma } from "../generated/prisma/client.js";
import type { Services } from "../services/index.js";
import { toChatMessageDto } from "../services/conversation.service.js";
import type { ChatMessageDto } from "../services/conversation.service.js";
import type { ActionConfirmation, PendingActionDto } from "../services/pending-action.service.js";
import type { ToolRegistry } from "../tools/registry.js";
import { newTurnState } from "../tools/types.js";
import type { TurnState } from "../tools/types.js";
import { isFunctionCall } from "./llm-provider.js";
import type { InputItem, LLMProvider } from "./llm-provider.js";
import { buildInstructions } from "./system-prompt.js";

export interface AgentReply {
  conversationId: string;
  message: ChatMessageDto;
  pendingAction: PendingActionDto | null;
  confirmation: ActionConfirmation | null;
  toolCalls: Array<{ name: string; ok: boolean }>;
  aiMode: string;
}

interface ToolMessageMetadata {
  callId: string;
  name: string;
  arguments: string;
  output: string;
  ok: boolean;
}

const REFERENCE_RE = /\b(?:DEMO-)?(?:CW|BF)-[A-Z2-9]{6}\b/g;
const MAX_TOOL_OUTPUT_CHARS = 12_000;

/**
 * One agent for both businesses. Runs a bounded tool-calling loop:
 * model -> function calls -> validated backend tools -> results -> model ... -> final text.
 */
export class BookingAgent {
  constructor(
    private readonly services: Services,
    private readonly provider: LLMProvider,
    private readonly registry: ToolRegistry,
    private readonly options: { maxSteps: number; historyLimit: number } = {
      maxSteps: env.AGENT_MAX_TOOL_STEPS,
      historyLimit: env.AGENT_HISTORY_LIMIT,
    },
  ) {}

  async handleMessage(conversationId: string | undefined, text: string): Promise<AgentReply> {
    const { conversations, pendingActions } = this.services;
    const conversation = await conversations.ensure(conversationId);
    const history = await conversations.recentMessages(conversation.id, this.options.historyLimit);
    const userMessage = await conversations.addMessage(conversation.id, "USER", text);
    if (history.length === 0) await conversations.setContext(conversation.id, { title: text.slice(0, 80) });

    const turn = newTurnState();
    const toolCalls: AgentReply["toolCalls"] = [];
    const ctx = {
      conversationId: conversation.id,
      services: this.services,
      userMessage: { text, createdAt: userMessage.createdAt },
      turn,
    };
    const tools = this.registry.toFunctionTools();
    const baseInput: InputItem[] = [...toInputItems(history), { role: "user", content: text }];
    const turnItems: InputItem[] = [];
    let finalText: string | null = null;

    for (let step = 0; step < this.options.maxSteps; step++) {
      const instructions = buildInstructions({ activePendingAction: await pendingActions.getActive(conversation.id) });
      // Provider failures (network, quota, outage) surface as AI_PROVIDER_ERROR; the user message is already saved.
      const response = await this.provider.createResponse({ instructions, input: [...baseInput, ...turnItems], tools });
      const calls = response.output.filter(isFunctionCall);
      if (calls.length === 0) {
        finalText = response.outputText.trim();
        break;
      }
      turnItems.push(...response.output);
      for (const call of calls) {
        const result = await this.registry.execute(call.name, call.arguments, ctx);
        const output = truncate(JSON.stringify(result));
        toolCalls.push({ name: call.name, ok: result.ok });
        logger.info({ conversationId: conversation.id, tool: call.name, ok: result.ok, code: result.ok ? undefined : result.error.code }, "tool call");
        await conversations.addMessage(conversation.id, "TOOL", `${call.name} -> ${result.ok ? "ok" : result.error.code}`, {
          callId: call.call_id,
          name: call.name,
          arguments: call.arguments,
          output,
          ok: result.ok,
        } satisfies ToolMessageMetadata);
        turnItems.push({ type: "function_call_output", call_id: call.call_id, output });
      }
    }

    if (finalText === null || finalText.length === 0) {
      finalText = turn.pendingAction
        ? "I've prepared a summary for you. Please review it and confirm if everything looks right."
        : "Sorry, I couldn't complete that request. Could you rephrase or give me a bit more detail?";
    }
    finalText = await this.guardReferences(finalText, turn);

    const activePending = await pendingActions.getActive(conversation.id);
    const metadata: Record<string, unknown> = {
      aiMode: this.provider.name,
      toolCalls,
      ...(activePending ? { pendingAction: activePending } : {}),
      ...(turn.confirmation ? { confirmation: turn.confirmation } : {}),
    };
    const assistant = await conversations.addMessage(conversation.id, "ASSISTANT", finalText, metadata as Prisma.InputJsonValue);
    const business = [...turn.businesses].pop();
    if (business) await conversations.setContext(conversation.id, { businessType: business });

    return {
      conversationId: conversation.id,
      message: toChatMessageDto(assistant),
      pendingAction: activePending,
      confirmation: turn.confirmation,
      toolCalls,
      aiMode: this.provider.name,
    };
  }

  /**
   * Guardrail against hallucinated confirmations: every reference/order number
   * in the reply must exist in the database, otherwise the reply is replaced.
   */
  private async guardReferences(text: string, turn: TurnState): Promise<string> {
    const codes = [...new Set(text.toUpperCase().match(REFERENCE_RE) ?? [])];
    if (codes.length === 0) return text;
    const [appointments, orders] = await Promise.all([
      this.services.db.appointment.findMany({ where: { referenceCode: { in: codes } }, select: { referenceCode: true } }),
      this.services.db.floristOrder.findMany({ where: { orderNumber: { in: codes } }, select: { orderNumber: true } }),
    ]);
    const known = new Set([...appointments.map((a) => a.referenceCode), ...orders.map((o) => o.orderNumber)]);
    const unknown = codes.filter((c) => !known.has(c));
    if (unknown.length === 0) return text;
    logger.warn({ unknownCount: unknown.length }, "agent reply contained unverifiable reference numbers; replaced");
    if (turn.confirmation) {
      return `${turn.confirmation.title}. Your reference is ${turn.confirmation.reference}.`;
    }
    return "Sorry, I couldn't verify that booking reference in our system. Nothing has been booked yet. Would you like me to prepare the booking again?";
  }
}

/** Rebuilds model input from stored messages, including earlier tool calls and their results. */
export function toInputItems(messages: ConversationMessage[]): InputItem[] {
  const items: InputItem[] = [];
  for (const m of messages) {
    if (m.role === "USER") items.push({ role: "user", content: m.content });
    else if (m.role === "ASSISTANT") items.push({ role: "assistant", content: m.content });
    else {
      const meta = m.metadata as unknown as ToolMessageMetadata | null;
      if (!meta?.callId) continue;
      items.push({ type: "function_call", call_id: meta.callId, name: meta.name, arguments: meta.arguments });
      items.push({ type: "function_call_output", call_id: meta.callId, output: meta.output });
    }
  }
  // Drop a leading orphaned tool result if the history window cut its call off (keeps input well-formed).
  while (items[0] && "type" in items[0] && items[0].type === "function_call_output") items.shift();
  return items;
}

function truncate(output: string): string {
  return output.length <= MAX_TOOL_OUTPUT_CHARS ? output : `${output.slice(0, MAX_TOOL_OUTPUT_CHARS)}…(truncated)`;
}
