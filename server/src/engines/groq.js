// Groq client: every AI step in the app goes through callStructured(), an OpenAI-compatible chat
// completion that must return JSON matching a strict JSON schema.
import { LLMError } from "./errors.js";

export const GROQ_MODEL = () => process.env.GROQ_MODEL || "openai/gpt-oss-120b";
const URL = "https://api.groq.com/openai/v1/chat/completions";

export function groqAvailable() {
  return Boolean(process.env.GROQ_API_KEY);
}

// Free-tier keys allow ~8k tokens/minute, and the output cap counts toward it, so keep the cap modest.
const GROQ_MAX_TOKENS = Number(process.env.GROQ_MAX_TOKENS) || 6000;
const MAX_WAIT_MS = 65_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run one structured-output request and return the parsed JSON object.
 * @param {{name: string, system: string, user: string, schema: object, effort?: "low"|"medium"|"high"}} opts
 */
export async function callStructured({ name = "result", system, user, schema, effort = "medium" }) {
  if (!groqAvailable()) throw new LLMError("GROQ_API_KEY isn't set. Add it to the .env file in the project root and restart the server.", 401);
  const body = {
    model: GROQ_MODEL(),
    max_completion_tokens: GROQ_MAX_TOKENS,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
  };
  // gpt-oss models accept a reasoning effort. One step lower than the app's level gives the same
  // extractions on the samples at about half the tokens, which matters under free-tier limits.
  if (/gpt-oss/.test(body.model)) body.reasoning_effort = { low: "low", medium: "low", high: "medium" }[effort] ?? "low";

  let res;
  let waited = 0;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (err) {
      throw new LLMError(`Couldn't reach the Groq API (${err.name === "TimeoutError" ? "timed out" : "network error"}).`, 503);
    }
    // Groq checks the output against the schema on its side; a failed check is usually a one-off, so retry once.
    if (res.status === 400 && attempt === 0) {
      const err = await res.clone().json().catch(() => ({}));
      if (err?.error?.code === "json_validate_failed") {
        console.warn("Groq output failed its JSON check: retrying once");
        continue;
      }
    }
    // Rate limited: wait as long as Groq asks (within a budget) and try again.
    if (res.status !== 429 || attempt >= 3) break;
    const retryAfter = Number.parseFloat(res.headers.get("retry-after"));
    const wait = Math.ceil((Number.isFinite(retryAfter) ? retryAfter : 10) * 1000) + 250;
    if (waited + wait > MAX_WAIT_MS) break;
    console.warn(`Groq rate limit: retrying in ${(wait / 1000).toFixed(1)}s`);
    await res.body?.cancel();
    await sleep(wait);
    waited += wait;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 401 || res.status === 403) throw new LLMError("Groq rejected the API key. Check GROQ_API_KEY in .env.", 401);
    if (res.status === 429) throw new LLMError("Groq rate limit reached (free tier: about one consultation a minute). Wait a minute and run again.", 429);
    throw new LLMError(`Groq API error ${res.status}: ${msg}`, 502);
  }
  const choice = data.choices?.[0];
  if (choice?.finish_reason === "length") throw new LLMError("The model's output was cut off (token limit reached).", 502);
  try {
    return JSON.parse(choice?.message?.content ?? "");
  } catch {
    throw new LLMError("The model returned output that is not valid JSON.", 502);
  }
}
