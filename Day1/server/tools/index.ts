// The tool registry. To give the agent a new ability (a real booking API, email,
// calendar, smart home...), write a file like weather.ts and add it to this list.
import { z } from "zod";
import type Anthropic from "@anthropic-ai/sdk";
import type { AgentTool } from "./types.js";
import { weatherTool } from "./weather.js";
import { rememberTool, forgetTool } from "./memory.js";
import { askUserTool, notifyTool, openUrlTool } from "./interaction.js";
import { createWatchTool, listWatchesTool, cancelWatchTool } from "./watches.js";

export const TOOLS: AgentTool<any>[] = [
  askUserTool,
  rememberTool,
  forgetTool,
  weatherTool,
  createWatchTool,
  listWatchesTool,
  cancelWatchTool,
  notifyTool,
  openUrlTool,
];

export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));

/** Our tools as provider-neutral JSON Schema (generated from the zod schemas). */
export function toolSchemas(): { name: string; description: string; parameters: Record<string, unknown> }[] {
  return TOOLS.map((t) => {
    const { $schema, ...parameters } = z.toJSONSchema(t.schema, { io: "input" }) as Record<string, unknown>;
    return { name: t.name, description: t.description, parameters };
  });
}

/** Tool definitions sent to Claude: ours plus Anthropic-hosted web search/fetch. */
export function toolDefinitions(): Anthropic.Beta.Messages.BetaToolUnion[] {
  const custom: Anthropic.Beta.Messages.BetaTool[] = toolSchemas().map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as Anthropic.Beta.Messages.BetaTool.InputSchema,
    eager_input_streaming: true,
  }));
  return [
    ...custom,
    { type: "web_search_20260318", name: "web_search", max_uses: 8 },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: 8 },
  ];
}
