import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  AdminConversationDetail,
  AdminConversationRow,
  AgentConfig,
  AgentConfigUpdate,
  AgentTool,
  AuditLog,
  CreatePromptRequest,
  DashboardStats,
  Handover,
  Integration,
  KnowledgeDocument,
  LlmProvider,
  PagedResult,
  PromptVersion,
  ResolveHandoverRequest,
  TransactionRow,
  UpdateToolRequest,
  UsageRow,
} from '../models';
import { apiUrl, seg } from '../utils/api-url';

type QueryValue = string | number | boolean | null | undefined;

function params(query: Record<string, QueryValue>): HttpParams {
  let p = new HttpParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== null && v !== undefined && v !== '') {
      p = p.set(k, String(v));
    }
  }
  return p;
}

/** Admin endpoints (contract §4). */
@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly http = inject(HttpClient);

  getDashboard(): Observable<DashboardStats> {
    return this.http.get<DashboardStats>(apiUrl('/api/admin/dashboard'));
  }

  // Agents ------------------------------------------------------------------
  getAgents(): Observable<AgentConfig[]> {
    return this.http.get<AgentConfig[]>(apiUrl('/api/admin/agents'));
  }

  getAgent(key: string): Observable<AgentConfig> {
    return this.http.get<AgentConfig>(apiUrl(`/api/admin/agents/${seg(key)}`));
  }

  updateAgent(key: string, body: AgentConfigUpdate, context?: HttpContext): Observable<AgentConfig> {
    return this.http.put<AgentConfig>(apiUrl(`/api/admin/agents/${seg(key)}`), body, { context });
  }

  // Prompts -----------------------------------------------------------------
  getPrompts(key: string): Observable<PromptVersion[]> {
    return this.http.get<PromptVersion[]>(apiUrl(`/api/admin/agents/${seg(key)}/prompts`));
  }

  createPrompt(key: string, body: CreatePromptRequest): Observable<PromptVersion> {
    return this.http.post<PromptVersion>(apiUrl(`/api/admin/agents/${seg(key)}/prompts`), body);
  }

  activatePrompt(key: string, id: string): Observable<PromptVersion> {
    return this.http.post<PromptVersion>(apiUrl(`/api/admin/agents/${seg(key)}/prompts/${seg(id)}/activate`), {});
  }

  // Tools -------------------------------------------------------------------
  getTools(key: string): Observable<AgentTool[]> {
    return this.http.get<AgentTool[]>(apiUrl(`/api/admin/agents/${seg(key)}/tools`));
  }

  updateTool(key: string, toolName: string, body: UpdateToolRequest): Observable<AgentTool> {
    return this.http.put<AgentTool>(apiUrl(`/api/admin/agents/${seg(key)}/tools/${seg(toolName)}`), body);
  }

  // Monitoring --------------------------------------------------------------
  getConversations(query: { agentKey?: string; status?: string; page: number; pageSize: number }): Observable<PagedResult<AdminConversationRow>> {
    return this.http.get<PagedResult<AdminConversationRow>>(apiUrl('/api/admin/conversations'), { params: params(query) });
  }

  getConversation(id: string): Observable<AdminConversationDetail> {
    return this.http.get<AdminConversationDetail>(apiUrl(`/api/admin/conversations/${seg(id)}`));
  }

  getTransactions(status?: string): Observable<TransactionRow[]> {
    return this.http.get<TransactionRow[]>(apiUrl('/api/admin/transactions'), { params: params({ status }) });
  }

  getHandovers(status?: string): Observable<Handover[]> {
    return this.http.get<Handover[]>(apiUrl('/api/admin/handovers'), { params: params({ status }) });
  }

  assignHandover(id: string): Observable<Handover> {
    return this.http.post<Handover>(apiUrl(`/api/admin/handovers/${seg(id)}/assign`), {});
  }

  resolveHandover(id: string, body: ResolveHandoverRequest): Observable<Handover> {
    return this.http.post<Handover>(apiUrl(`/api/admin/handovers/${seg(id)}/resolve`), body);
  }

  getUsage(days: number): Observable<UsageRow[]> {
    return this.http.get<UsageRow[]>(apiUrl('/api/admin/usage'), { params: params({ days }) });
  }

  getAuditLogs(page: number, pageSize: number): Observable<PagedResult<AuditLog>> {
    return this.http.get<PagedResult<AuditLog>>(apiUrl('/api/admin/audit-logs'), { params: params({ page, pageSize }) });
  }

  getIntegrations(): Observable<Integration[]> {
    return this.http.get<Integration[]>(apiUrl('/api/admin/integrations'));
  }

  getLlmProviders(): Observable<LlmProvider[]> {
    return this.http.get<LlmProvider[]>(apiUrl('/api/admin/llm-providers'));
  }

  // Knowledge ---------------------------------------------------------------
  getKnowledge(agentKey?: string): Observable<KnowledgeDocument[]> {
    return this.http.get<KnowledgeDocument[]>(apiUrl('/api/admin/knowledge'), { params: params({ agentKey }) });
  }

  uploadKnowledge(file: File, agentKey: string, title: string): Observable<KnowledgeDocument> {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('agentKey', agentKey);
    form.append('title', title);
    return this.http.post<KnowledgeDocument>(apiUrl('/api/admin/knowledge'), form);
  }

  reindexKnowledge(id: string): Observable<KnowledgeDocument> {
    return this.http.post<KnowledgeDocument>(apiUrl(`/api/admin/knowledge/${seg(id)}/reindex`), {});
  }

  deleteConversation(id: string): Observable<unknown> {
    return this.http.delete(apiUrl(`/api/admin/conversations/${seg(id)}`));
  }

  deleteKnowledge(id: string): Observable<void> {
    return this.http.delete<void>(apiUrl(`/api/admin/knowledge/${seg(id)}`));
  }
}
