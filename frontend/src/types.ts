export interface SummaryLine {
  label: string;
  value: string;
}

export interface ActionSummary {
  business: "CLINIC" | "FLORIST";
  title: string;
  lines: SummaryLine[];
  items?: Array<{ name: string; quantity: number; unitPrice: string; lineTotal: string }>;
  totals?: SummaryLine[];
  notice?: string;
}

export interface ActionConfirmation {
  business: "CLINIC" | "FLORIST";
  type: string;
  title: string;
  reference: string;
  status: string;
  lines: SummaryLine[];
  isDemo: boolean;
}

export interface PendingAction {
  id: string;
  type: string;
  status: string;
  summary: ActionSummary;
  expiresAt: string;
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: "USER" | "ASSISTANT";
  content: string;
  metadata: {
    pendingAction?: PendingAction;
    confirmation?: ActionConfirmation;
    aiMode?: string;
    toolCalls?: Array<{ name: string; ok: boolean }>;
    error?: { code: string };
  } | null;
  createdAt: string;
}

export interface SendMessageResponse {
  conversationId: string;
  message: ChatMessage;
  pendingAction: PendingAction | null;
  confirmation: ActionConfirmation | null;
  aiMode: string;
}

export interface ConversationResponse {
  id: string;
  title: string | null;
  businessType: "CLINIC" | "FLORIST" | null;
  messages: ChatMessage[];
  pendingAction: PendingAction | null;
}

export interface Health {
  status: string;
  database: string;
  aiMode: string;
  demoMode: boolean;
  timezone: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}
