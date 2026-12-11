/**
 * LAYER 2 OF THE INTELLIGENCE — "given where this belongs, what do I do next?"
 *
 * The reasoner is where tool choice happens. The important line in this file is
 * the one that calls `toolsForDomain(...)`: the model is only ever handed the
 * tools for the domain the router picked. A clinic booking literally cannot see
 * `flowers_place_order`, so it cannot call it by mistake.
 */

import { AIMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import { toolsForDomain } from "../execution/registry.js";
import type { AgentStateType } from "../state.js";
import { makeModel, supportsTools } from "./model.js";
import { effectiveDomain } from "../deterministic/policy.js";
import { safetyGuidance } from "../deterministic/safety.js";
import { systemPromptFor, WRAPUP_PROMPT } from "./prompts.js";

export async function reasonNode(state: AgentStateType): Promise<Partial<AgentStateType>> {
  const domain = effectiveDomain(state);
  const tools = toolsForDomain(domain);

  const base = await makeModel();
  // bindTools([]) is not meaningful — for a no-capability turn we use the bare model.
  // Not every provider implements bindTools, so guard it rather than assume.
  const model = tools.length > 0 && supportsTools(base) ? base.bindTools!(tools) : base;

  // A safety flag goes FIRST, ahead of the domain policy: urgent help outranks
  // the booking flow. It never blocks the turn — refusing to help someone in
  // distress would be the worst outcome.
  const guidance = safetyGuidance(state.safetyFlag);
  const systemPrompt = guidance
    ? `${guidance}\n\n---\n\n${systemPromptFor(domain)}`
    : systemPromptFor(domain);

  const response = await model.invoke([
    new SystemMessage(systemPrompt),
    ...state.messages,
  ]);

  return { messages: [response], toolSteps: state.toolSteps + 1 };
}

/**
 * Budget exhausted. Close out every tool call the model left open — the API
 * requires a result for each one — and ask for an honest wrap-up with no tools
 * attached, so it cannot start another round.
 */
export async function finalizeNode(state: AgentStateType): Promise<Partial<AgentStateType>> {
  const last = state.messages.at(-1);
  const stubs: ToolMessage[] = [];

  if (last && "tool_calls" in last && Array.isArray(last.tool_calls)) {
    for (const call of last.tool_calls) {
      stubs.push(
        new ToolMessage({
          content: "Not run: this turn's tool budget was exhausted.",
          tool_call_id: call.id ?? "unknown",
        }),
      );
    }
  }

  const response = await (await makeModel()).invoke([
    new SystemMessage(WRAPUP_PROMPT),
    ...state.messages,
    ...stubs,
  ]);

  // The turn ends here, so this message MUST NOT carry tool calls — nothing
  // downstream would answer them, and an unanswered tool_use corrupts the next
  // turn. No tools are bound above, so this should never trigger; enforce it
  // structurally anyway rather than relying on that.
  const strayCalls = (response as AIMessage).tool_calls ?? [];
  const finalMessage =
    strayCalls.length > 0
      ? new AIMessage({
          content:
            response.text.trim() ||
            "I ran out of tool budget for this turn. Tell me how you'd like to continue.",
        })
      : response;

  return { messages: [...stubs, finalMessage] };
}
