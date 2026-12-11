/**
 * LAYER 1 OF THE INTELLIGENCE — "what is this, and where does it belong?"
 *
 * This is the node that answers the question "what to book from where". It does
 * no booking. It reads the conversation and emits a typed decision:
 *
 *     { domain, confidence, reasoning, signals }
 *
 * Because the decision is a real object and not a free-text guess, the rest of
 * the graph can branch on it, log it, test it, and refuse to act on it when
 * confidence is low.
 *
 * Implementation note: we ask for structured output with method "jsonSchema".
 * LangChain's default ("functionCalling") forces `tool_choice`, which current
 * Claude models reject with a 400. "jsonSchema" uses native structured outputs.
 */

import type { BaseMessage } from "@langchain/core/messages";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import * as z from "zod";
import { DOMAINS, type Domain } from "../execution/registry.js";
import type { AgentStateType } from "../state.js";
import { REQUEST_TIMEOUT_MS } from "../../config.js";
import { screenUserMessage } from "../deterministic/safety.js";
import { makeModel, structuredOutputConfig } from "./model.js";
import { routerPrompt } from "./prompts.js";

/**
 * Marker on `reasoning` when the call itself failed (network, 429, bad key) as
 * opposed to the model genuinely judging the request unclear. Without this an
 * outage is indistinguishable from a wrong answer — which silently corrupts
 * any accuracy measurement.
 */
export const ROUTING_FAILURE_PREFIX = "Routing failed:";

export const RouteDecision = z.object({
  domain: z.enum(DOMAINS).describe("Which booking system this request belongs to."),
  confidence: z.number().min(0).max(1).describe("Honest probability that the domain is right."),
  reasoning: z.string().describe("One or two sentences explaining the choice."),
  signals: z.array(z.string()).describe("The user's own words that drove the decision."),
});

export type RouteDecision = z.infer<typeof RouteDecision>;

/** Compact recent conversation so the router can resolve follow-ups like "yes, book it". */
function transcript(messages: BaseMessage[], limit = 8): string {
  const lines: string[] = [];
  for (const message of messages.slice(-limit * 2)) {
    const kind = message.getType();
    if (kind !== "human" && kind !== "ai") continue;
    const text = message.text.trim();
    if (!text) continue; // skip tool-call-only assistant turns
    lines.push(`${kind === "human" ? "User" : "Assistant"}: ${text}`);
  }
  return lines.slice(-limit).join("\n");
}

export async function routeNode(state: AgentStateType): Promise<Partial<AgentStateType>> {
  // Routing is a classification, not a deep reasoning task: keep it cheap and fast.
  const base = await makeModel({ thinking: false, maxTokens: 1024 });
  const classifier = base.withStructuredOutput(RouteDecision, structuredOutputConfig());

  // Screen BEFORE classifying: an emergency must surface even if routing fails.
  const latestUser = [...state.messages].reverse().find((m) => m.getType() === "human");
  const safetyFlag = screenUserMessage(latestUser?.text ?? "");

  const conversation = transcript(state.messages);
  const carriedOver: Domain = state.domain;

  const question =
    `Conversation so far:\n${conversation || "(nothing yet)"}\n\n` +
    `The domain currently in play is "${carriedOver}". ` +
    `If the latest user message is a continuation of that, keep it. ` +
    `Classify the latest user message.`;

  try {
    // Enforce a deadline here too: an SDK that ignores its own timeout would
    // otherwise stall the whole turn with no error to retry on.
    const decision = await Promise.race([
      classifier.invoke([new SystemMessage(routerPrompt()), new HumanMessage(question)]),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error(`Router timed out after ${REQUEST_TIMEOUT_MS}ms`)),
          REQUEST_TIMEOUT_MS,
        ),
      ),
    ]);
    return {
      domain: decision.domain,
      confidence: decision.confidence,
      reasoning: decision.reasoning,
      signals: decision.signals,
      toolSteps: 0, // fresh budget for this turn
      safetyFlag,
    };
  } catch (error) {
    // A routing failure must not take the agent down — degrade to "ask the user".
    return {
      domain: "unclear",
      confidence: 0,
      reasoning: `${ROUTING_FAILURE_PREFIX} ${error instanceof Error ? error.message : String(error)}`,
      signals: [],
      toolSteps: 0,
      safetyFlag, // still surfaced even when classification failed
    };
  }
}
