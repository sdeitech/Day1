/**
 * Drives one conversational turn and prints what the intelligence layer did.
 *
 * The trace is the point of this demo: you can watch the agent decide WHICH
 * booking system a request belongs to, see exactly which tools it was handed as
 * a result, and then watch it use them.
 */

import { HumanMessage, isAIMessage, type BaseMessage } from "@langchain/core/messages";
import type { RunnableConfig } from "@langchain/core/runnables";
import { TRACE } from "./config.js";
import { toolsForDomain, type Domain } from "./agent/execution/registry.js";
import type { BookingAgent } from "./agent/graph.js";
import { CONFIDENCE_THRESHOLD } from "./agent/deterministic/policy.js";

const dim = (s: string) => `\u001b[2m${s}\u001b[0m`;
const bold = (s: string) => `\u001b[1m${s}\u001b[0m`;
const cyan = (s: string) => `\u001b[36m${s}\u001b[0m`;
const green = (s: string) => `\u001b[32m${s}\u001b[0m`;
const yellow = (s: string) => `\u001b[33m${s}\u001b[0m`;
const red = (s: string) => `\u001b[31m${s}\u001b[0m`;

type Update = Record<string, unknown> | undefined;

function messagesOf(update: Update): BaseMessage[] {
  const raw = update?.["messages"];
  return Array.isArray(raw) ? (raw as BaseMessage[]) : [];
}

function printRouting(update: Update): void {
  if (!TRACE) return;
  const domain = String(update?.["domain"] ?? "unclear") as Domain;
  const confidence = Number(update?.["confidence"] ?? 0);
  const reasoning = String(update?.["reasoning"] ?? "");
  const signals = Array.isArray(update?.["signals"]) ? (update["signals"] as string[]) : [];

  const acting: Domain =
    domain === "smalltalk" || domain === "unclear"
      ? domain
      : confidence >= CONFIDENCE_THRESHOLD
        ? domain
        : "unclear";

  const armed = toolsForDomain(acting).map((t) => t.name);

  console.log(dim("\n  ┌─ intelligence layer ─────────────────────────────"));
  console.log(dim("  │ ") + "routed to   " + cyan(bold(domain)) + dim(`  (confidence ${confidence.toFixed(2)})`));
  if (acting !== domain) {
    console.log(dim("  │ ") + "acting as   " + yellow(acting) + dim(`  (below ${CONFIDENCE_THRESHOLD} — will ask, not act)`));
  }
  if (reasoning) console.log(dim("  │ ") + "because     " + dim(reasoning));
  if (signals.length) console.log(dim("  │ ") + "signals     " + dim(signals.map((s) => `"${s}"`).join(", ")));
  console.log(dim("  │ ") + "tools armed " + dim(armed.length ? armed.join(", ") : "(none — conversation only)"));
  console.log(dim("  └──────────────────────────────────────────────────"));
}

function printToolCalls(update: Update): void {
  if (!TRACE) return;
  for (const message of messagesOf(update)) {
    if (!isAIMessage(message)) continue;
    for (const call of message.tool_calls ?? []) {
      console.log(dim("    → ") + green(call.name) + " " + dim(JSON.stringify(call.args)));
    }
  }
}

function printToolResults(update: Update): void {
  if (!TRACE) return;
  for (const message of messagesOf(update)) {
    const blocked = message.additional_kwargs?.["guard_blocked"];
    const text = message.text.replace(/\s+/g, " ").trim();

    if (blocked) {
      // A guardrail refused this call. Worth shouting about — it is the
      // deterministic layer overruling the model.
      let reason = text;
      try {
        reason = String(JSON.parse(message.text).reason ?? text);
      } catch {
        /* keep raw text */
      }
      console.log(dim("    ⨯ ") + red(`BLOCKED ${String(blocked)}`) + " " + dim(reason));
      continue;
    }

    console.log(dim("    ← ") + dim(text.length > 110 ? `${text.slice(0, 110)}…` : text));
  }
}

function lastAssistantText(update: Update): string {
  const messages = messagesOf(update);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message && isAIMessage(message) && message.text.trim()) return message.text.trim();
  }
  return "";
}

export async function runTurn(
  agent: BookingAgent,
  userText: string,
  config: RunnableConfig,
): Promise<string> {
  const stream = await agent.stream(
    { messages: [new HumanMessage(userText)] },
    { ...config, streamMode: "updates" },
  );

  let answer = "";

  for await (const chunk of stream) {
    for (const [node, update] of Object.entries(chunk as Record<string, Update>)) {
      switch (node) {
        case "route":
          printRouting(update);
          break;
        case "reason": {
          printToolCalls(update);
          const text = lastAssistantText(update);
          if (text) answer = text;
          break;
        }
        case "tools":
          printToolResults(update);
          break;
        case "finalize": {
          const text = lastAssistantText(update);
          if (text) answer = text;
          break;
        }
        default:
          break;
      }
    }
  }

  return answer || "(no reply)";
}

export { bold, cyan, dim, green, red, yellow };
