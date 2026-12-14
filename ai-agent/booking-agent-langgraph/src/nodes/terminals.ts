import type { LangGraphRunnableConfig } from '@langchain/langgraph';
import { SAFE_FALLBACK_ANSWER } from '../services/ruleBased.js';
import type { AgentState, AgentUpdate } from '../state/state.js';
import { llmContext, reply, requireTools, resetTaskKeepingProfile, toolErrorResponse, type Deps } from './context.js';
import { ToolError } from '../services/errors.js';

export function trackOrder(deps: Deps) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    const task = state.task;
    try {
      const tools = requireTools(config, deps);
      const order = task.slots.orderReference
        ? await tools.trackOrder.run({ reference: task.slots.orderReference })
        : await tools.trackOrder.run({ orderId: task.slots.orderId });
      const eta = order.estimatedReadyUtc ? ` Estimated ready time: ${order.estimatedReadyUtc}.` : '';
      return {
        task: resetTaskKeepingProfile(task),
        response: reply(`Order ${order.reference} is ${order.status.toLowerCase()}.${eta}`, { type: 'order-tracking', order }),
      };
    } catch (e) {
      if (e instanceof ToolError && e.code === 'NOT_FOUND') {
        const slots = { ...task.slots };
        delete slots.orderReference;
        delete slots.orderId;
        return {
          task: { ...task, slots },
          response: reply("I couldn't find that order on your account. Could you check the reference?", { type: 'error', message: 'Order not found', retryable: false }),
        };
      }
      return { response: toolErrorResponse(e, 'that lookup'), errors: [e instanceof Error ? e.message : String(e)] };
    }
  };
}

export function generalQuery(deps: Deps) {
  return async (state: AgentState): Promise<AgentUpdate> => {
    let answer: string;
    try {
      answer = await deps.llm.answerGeneral(llmContext(state, { intent: 'GENERAL_QUERY' }));
    } catch (e) {
      deps.logger.warn({ err: e instanceof Error ? e.message : String(e) }, 'answerGeneral failed');
      answer = SAFE_FALLBACK_ANSWER;
    }
    const active = state.task.stage !== 'idle' && state.task.intent;
    return { response: reply(active ? `${answer}\n\nWhenever you're ready, we can carry on with your current request.` : answer) };
  };
}

export function humanEscalation(deps: Deps) {
  return async (state: AgentState, config: LangGraphRunnableConfig): Promise<AgentUpdate> => {
    try {
      const tools = requireTools(config, deps);
      const reason = (state.userMessage || 'User asked for human support').slice(0, 900);
      const t = await tools.escalate.run({ reason });
      return {
        escalated: true,
        response: reply(`I've passed this to our support team. Your ticket reference is ${t.reference}. Someone will get back to you.`, {
          type: 'escalation', ticketReference: t.reference,
        }),
      };
    } catch (e) {
      return { response: toolErrorResponse(e, 'that request'), errors: [e instanceof Error ? e.message : String(e)] };
    }
  };
}

export const HELP_TEXT =
  "I'm not sure what you'd like to do. I can book clinic appointments, reserve restaurant tables, order food or products, cancel or reschedule, and track orders. What would you like?";

export function generateResponse() {
  return async (state: AgentState): Promise<AgentUpdate> => {
    if (state.response.reply) return {};
    return { response: reply(HELP_TEXT) };
  };
}
