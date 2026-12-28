import { JsonSchemaObject } from '../llm/llm.types';

/**
 * A tool the agent can call.
 *
 * To add a new tool:
 *   1. Create `my-thing.tool.ts` exporting a factory `myThingTool(): AgentTool<...>`
 *      (you may call `inject(...)` inside the factory).
 *   2. Add the factory to DEFAULT_TOOL_FACTORIES in tool-registry.ts.
 */
export interface AgentTool<TArgs = Record<string, unknown>> {
  /** Name the LLM uses to call the tool. */
  name: string;
  /** Tell the LLM *when* to use this tool. */
  description: string;
  parameters: JsonSchemaObject;
  /** Shown in the UI while the tool runs, e.g. "Checking weather in Nagpur…". */
  statusMessage?: (args: TArgs) => string;
  /** Receives arguments that have already passed schema validation. */
  execute: (args: TArgs) => Promise<unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyAgentTool = AgentTool<any>;
export type ToolFactory = () => AnyAgentTool;
