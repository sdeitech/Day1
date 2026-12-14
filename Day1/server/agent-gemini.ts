// Gemini backend (Google AI Studio key). Same loop as the others: ask the model, run the
// tools it calls (with approval where needed), repeat until it answers.
import { GoogleGenAI, type Content, type FunctionDeclaration, type Part } from "@google/genai";
import { GEMINI_MODEL, geminiApiKey } from "./config.js";
import { SYSTEM_PROMPT, dynamicContext } from "./prompt.js";
import { toolSchemas } from "./tools/index.js";
import { executeTool } from "./tools/execute.js";
import type { AgentOptions, ChatAgent } from "./agent.js";
import { newId } from "./store.js";
import { describeError } from "./errors.js";

// v1beta: where Google serves the "-latest" model aliases and full tool support (function calling + Google Search).
// Free-tier models are often briefly overloaded (503) or rate limited (429): retry with growing waits.
const ai = new GoogleGenAI({
  apiKey: geminiApiKey(),
  apiVersion: "v1beta",
  // Retry only "busy" errors. Not 429: an exhausted quota won't recover in seconds, so say so right away.
  httpOptions: { retryOptions: { attempts: 4, initialDelay: 2, maxDelay: 20, httpStatusCodes: [408, 500, 502, 503, 504] } },
});

/** Google Search runs as its own small call, so it works alongside our function tools on any Gemini model. */
export async function geminiWebSearch(query: string): Promise<string> {
  const res = await ai.models.generateContent({
    model: GEMINI_MODEL,
    contents: query,
    config: { tools: [{ googleSearch: {} }] },
  });
  const sources = (res.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [])
    .flatMap((c) => (c.web?.uri ? [`- ${c.web.title ?? c.web.uri}: ${c.web.uri}`] : []))
    .slice(0, 8);
  return `${res.text ?? "(no answer)"}${sources.length ? `\n\nSources:\n${sources.join("\n")}` : ""}`;
}

const webSearchDecl: FunctionDeclaration = {
  name: "web_search",
  description: "Search the web with Google for up-to-date facts: hotels, prices, availability, reviews, news, booking links.",
  parametersJsonSchema: {
    type: "object",
    properties: { query: { type: "string", description: "What to search for, as a full question or search phrase" } },
    required: ["query"],
  },
};

function declarations(): FunctionDeclaration[] {
  return [
    ...toolSchemas().map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })),
    webSearchDecl,
  ];
}

export class GeminiAgent implements ChatAgent {
  private readonly contents: Content[] = [];
  constructor(private opts: AgentOptions) {}

  async send(userText: string): Promise<string> {
    const turnStart = this.contents.length;
    this.contents.push({ role: "user", parts: [{ text: `<context>\n${dynamicContext()}\n</context>\n\n${userText}` }] });
    try {
      return await this.loop();
    } catch (e) {
      this.contents.length = turnStart; // keep history valid so the next message works
      throw e;
    }
  }

  private async loop(): Promise<string> {
    const tools = [{ functionDeclarations: declarations() }];
    const maxSteps = this.opts.maxSteps ?? 40;

    for (let step = 0; step < maxSteps; step++) {
      const res = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: this.contents,
        config: { systemInstruction: SYSTEM_PROMPT, tools },
      });

      const candidate = res.candidates?.[0];
      if (!candidate?.content) {
        const why = candidate?.finishReason ?? res.promptFeedback?.blockReason ?? "no reply";
        return `Gemini returned no answer (${why}). Try rephrasing.`;
      }
      // Keep the model's turn exactly as returned: it carries thought signatures Gemini needs back.
      this.contents.push(candidate.content);

      const calls = res.functionCalls ?? [];
      if (calls.length === 0) {
        const text = res.text ?? "";
        if (this.opts.verbose) process.stdout.write(text + "\n");
        return text;
      }

      // Run every call, then send all results back in one turn.
      const parts: Part[] = [];
      for (const call of calls) {
        const name = call.name ?? "";
        let ok = true;
        let content: string;
        if (name === "web_search") {
          if (this.opts.verbose) process.stdout.write(`\x1b[2m\n🔎 web_search ${JSON.stringify(call.args)}\n\x1b[0m`);
          const id = newId();
          this.opts.ctx.emit?.({ type: "tool", id, name, input: call.args ?? {} });
          try {
            content = await geminiWebSearch(String(call.args?.query ?? ""));
          } catch (e) {
            // Quota/limit errors end the whole turn with a clear message instead of letting the agent flail.
            if ((e as { status?: number }).status === 429) {
              this.opts.ctx.emit?.({ type: "tool_done", id, name, ok: false, result: describeError(e) });
              throw e;
            }
            ok = false;
            content = `web_search failed: ${describeError(e)}`;
          }
          this.opts.ctx.emit?.({ type: "tool_done", id, name, ok, result: content.slice(0, 1500) });
        } else {
          ({ ok, content } = await executeTool(name, call.args ?? {}, this.opts.ctx, this.opts.verbose));
        }
        parts.push({
          functionResponse: { id: call.id, name, response: ok ? { output: content } : { error: content } },
        });
      }
      this.contents.push({ role: "user", parts });
    }
    return "I stopped because this task took too many steps. Tell me how you'd like to continue.";
  }
}
