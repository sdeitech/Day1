import { ChatMessage, ToolCall } from '../models/chat.models';

export interface JsonSchemaProperty {
  type: 'string' | 'number' | 'integer' | 'boolean';
  description?: string;
  enum?: string[];
  /** Local validation only (not sent to the LLM). */
  maxLength?: number;
  /** Local validation only (not sent to the LLM). Unicode-aware regex. */
  pattern?: string;
}

export interface JsonSchemaObject {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchemaObject;
}

export interface LlmRequest {
  systemPrompt: string;
  messages: ChatMessage[];
  tools: ToolDefinition[];
}

export interface LlmResponse {
  text: string;
  toolCalls: ToolCall[];
}

export interface LlmProvider {
  readonly name: string;
  isConfigured(): boolean;
  complete(request: LlmRequest): Promise<LlmResponse>;
}

/** Strips local-only keywords so the schema works with both Gemini and OpenAI. */
export function toWireSchema(schema: JsonSchemaObject): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const [key, p] of Object.entries(schema.properties)) {
    properties[key] = {
      type: p.type,
      ...(p.description ? { description: p.description } : {}),
      ...(p.enum ? { enum: p.enum } : {}),
    };
  }
  return { type: 'object', properties, ...(schema.required?.length ? { required: schema.required } : {}) };
}

/** Parses a tool result JSON string into a plain object (Gemini requires an object). */
export function parseToolContent(content: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { result: parsed };
  } catch {
    return { result: content };
  }
}
