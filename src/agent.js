import Anthropic from "@anthropic-ai/sdk";
import { buildSystemPrompt } from "./prompt.js";
import { tools, runTool } from "./tools.js";
import { config } from "./config.js";

const MAX_TOOL_ROUNDS = 10;

export class BookingAgent {
  constructor({ onToolCall } = {}) {
    this.client = new Anthropic();
    this.system = buildSystemPrompt();
    this.messages = [];
    this.onToolCall = onToolCall;
  }

  async send(userMessage) {
    this.messages.push({ role: "user", content: userMessage });

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const response = await this.client.messages.create({
        model: config.model,
        max_tokens: config.maxTokens,
        system: [{ type: "text", text: this.system, cache_control: { type: "ephemeral" } }],
        tools,
        messages: this.messages,
      });

      this.messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "pause_turn") continue;

      const toolUses = response.content.filter((b) => b.type === "tool_use");
      if (toolUses.length === 0) return textOf(response);

      const results = await Promise.all(
        toolUses.map(async (call) => {
          const result = await runTool(call.name, call.input);
          this.onToolCall?.(call.name, call.input, result);
          return {
            type: "tool_result",
            tool_use_id: call.id,
            content: JSON.stringify(result),
            is_error: Boolean(result?.error),
          };
        }),
      );

      this.messages.push({ role: "user", content: results });
    }

    return "Sorry - I'm having trouble completing that right now. Could you try again, or call the clinic directly?";
  }

  reset() {
    this.messages = [];
  }
}

function textOf(response) {
  return response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}
