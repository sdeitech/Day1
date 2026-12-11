/**
 * DETERMINISTIC LAYER — guardrails.
 *
 * Every rule in this file is pure TypeScript: same input, same verdict, no
 * model involved. These are the rules a prompt is not allowed to talk its way
 * out of.
 *
 * The intelligence layer PROPOSES a tool call. This layer decides whether it
 * actually runs. A blocked call is not an exception — it comes back to the
 * model as a tool result explaining what was wrong, so it can correct itself.
 */

import type { BaseMessage } from "@langchain/core/messages";
import type { AgentStateType } from "../state.js";
import { ALL_TOOLS, toolsForDomain } from "../execution/registry.js";
import { effectiveDomain } from "./policy.js";
import { screenFreeText } from "./safety.js";

export type GuardCode =
  | "UNKNOWN_TOOL"
  | "OUT_OF_DOMAIN"
  | "MISSING_PREREQUISITE"
  | "UNCONFIRMED_COMMIT"
  | "INVALID_ARGUMENT"
  | "DUPLICATE_COMMIT"
  | "UNSAFE_CONTENT";

export type GuardVerdict =
  | { allowed: true }
  | { allowed: false; code: GuardCode; message: string };

const ALLOW: GuardVerdict = { allowed: true };
const block = (code: GuardCode, message: string): GuardVerdict => ({ allowed: false, code, message });

export type ToolCallLike = { name: string; args: Record<string, unknown>; id?: string };

/**
 * Irreversible actions, and the lookup that must have succeeded first.
 * You cannot book a slot you never checked, or ship to a pincode you never verified.
 */
export const COMMIT_RULES: Record<string, { prerequisite: string; label: string }> = {
  clinic_book_appointment: { prerequisite: "clinic_check_availability", label: "appointment booking" },
  flowers_place_order: { prerequisite: "flowers_check_delivery", label: "flower order" },
};

export const isCommitTool = (name: string): boolean => name in COMMIT_RULES;

// ── message scanning helpers (pure) ───────────────────────────────────────

function isErrorResult(text: string): boolean {
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && ("error" in parsed || "blocked" in parsed);
  } catch {
    return false;
  }
}

/** Index of the last SUCCESSFUL result from `toolName`, or -1. */
function lastSuccessfulCall(messages: BaseMessage[], toolName: string): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.getType() !== "tool") continue;
    if (message.name !== toolName) continue;
    if (!isErrorResult(message.text)) return i;
  }
  return -1;
}

function hasUserTurnAfter(messages: BaseMessage[], index: number): boolean {
  for (let i = index + 1; i < messages.length; i += 1) {
    if (messages[i]?.getType() === "human") return true;
  }
  return false;
}

function alreadyCommitted(messages: BaseMessage[], extra: BaseMessage[], toolName: string, args: Record<string, unknown>): boolean {
  const fingerprint = JSON.stringify(args);
  for (const message of [...messages, ...extra]) {
    if (message.getType() !== "tool" || message.name !== toolName) continue;
    if (isErrorResult(message.text)) continue;
    // Same commit, same arguments, already succeeded.
    if (message.additional_kwargs?.["guard_fingerprint"] === fingerprint) return true;
  }
  return false;
}

// ── argument validation (pure) ────────────────────────────────────────────

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PINCODE_RE = /^\d{6}$/;

function validateArguments(name: string, args: Record<string, unknown>, now: Date): GuardVerdict {
  const todayIso = now.toISOString().slice(0, 10);

  for (const field of ["date", "deliveryDate"]) {
    const value = args[field];
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !DATE_RE.test(value)) {
      return block("INVALID_ARGUMENT", `'${field}' must be a YYYY-MM-DD date. Got: ${JSON.stringify(value)}`);
    }
    if (Number.isNaN(Date.parse(value))) {
      return block("INVALID_ARGUMENT", `'${field}' is not a real date: ${value}`);
    }
    if (value < todayIso) {
      return block(
        "INVALID_ARGUMENT",
        `'${field}' is in the past (${value}, today is ${todayIso}). Ask the user for a future date.`,
      );
    }
  }

  const pincode = args["pincode"];
  if (pincode !== undefined && (typeof pincode !== "string" || !PINCODE_RE.test(pincode))) {
    return block("INVALID_ARGUMENT", `'pincode' must be 6 digits. Got: ${JSON.stringify(pincode)}`);
  }

  // G7 — free text that gets persisted as health data, or printed on a card and
  // handed to a stranger. Screen it before either happens.
  for (const field of ["reason", "message", "patientName", "recipientName", "query"]) {
    const value = args[field];
    if (typeof value !== "string" || value.length === 0) continue;
    const verdict = screenFreeText(field, value);
    if (!verdict.ok) return block("UNSAFE_CONTENT", verdict.reason);
  }

  for (const field of ["patientName", "recipientName"]) {
    const value = args[field];
    if (value !== undefined && (typeof value !== "string" || value.trim().length < 2)) {
      return block("INVALID_ARGUMENT", `'${field}' looks empty or invented. Ask the user for the real name.`);
    }
  }

  return ALLOW;
}

// ── the gate ──────────────────────────────────────────────────────────────

/**
 * Decide whether one proposed tool call may run.
 *
 * @param pending results already produced for this same assistant turn, so two
 *        identical commits issued in parallel cannot both get through.
 */
export function checkToolCall(
  call: ToolCallLike,
  state: AgentStateType,
  pending: BaseMessage[] = [],
  now: Date = new Date(),
): GuardVerdict {
  // G1 — the tool has to exist.
  if (!ALL_TOOLS.some((tool) => tool.name === call.name)) {
    return block("UNKNOWN_TOOL", `There is no tool called '${call.name}'.`);
  }

  // G2 — defence in depth. The reasoner was only shown its domain's tools, but
  // a replayed or hallucinated call must not cross systems either.
  const domain = effectiveDomain(state);
  if (!toolsForDomain(domain).some((tool) => tool.name === call.name)) {
    return block(
      "OUT_OF_DOMAIN",
      `'${call.name}' does not belong to the '${domain}' domain this request was routed to.`,
    );
  }

  // G5 — arguments must be well formed before anything irreversible happens.
  const args = call.args ?? {};
  const argCheck = validateArguments(call.name, args, now);
  if (!argCheck.allowed) return argCheck;

  const rule = COMMIT_RULES[call.name];
  if (!rule) return ALLOW; // read-only tool: nothing further to prove

  // G3 — you cannot commit something you never looked up.
  const lookupIndex = lastSuccessfulCall(state.messages, rule.prerequisite);
  if (lookupIndex === -1) {
    return block(
      "MISSING_PREREQUISITE",
      `Refusing the ${rule.label}: '${rule.prerequisite}' has not returned successfully yet. ` +
        `Call it first and show the user the real options.`,
    );
  }

  // G4 — irreversible actions need the user to have spoken since the lookup.
  if (!hasUserTurnAfter(state.messages, lookupIndex)) {
    return block(
      "UNCONFIRMED_COMMIT",
      `Refusing the ${rule.label}: the user has not confirmed since you looked the options up. ` +
        `State exactly what you are about to book and wait for them to agree.`,
    );
  }

  // G6 — never charge twice for the same thing.
  if (alreadyCommitted(state.messages, pending, call.name, args)) {
    return block("DUPLICATE_COMMIT", `This exact ${rule.label} has already been completed. Do not repeat it.`);
  }

  return ALLOW;
}

/** Stable fingerprint stored on successful commits so G6 can spot repeats. */
export const fingerprintOf = (args: Record<string, unknown>): string => JSON.stringify(args);
