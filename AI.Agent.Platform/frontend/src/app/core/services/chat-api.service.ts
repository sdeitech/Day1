import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import {
  AgentSummary,
  ChatResponse,
  ConfirmationDecision,
  ConversationDetail,
  ConversationSummary,
  FeedbackRequest,
  StartConversationResponse,
} from '../models';
import { apiUrl, seg } from '../utils/api-url';
import { silentErrors } from '../utils/http-context';

/** Customer-facing REST endpoints (contract §2). */
@Injectable({ providedIn: 'root' })
export class ChatApiService {
  private readonly http = inject(HttpClient);

  getAgents(): Observable<AgentSummary[]> {
    return this.http.get<AgentSummary[]>(apiUrl('/api/agents'));
  }

  startConversation(agentKey: string): Observable<StartConversationResponse> {
    return this.http.post<StartConversationResponse>(apiUrl(`/api/agents/${seg(agentKey)}/conversations`), {});
  }

  /** REST message endpoint (fallback when SignalR is unavailable). Errors are rendered inline. */
  sendMessage(agentKey: string, conversationId: string, message: string): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(
      apiUrl(`/api/agents/${seg(agentKey)}/conversations/${seg(conversationId)}/messages`),
      { message },
      { context: silentErrors() },
    );
  }

  decideConfirmation(conversationId: string, confirmationId: string, decision: ConfirmationDecision): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(
      apiUrl(`/api/conversations/${seg(conversationId)}/confirmations/${seg(confirmationId)}`),
      { decision },
      { context: silentErrors() },
    );
  }

  getConversations(): Observable<ConversationSummary[]> {
    return this.http.get<ConversationSummary[]>(apiUrl('/api/conversations'));
  }

  getConversation(conversationId: string): Observable<ConversationDetail> {
    return this.http.get<ConversationDetail>(apiUrl(`/api/conversations/${seg(conversationId)}`));
  }

  /** Permanently deletes one of the user's conversations (`DELETE /api/conversations/{id}`). */
  deleteConversation(conversationId: string): Observable<void> {
    return this.http.delete<void>(apiUrl(`/api/conversations/${seg(conversationId)}`), { context: silentErrors() });
  }

  sendFeedback(conversationId: string, feedback: FeedbackRequest): Observable<void> {
    return this.http.post<void>(apiUrl(`/api/conversations/${seg(conversationId)}/feedback`), feedback);
  }
}
