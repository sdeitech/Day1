// The agent = LLM (intelligence) + tools (access to real data / actions).
// This file owns the agent loop: send the conversation to Claude, run any tools
// it asks for, feed results back, repeat until Claude answers the user.
import Anthropic from "@anthropic-ai/sdk";
import { clinicTools } from "./tools/clinic.js";
import { floristTools } from "./tools/florist.js";
import { ToolError, todayISO } from "./tools/common.js";
import { demoChat, resetDemoSession } from "./demoAgent.js";

const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
// Demo mode: an offline rule-based stand-in for Claude that drives the same tools.
// On when DEMO_MODE=1, or automatically when no ANTHROPIC_API_KEY is set (DEMO_MODE=0 disables
// that, e.g. if you use `ant auth login` instead of a key). Also switches on if Claude rejects the credentials.
let demoMode = process.env.DEMO_MODE === "1" || (process.env.DEMO_MODE !== "0" && !process.env.ANTHROPIC_API_KEY);
export const isDemoMode = () => demoMode;
const MAX_STEPS = 12;
const client = new Anthropic();

// Runtime environments. The agent must know where it is running ("clinic software"
// vs "florist software"); "auto" gives it both toolsets and lets it detect intent.
export const ENVIRONMENTS = {
  clinic: {
    label: "City Care Clinic",
    tools: clinicTools,
    persona: "You are the appointment desk assistant for City Care Clinic.",
  },
  florist: {
    label: "Bloom & Petal Florist",
    tools: floristTools,
    persona: "You are the order assistant for Bloom & Petal Florist.",
  },
  auto: {
    label: "Smart Booking Desk",
    tools: [...clinicTools, ...floristTools],
    persona:
      "You are a booking assistant serving two businesses: City Care Clinic (doctor appointments) and Bloom & Petal Florist (flower orders). " +
      "First work out which one the user means from their intent. 'Book', 'order' and 'appointment' are ambiguous on their own; if you cannot tell, ask.",
  },
};

function systemPrompt(env) {
  return `${ENVIRONMENTS[env].persona}

How you work:
- You can only see and change data through your tools. Never invent doctors, products, prices, slots, ids or bookings; look them up.
- Collect every required detail before acting. If something is missing or ambiguous, ask for it: ask for at most two or three things at a time, briefly.
- Resolve relative dates ("tomorrow", "next Friday") against today's date and state the exact date back to the user.
- Before any booking, order or cancellation, show a short summary (with price) and get an explicit "yes". Then call the tool.
- If a tool returns an error, explain it plainly and offer the nearest alternative (another slot, day, doctor or product).
- After success, give the reference id and key details.
- Keep replies short and friendly. Use simple markdown (bold, short bullet lists). Currency is INR (₹).

Today's date is ${todayISO()} (${new Date().toLocaleDateString("en-US", { weekday: "long" })}).`;
}

// One conversation per browser session.
const sessions = new Map();

export function resetSession(id) {
  sessions.delete(id);
  resetDemoSession(id);
}

function getSession(id, env) {
  let s = sessions.get(id);
  if (!s || s.env !== env) {
    s = { env, messages: [] };
    sessions.set(id, s);
  }
  return s;
}

async function runTool(tools, block) {
  const tool = tools.find((t) => t.name === block.name);
  try {
    if (!tool) throw new ToolError(`Unknown tool ${block.name}`);
    const out = await tool.run(block.input ?? {});
    return { ok: true, output: out };
  } catch (err) {
    if (!(err instanceof ToolError)) console.error(`[tool ${block.name}]`, err);
    return { ok: false, output: err instanceof ToolError ? err.message : "Internal tool error." };
  }
}

/**
 * Handle one user message. Returns the final assistant text plus a trace of
 * every tool call so the UI can show what the agent did behind the scenes.
 */
export async function chat({ sessionId, env, message }) {
  if (!ENVIRONMENTS[env]) throw new Error(`Unknown environment ${env}`);
  if (demoMode) return demoChat({ sessionId, env, message });
  try {
    return await claudeChat({ sessionId, env, message });
  } catch (err) {
    const noCreds = err instanceof Anthropic.AuthenticationError || /credentials|api[_ ]?key/i.test(err?.message ?? "");
    if (!noCreds || process.env.DEMO_MODE === "0") throw err;
    console.warn("No valid Claude credentials: switching to offline demo mode.");
    demoMode = true;
    return demoChat({ sessionId, env, message });
  }
}

async function claudeChat({ sessionId, env, message }) {
  const session = getSession(sessionId, env);
  const { tools } = ENVIRONMENTS[env];
  const toolDefs = tools.map(({ name, description, input_schema }) => ({ name, description, input_schema }));
  const trace = [];

  // Work on a copy so a failed turn doesn't leave a half-finished history behind.
  const messages = [...session.messages, { role: "user", content: message }];

  for (let step = 0; step < MAX_STEPS; step++) {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: systemPrompt(env),
      tools: toolDefs,
      messages,
      output_config: { effort: "medium" },
      // On a safety decline, let the API re-run the request on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason === "refusal") {
      session.messages = messages;
      return { reply: "Sorry, I can't help with that request.", trace };
    }

    if (response.stop_reason === "pause_turn") continue;

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
      session.messages = messages;
      const reply = response.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return {
        reply: reply || (response.stop_reason === "max_tokens" ? "(Response was cut off, please try again.)" : "…"),
        trace,
      };
    }

    // Run all requested tools and return every result in a single user message.
    const results = [];
    for (const block of toolUses) {
      const r = await runTool(tools, block);
      trace.push({ tool: block.name, input: block.input, ok: r.ok, output: r.output });
      results.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: typeof r.output === "string" ? r.output : JSON.stringify(r.output),
        ...(r.ok ? {} : { is_error: true }),
      });
    }
    messages.push({ role: "user", content: results });
  }

  session.messages = messages;
  return { reply: "I took too many steps on that one. Could you rephrase or break it down?", trace };
}

export const modelName = MODEL;
export const displayModel = () => (demoMode ? "Demo mode (offline)" : MODEL);
