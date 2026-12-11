export interface PagedResult<T> {
  items: T[];
  total: number;
}

export interface AgentDashboardRow {
  agentKey: string;
  conversations: number;
  transactions: number;
  tokens: number;
  cost: number;
}

export interface DashboardStats {
  conversations: number;
  activeConversations: number;
  transactions: number;
  completedTransactions: number;
  failedTransactions: number;
  pendingHandovers: number;
  totalTokens: number;
  estimatedCost: number;
  byAgent: AgentDashboardRow[];
}

export interface AgentConfig {
  key: string;
  name: string;
  description: string;
  agentType: string;
  enabled: boolean;
  llmProvider: string;
  model: string;
  temperature: number;
  maxIterations: number;
  maxTokensPerTurn: number;
  sessionTimeoutMinutes: number;
  supportedLanguages: string[];
  businessHours: string;
  allowTextConfirmation: boolean;
  escalationKeywords: string[];
  welcomeMessage: string;
  knowledgeEnabled: boolean;
  requiredFields: string[];
  version: number;
  updatedAt: string;
}

/** AgentConfig minus key/updatedAt; `version` is sent back for optimistic concurrency. */
export type AgentConfigUpdate = Omit<AgentConfig, 'key' | 'updatedAt'>;

export interface PromptVersion {
  id: string;
  version: number;
  content: string;
  isActive: boolean;
  notes: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface CreatePromptRequest {
  content: string;
  notes: string;
  activate: boolean;
}

export type ToolRisk = 'Low' | 'Medium' | 'High' | 'Critical' | string;

export interface AgentTool {
  name: string;
  description: string;
  risk: ToolRisk;
  enabled: boolean;
  requiresIdentity: boolean;
  requiresConfirmation: boolean;
  allowedRoles: string[];
}

export interface UpdateToolRequest {
  enabled: boolean;
  allowedRoles: string[];
}

export interface AdminConversationRow {
  id: string;
  agentKey: string;
  userId: string;
  status: string;
  workflowState: string;
  messageCount: number;
  startedAt: string;
  lastActivityAt: string;
}

export interface ToolExecution {
  toolName: string;
  status: string;
  durationMs: number;
  createdAt: string;
  error: string | null;
}

export interface AdminConversationMessage {
  id: string;
  role: string;
  content: string;
  createdAt: string;
}

export interface AdminConversationDetail {
  id: string;
  agentKey: string;
  userId?: string;
  status: string;
  workflowState: string;
  isDemo?: boolean;
  messages: AdminConversationMessage[];
  toolExecutions: ToolExecution[];
}

export interface TransactionRow {
  id: string;
  reference: string;
  agentKey: string;
  kind: string;
  status: string;
  isDemo: boolean;
  amount: number | null;
  currency: string | null;
  createdAt: string;
  conversationId: string | null;
}

export interface Handover {
  id: string;
  conversationId: string;
  agentKey: string;
  reason: string;
  status: string;
  priority: string;
  createdAt: string;
  assignedTo: string | null;
  resolutionNotes: string | null;
}

export interface ResolveHandoverRequest {
  notes: string;
  returnToAgent: boolean;
}

export interface UsageRow {
  date: string;
  agentKey: string;
  requests: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCost: number;
}

export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  userId: string | null;
  createdAt: string;
  details: string | null;
}

export interface Integration {
  agentKey: string;
  name: string;
  mode: 'Mock' | 'Live' | string;
  baseUrl: string | null;
  healthy: boolean;
}

export interface LlmProvider {
  name: string;
  model: string;
  baseUrl: string | null;
  configured: boolean;
}

export interface KnowledgeDocument {
  id: string;
  agentKey: string;
  title: string;
  fileName: string;
  version: number;
  status: string;
  chunkCount: number;
  createdAt: string;
}
