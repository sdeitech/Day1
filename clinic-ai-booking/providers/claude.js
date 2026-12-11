// Anthropic Claude provider: tool-use loop on the Messages API.
import Anthropic from "@anthropic-ai/sdk";
import { toolDefs, runTool } from "../tools.js";

export const model = process.env.CLAUDE_MODEL || "claude-opus-5-5";
let client;
const getClient = () => (client ??= new Anthropic()); // ANTHROPIC_API_KEY or an `ant auth login` profile

export function newHistory() { return []; }

export async function runTurn(history, userText, { systemText, maxRounds }) {
  const messages = [...history, { role: "user", content: userText }];
  const trace = [];
  // Stable prompt is cached; the date line comes after the cache breakpoint.
  const [stable, ...rest] = systemText.split("\n\n#DYNAMIC\n");
  const system = [
    { type: "text", text: stable, cache_control: { type: "ephemeral" } },
    ...rest.map((text) => ({ type: "text", text })),
  ];

  try {
    for (let round = 0; round <= maxRounds; round++) {
      const response = await getClient().beta.messages.create({
        model,
        max_tokens: 16000,
        system,
        tools: toolDefs,
        messages,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "refusal") {
        history.splice(0, history.length, ...messages);
        return { reply: "Sorry, I can't help with that request. For anything else about appointments, I'm here!", trace };
      }
      if (response.stop_reason === "pause_turn") continue;

      const toolUses = response.content.filter((b) => b.type === "tool_use");
      if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
        history.splice(0, history.length, ...messages);
        const reply = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        return { reply: reply || "(no reply)", trace };
      }

      const results = toolUses.map((t) => {
        const r = runTool(t.name, t.input);
        trace.push({ tool: t.name, input: t.input, ok: r.ok, output: r.content.slice(0, 600) });
        return { type: "tool_result", tool_use_id: t.id, content: r.content, ...(r.ok ? {} : { is_error: true }) };
      });
      messages.push({ role: "user", content: results });
    }
    history.splice(0, history.length, ...messages);
    return { reply: "That took more steps than expected — could you rephrase what you need?", trace };
  } catch (err) {
    throw friendly(err);
  }
}

function friendly(err) {
  let msg = err?.message || String(err);
  if (err instanceof Anthropic.AuthenticationError || /credential|api[_ ]?key|auth/i.test(msg)) {
    msg = "Claude credentials missing or invalid. Add ANTHROPIC_API_KEY to clinic-ai-booking/.env and restart the server.";
  } else if (err instanceof Anthropic.RateLimitError) {
    msg = "Rate limited by the Claude API — wait a few seconds and try again.";
  } else if (err instanceof Anthropic.APIConnectionError) {
    msg = "Couldn't reach the Claude API. Check your internet connection.";
  } else if (err instanceof Anthropic.APIError) {
    msg = `Claude API error (${err.status}): ${msg}`;
  }
  const e = new Error(msg); e.status = 502; return e;
}
