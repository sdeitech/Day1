import { z } from "zod";
import { logger } from "../config/logger.js";
import { AppError } from "../utils/errors.js";
import { clinicTools } from "./clinic.tools.js";
import { commonTools } from "./common.tools.js";
import { floristTools } from "./florist.tools.js";
import type { ToolContext, ToolDefinition, ToolResult } from "./types.js";

/** JSON-schema shape of a function tool for the OpenAI Responses API. */
export interface FunctionToolSpec {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  strict: boolean;
}

/**
 * The ONLY operations the model can trigger. Each one is a typed backend
 * function with Zod-validated arguments; there is no generic SQL, HTTP or
 * shell tool, so the model cannot run arbitrary queries or commands.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  constructor(tools: ToolDefinition[]) {
    for (const tool of tools) {
      if (this.tools.has(tool.name)) throw new Error(`Duplicate tool name: ${tool.name}`);
      this.tools.set(tool.name, tool);
    }
  }

  names(): string[] {
    return [...this.tools.keys()];
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  toFunctionTools(): FunctionToolSpec[] {
    return [...this.tools.values()].map((tool) => {
      const { $schema: _ignored, ...parameters } = z.toJSONSchema(tool.schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
      return { type: "function", name: tool.name, description: tool.description, parameters, strict: false };
    });
  }

  /** Executes a tool call safely: never throws, always returns a structured result. */
  async execute(name: string, rawArguments: string, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) return { ok: false, error: { code: "UNKNOWN_TOOL", message: `Tool "${name}" does not exist.` } };

    let args: unknown;
    try {
      args = rawArguments.trim() === "" ? {} : JSON.parse(rawArguments);
    } catch {
      return { ok: false, error: { code: "VALIDATION_ERROR", message: "Tool arguments were not valid JSON." } };
    }

    const parsed = tool.schema.safeParse(args);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Some details are missing or invalid. Ask the user for the missing/invalid fields.",
          details: parsed.error.issues.map((i) => ({ field: i.path.join("."), problem: i.message })),
        },
      };
    }

    if (tool.business !== "COMMON") ctx.turn.businesses.add(tool.business);
    try {
      return { ok: true, data: await tool.handler(parsed.data, ctx) };
    } catch (error) {
      if (error instanceof AppError) {
        return { ok: false, error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } };
      }
      logger.error({ err: error, tool: name }, "tool execution failed");
      return {
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "The booking system had a temporary problem. Apologise and suggest trying again shortly." },
      };
    }
  }
}

export const allTools: ToolDefinition[] = [...clinicTools, ...floristTools, ...commonTools] as ToolDefinition[];

export const createToolRegistry = (): ToolRegistry => new ToolRegistry(allTools);
