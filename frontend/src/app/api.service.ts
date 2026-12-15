import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Booking, BusinessDomain, ChatResponse, LlmStatus } from './models';

/** Base URL of the .NET API (CORS allows http://localhost:4200). */
export const API_BASE = 'http://localhost:5080/api';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  getDomains(): Observable<BusinessDomain[]> {
    return this.http.get<BusinessDomain[]>(`${API_BASE}/domains`);
  }

  getBookings(): Observable<Booking[]> {
    return this.http.get<Booking[]>(`${API_BASE}/bookings`);
  }

  getStatus(): Observable<LlmStatus> {
    return this.http.get<LlmStatus>(`${API_BASE}/status`);
  }

  chat(sessionId: string, domainId: number, message: string): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(`${API_BASE}/chat`, { sessionId, domainId, message });
  }
}
