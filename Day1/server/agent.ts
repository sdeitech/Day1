// Picks the AI backend. Both backends share the same tools, memory, prompt and approval rules.
import { PROVIDER, geminiApiKey } from "./config.js";
import type { RunContext } from "./tools/types.js";

export interface AgentOptions {
  ctx: RunContext;
  /** Print progress (text, thinking, tool calls) to the terminal. */
  verbose?: boolean;
  maxSteps?: number;
}

export interface ChatAgent {
  /** Send one user message; resolves with the agent's final text reply. */
  send(userText: string): Promise<string>;
}

export async function createAgent(opts: AgentOptions): Promise<ChatAgent> {
  if (PROVIDER === "gemini") {
    if (!geminiApiKey()) throw new Error("LLM_PROVIDER is gemini but GEMINI_API_KEY is not set. Add it to .env.");
    const { GeminiAgent } = await import("./agent-gemini.js");
    return new GeminiAgent(opts);
  }
  if (PROVIDER === "openai") {
    if (!process.env.OPENAI_API_KEY) throw new Error("LLM_PROVIDER is openai but OPENAI_API_KEY is not set. Add it to .env.");
    const { OpenAIAgent } = await import("./agent-openai.js");
    return new OpenAIAgent(opts);
  }
  const { ClaudeAgent } = await import("./agent-claude.js");
  return new ClaudeAgent(opts);
}
