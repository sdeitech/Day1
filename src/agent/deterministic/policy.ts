/**
 * LAYER 3 OF THE INTELLIGENCE — control and guardrails.
 *
 * The model proposes; this layer disposes. Everything here is deterministic
 * TypeScript, not a prompt, because these are the rules you do not want a model
 * to be able to talk itself out of.
 */

import { END } from "@langchain/langgraph";
import { isAIMessage } from "@langchain/core/messages";
import { MAX_TOOL_STEPS } from "../../config.js";
import type { Domain } from "../execution/registry.js";
import type { AgentStateType } from "../state.js";

/**
 * Below this, we do not trust the routing decision enough to hand the agent
 * live booking tools. It talks to the user instead of acting.
 */
export const CONFIDENCE_THRESHOLD = 0.6;

/**
 * The domain we actually act on, after applying the confidence rule.
 * A confident "flowers" arms the florist tools; a 0.3-confidence "flowers"
 * arms nothing and makes the agent ask a clarifying question.
 */
export function effectiveDomain(state: AgentStateType): Domain {
  if (state.domain === "smalltalk" || state.domain === "unclear") return state.domain;
  return state.confidence >= CONFIDENCE_THRESHOLD ? state.domain : "unclear";
}

/** True when the agent asked to run tools on its last turn. */
export function hasPendingToolCalls(state: AgentStateType): boolean {
  const last = state.messages.at(-1);
  return !!last && isAIMessage(last) && (last.tool_calls?.length ?? 0) > 0;
}

/**
 * Where to go after the reasoning node.
 *
 * Note the third branch: if the agent still wants tools but has burned its
 * budget, we do NOT just stop. Ending on an unanswered tool call would leave
 * the conversation in a state the API rejects on the next turn, so we hand off
 * to `finalize`, which closes every open call and writes an honest summary.
 */
export function afterReasoner(state: AgentStateType): "tools" | "finalize" | typeof END {
  if (!hasPendingToolCalls(state)) return END;
  return state.toolSteps >= MAX_TOOL_STEPS ? "finalize" : "tools";
}
