import "dotenv/config";

/**
 * Generic agent settings. Provider and model selection live in
 * src/agent/intelligence/model.ts.
 */

/** Max output tokens per call. On Claude, thinking tokens count towards this. */
export const MAX_TOKENS = Number(process.env.AGENT_MAX_TOKENS ?? 8192);

/**
 * Adaptive thinking (Anthropic only — ignored by other providers).
 * Set AGENT_THINKING=off to omit it.
 */
export const THINKING_ENABLED = (process.env.AGENT_THINKING ?? "adaptive") !== "off";

/** Hard ceiling on reason->tool->reason cycles, so a confused agent can't spin forever. */
export const MAX_TOOL_STEPS = Number(process.env.AGENT_MAX_TOOL_STEPS ?? 8);

/** Print what the intelligence layer decided. This is the whole point of the demo. */
export const TRACE = (process.env.AGENT_TRACE ?? "on") !== "off";

/**
 * Where bookings are stored. A real SQLite file by default; tests override this
 * to ":memory:" so they never touch it.
 */
export const DATABASE_PATH = process.env.DATABASE_PATH ?? "./data/bookings.db";

/**
 * Hard ceiling on a single model call. Without this a hung request blocks the
 * agent forever — no error, no retry, just a stalled turn.
 */
export const REQUEST_TIMEOUT_MS = Number(process.env.AGENT_TIMEOUT_MS ?? 60_000);

/** How many web-search hits to pull back. Keep small: each one is untrusted text. */
export const SEARCH_MAX_RESULTS = Number(process.env.SEARCH_MAX_RESULTS ?? 5);

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}
