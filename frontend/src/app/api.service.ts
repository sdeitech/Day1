import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { RagAnswer, RagDoc, RagDomainInfo, RagUser } from './rag.models';
import { EssResult, HssResult, PatientSeries } from './trends.models';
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

  getRagDomains(): Observable<RagDomainInfo[]> {
    return this.http.get<RagDomainInfo[]>(`${API_BASE}/rag/domains`);
  }

  getRagUsers(domain: string): Observable<RagUser[]> {
    return this.http.get<RagUser[]>(`${API_BASE}/rag/users`, { params: { domain } });
  }

  askRag(domain: string, userId: string, question: string, useLlm: boolean): Observable<RagAnswer> {
    return this.http.post<RagAnswer>(`${API_BASE}/rag/ask`, { domain, userId, question, useLlm });
  }

  getRagDoc(id: string, userId: string): Observable<RagDoc> {
    return this.http.get<RagDoc>(`${API_BASE}/rag/docs/${encodeURIComponent(id)}`, { params: { userId } });
  }

  getHss(spo2Limit: number, sbpLimit: number): Observable<HssResult> {
    return this.http.get<HssResult>(`${API_BASE}/forecast/hss`, { params: { spo2Limit, sbpLimit } });
  }

  getHssSeries(patient: string, spo2Limit: number, sbpLimit: number): Observable<PatientSeries> {
    return this.http.get<PatientSeries>(`${API_BASE}/forecast/hss/series`, { params: { patient, spo2Limit, sbpLimit } });
  }

  getEss(): Observable<EssResult> {
    return this.http.get<EssResult>(`${API_BASE}/forecast/ess`);
  }
}
