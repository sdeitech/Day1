// The ONLY file that talks to the Claude Agent SDK. The rest of the app calls askAgent().
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { env } from "../config/env.js";
import { SYSTEM_PROMPT } from "./systemPrompt.js";

export interface AgentAnswer {
  answer: string;
  usage: {
    costUsd: number;
    inputTokens: number;
    outputTokens: number;
    durationMs: number;
  };
}

export class AgentError extends Error {}

export async function askAgent(prompt: string, abortController: AbortController): Promise<AgentAnswer> {
  // The agent runs inside an empty temporary folder, so there is nothing to read.
  const workdir = await mkdtemp(join(tmpdir(), "assistant-"));

  try {
    const messages = query({
      prompt,
      options: {
        model: env.model,
        systemPrompt: SYSTEM_PROMPT,
        // Without a title, the SDK makes an extra (billed) API call to invent one.
        title: "Project assistant chat",
        cwd: workdir,
        tools: [], // Phase 2: no built-in tools at all
        permissionMode: "dontAsk", // deny anything not explicitly allowed
        settingSources: [], // ignore CLAUDE.md and settings files on this machine
        mcpServers: {},
        strictMcpConfig: true, // do not pick up MCP servers configured elsewhere
        persistSession: false, // sessions arrive in Phase 3
        maxTurns: 3,
        maxBudgetUsd: env.maxBudgetUsd,
        abortController,
        env: {
          ...process.env,
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
          // The default retries for minutes, even with a wrong key. Fail sooner.
          CLAUDE_CODE_MAX_RETRIES: "2",
        },
      },
    });

    // query() returns a stream of messages. The last "result" message holds the outcome.
    for await (const message of messages) {
      if (message.type !== "result") continue;

      if (message.subtype !== "success" || message.is_error) {
        const detail = message.subtype === "success" ? message.result : message.errors.join("; ");
        throw new AgentError(message.subtype === "success" ? detail : `${message.subtype}: ${detail}`);
      }

      return {
        answer: message.result,
        usage: {
          costUsd: message.total_cost_usd,
          inputTokens:
            message.usage.input_tokens +
            (message.usage.cache_creation_input_tokens ?? 0) +
            (message.usage.cache_read_input_tokens ?? 0),
          outputTokens: message.usage.output_tokens,
          durationMs: message.duration_ms,
        },
      };
    }

    throw new AgentError("The agent finished without a result.");
  } finally {
    await rm(workdir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  .catch(() => console.warn("Could not delete temp folder:", workdir));
  }
}
