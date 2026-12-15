import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE } from './api.service';
import { KbAuditRow, KbDocument, KbMe, KbResponse, KbUser } from './kb.models';

/**
 * Knowledge-agent API client. The X-User-Id header stands in for the SmartCare login token:
 * the backend loads that user's organization and grants and enforces them on every call.
 */
@Injectable({ providedIn: 'root' })
export class KbApiService {
  private http = inject(HttpClient);
  private base = `${API_BASE}/kb`;

  private opts(userId: number) {
    return { headers: new HttpHeaders({ 'X-User-Id': String(userId) }) };
  }

  users(): Observable<KbUser[]> {
    return this.http.get<KbUser[]>(`${this.base}/users`);
  }

  me(userId: number): Observable<KbMe> {
    return this.http.get<KbMe>(`${this.base}/me`, this.opts(userId));
  }

  search(userId: number, query: string, patientId?: number): Observable<KbResponse> {
    return this.http.post<KbResponse>(`${this.base}/search`, { query, patientId: patientId ?? null }, this.opts(userId));
  }

  document(userId: number, id: number): Observable<KbDocument> {
    return this.http.get<KbDocument>(`${this.base}/documents/${id}`, this.opts(userId));
  }

  audit(userId: number): Observable<KbAuditRow[]> {
    return this.http.get<KbAuditRow[]>(`${this.base}/audit`, this.opts(userId));
  }
}
