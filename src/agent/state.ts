/**
 * The graph state — the agent's working memory for one run.
 *
 * `messages` is the conversation. Everything else is the intelligence layer's
 * scratchpad: what it decided, why, and how much budget it has burned.
 */

import { MessagesValue, StateSchema } from "@langchain/langgraph";
import * as z from "zod";
import { DOMAINS } from "./execution/registry.js";

export const AgentState = new StateSchema({
  /** Conversation so far. MessagesValue appends instead of overwriting. */
  messages: MessagesValue,

  /** Which booking system this request belongs to. Decided by the router node. */
  domain: z.enum(DOMAINS).default("unclear"),

  /** How sure the router was, 0..1. Low confidence => ask instead of acting. */
  confidence: z.number().default(0),

  /** The router's own explanation. Useful for debugging and for the trace output. */
  reasoning: z.string().default(""),

  /** The phrases in the user's message that drove the routing decision. */
  signals: z.array(z.string()).default([]),

  /** Number of reason->tool cycles used, guarded by MAX_TOOL_STEPS. */
  toolSteps: z.number().default(0),

  /**
   * Deterministic safety screen of the user's latest message. Drives an
   * emergency preamble in the system prompt — it never blocks the turn.
   */
  safetyFlag: z.enum(["none", "medical_emergency", "self_harm"]).default("none"),
});

export type AgentStateType = typeof AgentState.State;
