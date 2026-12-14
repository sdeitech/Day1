import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ActionResult, ServerState } from '../models/server-state.interface';
import { SILENT_ERRORS } from '../interceptors/api-error.interceptor';

/** Plain request/response calls to the agent backend. The chat stream lives in ChatStreamService. */
@Injectable({ providedIn: 'root' })
export class AgentApiService {
  private readonly base = environment.apiUrl;

  constructor(private http: HttpClient) {}

  /** Watches, approvals, memory, activity and status. Polled quietly: failures mean "offline", not a toast. */
  getState(): Observable<ServerState> {
    return this.http.get<ServerState>(`${this.base}state`, { context: new HttpContext().set(SILENT_ERRORS, true) });
  }

  /** Answer a question (string) or an approval request (boolean) the agent is waiting on. */
  reply(sessionId: string, requestId: string, value: string | boolean): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}reply`, { sessionId, id: requestId, value });
  }

  /** Drop the server-side conversation (memory and watches are kept). */
  newSession(sessionId: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}new`, { sessionId }, { context: new HttpContext().set(SILENT_ERRORS, true) });
  }

  decideApproval(id: string, approve: boolean): Observable<ActionResult> {
    return this.http.post<ActionResult>(`${this.base}approvals/decide`, { id, approve });
  }

  cancelWatch(id: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}watches/cancel`, { id });
  }

  forgetMemory(key: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>(`${this.base}memory/forget`, { key });
  }
}
