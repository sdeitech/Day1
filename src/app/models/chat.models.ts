/** Provider-neutral chat model. Gemini/OpenAI adapters translate to and from this. */

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
  /** Gemini "thought signature" that must be echoed back with the function call. */
  thoughtSignature?: string;
}

interface BaseMessage {
  id: string;
  timestamp: number;
}

export interface UserMessage extends BaseMessage {
  role: 'user';
  content: string;
}

export interface AssistantMessage extends BaseMessage {
  role: 'assistant';
  content: string;
  toolCalls?: ToolCall[];
}

export interface ToolResultMessage extends BaseMessage {
  role: 'tool';
  toolCallId: string;
  name: string;
  /** JSON string returned by the tool. */
  content: string;
}

/** UI-only message (guardrail blocks, errors). Never sent to the LLM. */
export interface NoticeMessage extends BaseMessage {
  role: 'notice';
  content: string;
  level: 'info' | 'warning' | 'error';
}

export type ChatMessage = UserMessage | AssistantMessage | ToolResultMessage | NoticeMessage;

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
