/** One step the agent took while answering. */
export interface ToolStep {
  kind: 'tool';
  id?: string;
  name: string;
  input: Record<string, unknown>;
  done: boolean;
  ok?: boolean;
  result?: string;
}

/** A question the agent asked you; `answer` is set once you replied. */
export interface AskStep {
  kind: 'ask';
  requestId?: string;
  question: string;
  answer?: string;
}

/** An action the agent wanted your OK for; `approved` is set once you decided. */
export interface ConfirmStep {
  kind: 'confirm';
  requestId?: string;
  summary: string;
  approved?: boolean;
}

export type AgentStep = ToolStep | AskStep | ConfirmStep;

export interface UserMessage {
  role: 'user';
  text: string;
  time: number;
}

export interface AgentMessage {
  role: 'agent';
  text: string;
  steps: AgentStep[];
  time: number;
  ms?: number;
}

export interface ErrorMessage {
  role: 'error';
  text: string;
  /** The message to send again with "Try again". */
  retry?: string;
  time: number;
}

export interface DividerMessage {
  role: 'divider';
  text: string;
}

export type ChatMessage = UserMessage | AgentMessage | ErrorMessage | DividerMessage;

/** The agent message being written right now. */
export interface LiveRun extends AgentMessage {
  status: string;
  thinking: string;
  /** Working time before the current stretch (pauses while waiting for you). */
  workedMs: number;
  /** When the current working stretch began; null while waiting for you. */
  resumedAt: number | null;
}
