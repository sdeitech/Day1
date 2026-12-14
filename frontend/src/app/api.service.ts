import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { Booking, ChatResponse, Domain, ExtractResponse, ShipmentExtractResponse } from './models';

export const API_BASE = 'http://localhost:5080/api';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  getDomains(): Observable<Domain[]> {
    return this.http.get<Domain[]>(`${API_BASE}/domains`);
  }

  getBookings(): Observable<Booking[]> {
    return this.http.get<Booking[]>(`${API_BASE}/bookings`);
  }

  chat(sessionId: string, domainId: number, message: string): Observable<ChatResponse> {
    return this.http.post<ChatResponse>(`${API_BASE}/chat`, { sessionId, domainId, message });
  }

  extractConsultation(transcript: string): Observable<ExtractResponse> {
    return this.http.post<ExtractResponse>(`${API_BASE}/consultations/extract`, { transcript });
  }

  extractShipment(transcript: string): Observable<ShipmentExtractResponse> {
    return this.http.post<ShipmentExtractResponse>(`${API_BASE}/shipments/extract`, { transcript });
  }
}
