import { z } from "zod";

/** Live progress, for UIs that show what the agent is doing. */
export type AgentEvent =
  | { type: "tool"; id: string; name: string; input: unknown }
  | { type: "tool_done"; id: string; name: string; ok: boolean; result: string }
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string };

/** How a tool talks to the human. Interactive runs ask in the terminal; background runs can't. */
export interface RunContext {
  interactive: boolean;
  /** Ask the user a question and wait for the answer. Only when interactive. */
  ask(question: string): Promise<string>;
  /** Ask yes/no before a sensitive action. Background runs queue it instead and return false. */
  confirm(summary: string, tool: string, input: unknown): Promise<boolean>;
  /** Optional live progress feed (the web UI uses it; the terminal doesn't need it). */
  emit?(event: AgentEvent): void;
  /** Which watch started this run, if any. */
  watchId?: string;
}

export interface AgentTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  schema: S;
  /** If set, the user must approve the call before it runs (spends money, contacts people, acts for you). */
  approval?: (input: z.infer<S>) => string;
  run(input: z.infer<S>, ctx: RunContext): Promise<string>;
}

export function defineTool<S extends z.ZodObject>(tool: AgentTool<S>): AgentTool<S> {
  return tool;
}
