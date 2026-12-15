export interface FieldDef {
  key: string;
  label: string;
  type: string;
  description?: string;
  choiceFrom?: string;
}

export interface BusinessDomain {
  id: number;
  name: string;
  category: string;
  systemInstructions: string;
  requiredFields: FieldDef[];
  quickPrompts: string[];
}

export interface Booking {
  id: number;
  reference: string;
  domainId: number;
  domainName: string;
  category: string;
  customerName: string;
  scheduledDateTime: string;
  details: Record<string, unknown> | null;
  status: string;
  createdAt: string;
  updatedAt?: string | null;
}

export interface ToolCallInfo {
  name: string;
  arguments: unknown;
  result: unknown;
}

export interface ToolLogEntry extends ToolCallInfo {
  at: Date;
}

export interface ChatResponse {
  sessionId: string;
  reply: string;
  booking?: Booking | null;
  toolCalls: ToolCallInfo[];
  collectedFields: Record<string, string>;
  engine: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  time: Date;
  error?: boolean;
}

export interface LlmStatus {
  engine: 'mock' | 'live';
  model: string;
  keyMissing: boolean;
}
