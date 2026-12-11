import { UiBlock } from './blocks.models';

export type WorkflowState =
  | 'Initialized'
  | 'IntentIdentified'
  | 'IdentityVerified'
  | 'InformationCollected'
  | 'AvailabilityValidated'
  | 'AwaitingConfirmation'
  | 'TransactionExecuting'
  | 'TransactionCompleted'
  | 'Failed'
  | 'Cancelled'
  | 'Expired'
  | 'RequiresClarification'
  | 'PendingPayment'
  | 'RequiresHumanIntervention'
  | 'TransactionStatusUnknown';

export interface AgentSummary {
  key: string;
  name: string;
  description: string;
  agentType: string;
  isDemo: boolean;
  welcomeMessage: string;
  supportsVoice: boolean;
}

export interface StartConversationResponse {
  conversationId: string;
  sessionId: string;
  welcomeMessage: string;
  isDemo: boolean;
}

export interface SendMessageRequest {
  message: string;
}

export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface ChatResponse {
  conversationId: string;
  messageId: string;
  message: string;
  workflowState: WorkflowState | string;
  blocks: UiBlock[] | null;
  isDemo: boolean;
  handover: boolean;
  usage: TokenUsage | null;
}

export type ConfirmationDecision = 'confirm' | 'reject';

export interface ConfirmationDecisionRequest {
  decision: ConfirmationDecision;
}

export interface ConversationSummary {
  id: string;
  agentKey: string;
  status: string;
  workflowState: string;
  startedAt: string;
  lastActivityAt: string;
  preview: string | null;
}

export type MessageRole = 'user' | 'assistant';

export interface ConversationMessage {
  id: string;
  role: MessageRole | string;
  content: string;
  createdAt: string;
  blocks: UiBlock[] | null;
}

export interface ConversationDetail {
  id: string;
  agentKey: string;
  status: string;
  workflowState: string;
  isDemo: boolean;
  messages: ConversationMessage[];
}

export interface FeedbackRequest {
  messageId: string | null;
  rating: 1 | -1;
  comment?: string;
}

/** SignalR server → client event payloads. */
export interface HubTextEvent {
  conversationId: string;
  text: string;
}

export interface HubErrorEvent {
  conversationId: string;
  message: string;
}
