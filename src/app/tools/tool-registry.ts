import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { prepareToolResultForModel } from '../guardrails/guardrails';
import { ToolDefinition } from '../llm/llm.types';
import { ToolCall } from '../models/chat.models';
import { AnyAgentTool, ToolFactory } from './agent-tool';
import { bookAppointmentTool, getAppointmentsTool } from './appointment.tool';
import { fetchCustomUrlDataTool } from './fetch-url.tool';
import { validateToolArgs } from './schema-validator';
import { getIndiaTemperatureTool } from './weather.tool';

/** ➕ Register new tools here. */
export const DEFAULT_TOOL_FACTORIES: ToolFactory[] = [
  getIndiaTemperatureTool,
  bookAppointmentTool,
  getAppointmentsTool,
  fetchCustomUrlDataTool,
];

/** The tools available to the agent. Override in tests to inject fakes. */
export const AGENT_TOOLS = new InjectionToken<AnyAgentTool[]>('AGENT_TOOLS', {
  providedIn: 'root',
  factory: () => DEFAULT_TOOL_FACTORIES.map((create) => create()),
});

@Injectable({ providedIn: 'root' })
export class ToolRegistry {
  readonly tools: Record<string, AnyAgentTool> = buildRegistry(inject(AGENT_TOOLS));

  definitions(): ToolDefinition[] {
    return Object.values(this.tools).map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  statusFor(call: ToolCall): string {
    const tool = this.tools[call.name];
    try {
      return tool?.statusMessage?.(call.args) ?? `Running ${call.name}…`;
    } catch {
      return `Running ${call.name}…`;
    }
  }

  /**
   * Runs a tool call with guardrails and ALWAYS resolves to a JSON string for the LLM
   * (errors are returned as data so the model can recover instead of the loop crashing).
   */
  async execute(call: ToolCall): Promise<string> {
    const { maxToolResultChars } = environment.guardrails;
    const tool = this.tools[call.name];
    if (!tool) {
      return prepareToolResultForModel(
        { error: `Unknown tool "${call.name}". Available tools: ${Object.keys(this.tools).join(', ')}` },
        maxToolResultChars,
      );
    }

    const validation = validateToolArgs(tool.parameters, call.args);
    if (!validation.ok) {
      return prepareToolResultForModel({ error: 'Invalid arguments', details: validation.errors }, maxToolResultChars);
    }

    try {
      const result = await withTimeout(tool.execute(validation.value), environment.agent.toolTimeoutMs);
      return prepareToolResultForModel(result, maxToolResultChars);
    } catch (err) {
      return prepareToolResultForModel({ error: describeToolError(err) }, maxToolResultChars);
    }
  }
}

function buildRegistry(tools: AnyAgentTool[]): Record<string, AnyAgentTool> {
  const registry: Record<string, AnyAgentTool> = {};
  for (const tool of tools) {
    if (registry[tool.name]) throw new Error(`Duplicate tool name: ${tool.name}`);
    registry[tool.name] = tool;
  }
  return registry;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Tool timed out after ${ms / 1000}s`)), ms);
    promise.then(
      (v) => (clearTimeout(timer), resolve(v)),
      (e) => (clearTimeout(timer), reject(e)),
    );
  });
}

function describeToolError(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    return err.status === 0 ? 'Network error (offline or blocked by CORS).' : `HTTP ${err.status} ${err.statusText}`.trim();
  }
  if (err instanceof Error) return err.name === 'TimeoutError' ? 'Request timed out.' : err.message;
  return 'Unknown error';
}
