import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, map, timeout } from 'rxjs';
import { environment } from '../../environments/environment';
import { AgentReply, ConversationView } from './models';

/** One agent turn can include several model calls, so allow generous time before giving up. */
const AGENT_TIMEOUT_MS = 120_000;

@Injectable({ providedIn: 'root' })
export class AgentApiService {
  private readonly base = `${environment.apiUrl}/api/agent/conversations`;

  constructor(private readonly http: HttpClient) {}

  start(): Observable<string> {
    return this.http
      .post<{ conversationId: string }>(this.base, {})
      .pipe(map(r => r.conversationId));
  }

  get(conversationId: string): Observable<ConversationView> {
    return this.http.get<ConversationView>(`${this.base}/${conversationId}`);
  }

  send(conversationId: string, text: string): Observable<AgentReply> {
    return this.http
      .post<AgentReply>(`${this.base}/${conversationId}/messages`, { text })
      .pipe(timeout(AGENT_TIMEOUT_MS));
  }

  resolve(conversationId: string, actionId: string, approve: boolean): Observable<AgentReply> {
    return this.http
      .post<AgentReply>(`${this.base}/${conversationId}/actions/${actionId}/resolve`, { approve })
      .pipe(timeout(AGENT_TIMEOUT_MS));
  }
}
