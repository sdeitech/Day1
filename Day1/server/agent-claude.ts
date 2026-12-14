// Claude backend. The agent loop: send the conversation to Claude, run the tools it asks for, repeat
// until it answers. Written by hand (not the SDK tool runner) so every sensitive tool
// call can stop for the user's approval.
import Anthropic from "@anthropic-ai/sdk";
import { ANTHROPIC_MODEL } from "./config.js";
import { SYSTEM_PROMPT, dynamicContext } from "./prompt.js";
import { toolDefinitions } from "./tools/index.js";
import { executeTool } from "./tools/execute.js";
import type { AgentOptions, ChatAgent } from "./agent.js";

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type ToolResult = Anthropic.Beta.Messages.BetaToolResultBlockParam;

const client = new Anthropic(); // ANTHROPIC_API_KEY, or an `ant auth login` profile
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

export class ClaudeAgent implements ChatAgent {
  readonly messages: MessageParam[] = [];
  constructor(private opts: AgentOptions) {}

  /** Send one user message; returns Claude's final text reply. */
  async send(userText: string): Promise<string> {
    const turnStart = this.messages.length;
    // Fresh facts (time, memory) ride along with each user turn instead of in the
    // system prompt, so the system prompt and earlier turns stay cached.
    this.messages.push({
      role: "user",
      content: [
        { type: "text", text: `<context>\n${dynamicContext()}\n</context>` },
        { type: "text", text: userText },
      ],
    });

    const tools = toolDefinitions();
    const maxSteps = this.opts.maxSteps ?? 40;
    let parseRetries = 0;

    for (let step = 0; step < maxSteps; step++) {
      const stream = client.beta.messages.stream({
        model: ANTHROPIC_MODEL,
        max_tokens: 64000,
        thinking: { type: "adaptive", display: "summarized" },
        output_config: { effort: "high" },
        // If a safety classifier declines, the API retries on a suitable fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: SYSTEM_PROMPT }],
        tools,
        messages: this.messages,
      });

      if (this.opts.verbose) {
        let thinking = false;
        stream.on("thinking", (delta) => {
          if (!thinking) process.stdout.write(dim("\n💭 "));
          thinking = true;
          process.stdout.write(dim(delta));
        });
        stream.on("text", (delta) => {
          if (thinking) process.stdout.write("\n\n");
          thinking = false;
          process.stdout.write(delta);
        });
        stream.on("streamEvent", (ev) => {
          if (ev.type === "content_block_start" && ev.content_block.type === "server_tool_use") {
            process.stdout.write(dim(`\n🔎 ${ev.content_block.name}…\n`));
          }
        });
      }

      const emit = this.opts.ctx.emit;
      if (emit) {
        stream.on("thinking", (delta) => emit({ type: "thinking", delta }));
        stream.on("text", (delta) => emit({ type: "text", delta }));
        stream.on("contentBlock", (block) => {
          if (block.type === "server_tool_use") emit({ type: "tool", id: block.id, name: block.name, input: block.input });
          else if ("tool_use_id" in block) {
            emit({ type: "tool_done", id: block.tool_use_id, name: block.type.replace(/_tool_result$/, ""), ok: true, result: "" });
          }
        });
      }

      let message: Anthropic.Beta.Messages.BetaMessage;
      try {
        message = await stream.finalMessage();
        parseRetries = 0;
      } catch (err) {
        // A garbled streamed tool input or a dropped connection: re-issue the turn. API errors propagate.
        if (err instanceof Anthropic.APIError || parseRetries++ >= 2) throw err;
        continue;
      }

      const toolUses = message.content.filter(
        (b): b is Anthropic.Beta.Messages.BetaToolUseBlock => b.type === "tool_use",
      );

      if (message.stop_reason === "refusal") {
        this.messages.length = turnStart; // roll back the whole declined turn so the conversation can continue
        return "Sorry, I can't help with that request.";
      }
      if (message.stop_reason === "pause_turn") {
        this.messages.push({ role: "assistant", content: message.content });
        continue;
      }
      if (message.stop_reason === "max_tokens") {
        throw new Error("Reply was cut off (max_tokens). Try a smaller request.");
      }

      this.messages.push({ role: "assistant", content: message.content });
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) {
        if (this.opts.verbose) process.stdout.write("\n");
        return message.content
          .filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === "text")
          .map((b) => b.text)
          .join("");
      }

      // Run every requested tool, then return all results in a single user message.
      const results: ToolResult[] = [];
      for (const call of toolUses) results.push(await this.runTool(call));
      this.messages.push({ role: "user", content: results });
    }
    return "I stopped because this task took too many steps. Tell me how you'd like to continue.";
  }

  private async runTool(call: Anthropic.Beta.Messages.BetaToolUseBlock): Promise<ToolResult> {
    const r = await executeTool(call.name, call.input, this.opts.ctx, this.opts.verbose);
    return { type: "tool_result", tool_use_id: call.id, content: r.content, ...(r.ok ? {} : { is_error: true }) };
  }
}
