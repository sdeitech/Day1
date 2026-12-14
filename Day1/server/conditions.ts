import { ANTHROPIC_MODEL, OPENAI_MODEL, PROVIDER } from "./config.js";
import type { Condition, Operator } from "./store.js";
import { observeWeather } from "./tools/weather.js";

function compare(value: number, op: Operator, threshold: number): boolean {
  switch (op) {
    case "<": return value < threshold;
    case "<=": return value <= threshold;
    case ">": return value > threshold;
    case ">=": return value >= threshold;
  }
}

export type Check = { met: boolean; observation: string };

export async function checkCondition(c: Condition): Promise<Check> {
  if (c.type === "weather") {
    // Plain code, no AI: free to run as often as you like.
    const { value, place } = await observeWeather(c);
    return {
      met: compare(value, c.operator, c.threshold),
      observation: `${c.metric}${c.day_offset ? ` (day +${c.day_offset})` : ""} in ${place} = ${value} (want ${c.operator} ${c.threshold})`,
    };
  }

  // Free-form condition: a short, low-effort AI call with web search.
  const question =
    `Current time: ${new Date().toString()}\n` +
    `Answer this yes/no question using up-to-date information from the web:\n${c.question}\n\n` +
    `Reply with one sentence of evidence, then a final line that is exactly "VERDICT: YES" or "VERDICT: NO". ` +
    `If you can't verify it, answer NO.`;
  const ask = { openai: askOpenAI, anthropic: askClaude, gemini: askGemini }[PROVIDER];
  const text = (await ask(question)).trim();
  return { met: /VERDICT:\s*YES\s*$/i.test(text), observation: text.replace(/\s*VERDICT:.*$/is, "").slice(0, 400) };
}

async function askClaude(question: string): Promise<string> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic();
  const messages: import("@anthropic-ai/sdk").default.MessageParam[] = [{ role: "user", content: question }];
  for (let i = 0; i < 4; i++) {
    const res = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 16000,
      output_config: { effort: "low" },
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 3 }],
      messages,
    });
    if (res.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }
    return res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  }
  return "Check did not finish. VERDICT: NO";
}

async function askGemini(question: string): Promise<string> {
  const { geminiWebSearch } = await import("./agent-gemini.js");
  return (await geminiWebSearch(question)).split("\n\nSources:\n")[0]!; // the verdict must be the last line
}

async function askOpenAI(question: string): Promise<string> {
  const { default: OpenAI } = await import("openai");
  const client = new OpenAI();
  const res = await client.responses.create({
    model: OPENAI_MODEL,
    input: question,
    tools: [{ type: "web_search" }],
  });
  return res.output_text;
}
