import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { ChatApiResponse, HealthApiResponse, ServiceMode } from './models';

@Injectable({
  providedIn: 'root',
})
export class BookingService {
  private readonly http = inject(HttpClient);

  checkHealth(): Observable<HealthApiResponse> {
    return this.http.get<HealthApiResponse>('/api/health');
  }

  sendMessage(
    sessionId: string,
    service: ServiceMode,
    message: string
  ): Observable<ChatApiResponse> {
    return this.http.post<ChatApiResponse>('/api/chat', {
      session_id: sessionId,
      service,
      message,
    });
  }

  resetConversation(sessionId: string, service: ServiceMode): Observable<{ status: string }> {
    return this.http.post<{ status: string }>('/api/reset', {
      session_id: sessionId,
      service,
    });
  }
}
