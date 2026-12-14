import { buildSystemPrompt } from "./prompt.js";
import { tools, runTool } from "./tools.js";

const API_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_TOOL_ROUNDS = 10;
const MAX_RETRIES = 4;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function retryDelay(body, attempt) {
  const match = /try again in ([\d.]+)s/i.exec(body);
  if (match) return Math.ceil(Number(match[1]) * 1000) + 500;
  return Math.min(2 ** attempt * 1000, 20000);
}

const toFunctionTools = () =>
  tools.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: t.description,
      parameters: t.input_schema,
    },
  }));

export class BookingAgent {
  constructor({ onToolCall, onRetry } = {}) {
    this.apiKey = process.env.GROQ_API_KEY;
    this.model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
    this.system = buildSystemPrompt();
    this.tools = toFunctionTools();
    this.messages = [];
    this.onToolCall = onToolCall;
    this.onRetry = onRetry;
  }

  async complete() {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.3,
          messages: [{ role: "system", content: this.system }, ...this.messages],
          tools: this.tools,
          tool_choice: "auto",
        }),
      });

      if (res.ok) {
        const data = await res.json();
        return data.choices[0].message;
      }

      const body = await res.text();
      const retryable = res.status === 429 || res.status >= 500;

      if (!retryable || attempt >= MAX_RETRIES) {
        throw new Error(`API ${res.status}: ${body.slice(0, 200)}`);
      }

      const wait = retryDelay(body, attempt);
      this.onRetry?.(res.status, wait);
      await sleep(wait);
    }
  }

  async send(userMessage) {
    this.messages.push({ role: "user", content: userMessage });

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const message = await this.complete();
      this.messages.push(message);

      const calls = message.tool_calls || [];
      if (calls.length === 0) return (message.content || "").trim();

      for (const call of calls) {
        let input = {};
        try {
          input = JSON.parse(call.function.arguments || "{}");
        } catch {
          this.messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({ error: "Arguments were not valid JSON. Try again." }),
          });
          continue;
        }

        const result = await runTool(call.function.name, input);
        this.onToolCall?.(call.function.name, input, result);
        this.messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      }
    }

    return "Sorry - I'm having trouble completing that right now. Could you try again, or call the clinic directly?";
  }

  reset() {
    this.messages = [];
  }
}
