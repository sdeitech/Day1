// OpenAI backend (Responses API). Same loop as the Claude one: ask the model, run the
// tools it calls (with approval where needed), repeat until it answers.
import OpenAI from "openai";
import { OPENAI_MODEL, OPENAI_REASONING_EFFORT } from "./config.js";
import { SYSTEM_PROMPT, dynamicContext } from "./prompt.js";
import { toolSchemas } from "./tools/index.js";
import { executeTool } from "./tools/execute.js";
import type { AgentOptions, ChatAgent } from "./agent.js";

const client = new OpenAI(); // reads OPENAI_API_KEY

function tools(): OpenAI.Responses.Tool[] {
  return [
    ...toolSchemas().map(
      (t): OpenAI.Responses.FunctionTool => ({
        type: "function",
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: false, // our schemas have optional fields; inputs are validated with zod instead
      }),
    ),
    { type: "web_search" }, // OpenAI's hosted web search
  ];
}

const reasoning =
  OPENAI_REASONING_EFFORT === "none-sent"
    ? {}
    : { reasoning: { effort: OPENAI_REASONING_EFFORT as OpenAI.ReasoningEffort } };

export class OpenAIAgent implements ChatAgent {
  /** OpenAI keeps the conversation server-side; we chain turns by response id. */
  private lastResponseId: string | undefined;
  constructor(private opts: AgentOptions) {}

  async send(userText: string): Promise<string> {
    let input: OpenAI.Responses.ResponseInput = [
      { role: "user", content: `<context>\n${dynamicContext()}\n</context>\n\n${userText}` },
    ];
    const toolList = tools();
    const maxSteps = this.opts.maxSteps ?? 40;

    for (let step = 0; step < maxSteps; step++) {
      const res = await client.responses.create({
        model: OPENAI_MODEL,
        instructions: SYSTEM_PROMPT, // not inherited across previous_response_id, so send every time
        input,
        tools: toolList,
        previous_response_id: this.lastResponseId,
        ...reasoning,
      });
      this.lastResponseId = res.id;

      if (this.opts.verbose) {
        for (const item of res.output) {
          if (item.type === "web_search_call") process.stdout.write(`\x1b[2m\n🔎 web_search…\n\x1b[0m`);
        }
      }

      for (const item of res.output) {
        if (item.type !== "web_search_call") continue;
        const query = item.action?.type === "search" ? item.action.query : undefined;
        this.opts.ctx.emit?.({ type: "tool", id: item.id, name: "web_search", input: query ? { query } : {} });
        this.opts.ctx.emit?.({ type: "tool_done", id: item.id, name: "web_search", ok: item.status !== "failed", result: "" });
      }

      const calls = res.output.filter(
        (o): o is OpenAI.Responses.ResponseFunctionToolCall => o.type === "function_call",
      );
      if (calls.length === 0) {
        if (res.status === "incomplete") {
          const why = res.incomplete_details?.reason ?? "unknown reason";
          return `My reply was cut short (${why}). Please try again or simplify the request.`;
        }
        if (this.opts.verbose) process.stdout.write(res.output_text + "\n");
        return res.output_text;
      }

      // Run every call, then send all results back together.
      input = [];
      for (const call of calls) {
        let args: unknown;
        try {
          args = JSON.parse(call.arguments || "{}");
        } catch {
          input.push({ type: "function_call_output", call_id: call.call_id, output: "Error: arguments were not valid JSON" });
          continue;
        }
        const r = await executeTool(call.name, args, this.opts.ctx, this.opts.verbose);
        input.push({ type: "function_call_output", call_id: call.call_id, output: r.ok ? r.content : `Error: ${r.content}` });
      }
    }
    return "I stopped because this task took too many steps. Tell me how you'd like to continue.";
  }
}
