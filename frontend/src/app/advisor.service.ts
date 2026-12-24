import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE } from './api.service';

export type AdvisorDomain = 'ess' | 'hss';
export interface SupplierInput { quantity: number; coverYears: number; maxDeliveryDays: number; maxUnitPrice: number; costWeight: number; historyWeight: number; supportWeight: number; deliveryWeight: number; }
export interface Figure { id: string; label: string; formula: string; value: number; unit: string; display: string; worked: string; inputs: string[]; }
export interface Claim { section: string; template: string; cites: string[]; text: string; figures: string[]; }
export interface VendorRow { code: string; vendor: string; quoteId: string; historyId: string | null; unitPrice: number; discount: number; warranty: number; freeSupport: number; extendedPerYear: number; deliveryDays: number; totalCost: number | null; score: number | null; costScore: number | null; historyScore: number | null; supportScore: number | null; deliveryScore: number | null; rank: number | null; status: string; reasons: string[]; }
export interface Driver { code: string; drug: string; class: string; diabetes: boolean; cost25: number; cost26: number; change: number; priceEffect: number; volumeEffect: number; mixEffect: number; }
export interface AdvisorResult {
  engine: string;
  trace: { no: number; tool: string; detail: string; evidence: string[] }[];
  claims: Claim[];
  rejected: { text: string; cites: string[]; reason: string }[];
  figures: Figure[];
  reproduced: { total: number; matched: number };
  extra: { rows?: VendorRow[]; selected?: VendorRow | null; drivers?: Driver[]; patient?: unknown };
}
export interface Evidence { id: string; source: string; title: string; date: string; text: string; values: Record<string, number>; }
export interface AdvisorMeta { engine: string; patients: { id: string; label: string; diabetic: boolean }[]; defaults: SupplierInput; }

@Injectable({ providedIn: 'root' })
export class AdvisorService {
  private http = inject(HttpClient);
  private base = `${API_BASE}/advisor`;

  meta(): Observable<AdvisorMeta> { return this.http.get<AdvisorMeta>(`${this.base}/meta`); }
  suppliers(input: SupplierInput): Observable<AdvisorResult> { return this.http.post<AdvisorResult>(`${this.base}/suppliers`, input); }
  pharmacy(role: string, diabeticOnly: boolean, patientId: string): Observable<AdvisorResult> { return this.http.post<AdvisorResult>(`${this.base}/pharmacy`, { role, diabeticOnly, patientId: patientId || null }); }
  evidence(id: string, domain: AdvisorDomain, role: string): Observable<Evidence> { return this.http.get<Evidence>(`${this.base}/evidence/${id}?domain=${domain}&role=${role}`); }
  check(domain: AdvisorDomain, role: string, text: string, cites: string[]): Observable<{ accepted: boolean; reason: string }> { return this.http.post<{ accepted: boolean; reason: string }>(`${this.base}/check-claim`, { domain, role, text, cites }); }
}
