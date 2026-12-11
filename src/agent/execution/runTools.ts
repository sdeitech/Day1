/**
 * EXECUTION LAYER — the only place where anything actually happens.
 *
 * This replaces LangGraph's prebuilt ToolNode so that every proposed call
 * passes through the deterministic guardrails first. A blocked call is not an
 * exception: it returns to the model as a tool result explaining the problem,
 * which is what lets the agent correct itself instead of dying.
 *
 * Invariant: every tool_call in the assistant turn gets exactly one
 * tool_result back, blocked or not. Anything else corrupts the next turn.
 */

import { ToolMessage, isAIMessage } from "@langchain/core/messages";
import {
  checkToolCall,
  fingerprintOf,
  isCommitTool,
  type ToolCallLike,
} from "../deterministic/guardrails.js";
import type { AgentStateType } from "../state.js";
import { ALL_TOOLS } from "./registry.js";

function result(
  call: ToolCallLike,
  content: string,
  extra: Record<string, unknown> = {},
): ToolMessage {
  return new ToolMessage({
    content,
    tool_call_id: call.id ?? "unknown",
    name: call.name,
    additional_kwargs: extra,
  });
}

export async function executeTools(state: AgentStateType): Promise<Partial<AgentStateType>> {
  const last = state.messages.at(-1);
  if (!last || !isAIMessage(last)) return {};

  const calls = (last.tool_calls ?? []) as ToolCallLike[];
  const produced: ToolMessage[] = [];

  for (const call of calls) {
    const verdict = checkToolCall(call, state, produced);

    if (!verdict.allowed) {
      produced.push(
        result(call, JSON.stringify({ blocked: verdict.code, reason: verdict.message }, null, 2), {
          guard_blocked: verdict.code,
        }),
      );
      continue;
    }

    const tool = ALL_TOOLS.find((candidate) => candidate.name === call.name);
    if (!tool) {
      // checkToolCall already rejects unknown tools; belt and braces.
      produced.push(result(call, JSON.stringify({ error: `Unknown tool '${call.name}'.` })));
      continue;
    }

    try {
      const output = String(await tool.invoke(call.args));
      // Tag successful commits so the duplicate guard can recognise a repeat.
      const extra = isCommitTool(call.name) ? { guard_fingerprint: fingerprintOf(call.args) } : {};
      produced.push(result(call, output, extra));
    } catch (error) {
      produced.push(
        result(
          call,
          JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
        ),
      );
    }
  }

  return { messages: produced };
}
