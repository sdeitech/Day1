import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE } from './api.service';

export interface GapRow { useCase: string; gap: string; count: number; whyItMatters: string; safeHandling: string; }
export interface Confusion { tp: number; fp: number; fn: number; tn: number; }
export interface ClassMetrics { recall: number; precision: number; accuracy: number; }
export interface Flag { patientId: string; probability: number; hr: number; sbp: number; spo2: number; dHr: number; dSbp: number; dSpo2: number; riskToday: boolean; reason: string; }
export interface Weight { feature: string; weight: number; }
export interface SeriesPoint { date: string; spo2: number | null; sbp: number | null; hr: number | null; }

export interface HssResult {
  summary: { patients: number; rawRows: number; cleanedRows: number; trainRows: number; testRows: number; trainRisk: number; testRisk: number; train: string; test: string; target: string; source: string; warnings: string[] };
  gaps: GapRow[]; threshold: number;
  model: Confusion; baseline: Confusion; modelMetrics: ClassMetrics; baselineMetrics: ClassMetrics;
  alwaysNoRiskAccuracy: number; conclusion: string; weights: Weight[];
  example: { patientId: string; date: string; today: number[]; avg7: number[]; change: number[]; riskToday: number; riskTomorrow: number; baselineHit: boolean } | null;
  flagDate: string; flagged: Flag[]; patientId: string; patients: string[]; series: SeriesPoint[]; disclaimer: string;
}

export interface ErrorMetrics { mae: number; wape: number; }
export interface EssResult {
  summary: { flowers: number; rawRows: number; cleanedRows: number; trainRows: number; testRows: number; train: string; test: string; target: string; stockoutDays: number; end: string; source: string; warnings: string[] };
  gaps: GapRow[]; flower: string; flowers: string[];
  dowAverages: { day: string; avg: number }[];
  baseline: ErrorMetrics; model: ErrorMetrics; improvementPct: number;
  perFlower: { flower: string; baseline: ErrorMetrics; model: ErrorMetrics; improvementPct: number }[];
  series: { date: string; actual: number; forecast: number; baseline: number }[];
  tomorrow: { flower: string; date: string; forecast: number; baseline: number; last7Avg: number; note: string }[];
  exampleTitle: string; example: { name: string; value: number | null; meaning: string }[];
  stockout: { date: string; flower: string; stock: number; sold: number; note: string } | null;
  weights: Weight[]; conclusion: string;
}

@Injectable({ providedIn: 'root' })
export class ForecastService {
  private http = inject(HttpClient);
  private base = `${API_BASE}/forecast`;

  hss(threshold: number, patientId: string): Observable<HssResult> {
    return this.http.get<HssResult>(`${this.base}/hss`, { params: new HttpParams().set('threshold', threshold).set('patientId', patientId) });
  }
  upload(kind: 'hss' | 'ess', file: File): Observable<void> {
    const fd = new FormData(); fd.append('file', file);
    return this.http.post<void>(`${this.base}/${kind}/upload`, fd);
  }
  reset(kind: 'hss' | 'ess'): Observable<void> { return this.http.post<void>(`${this.base}/${kind}/reset`, {}); }
  sampleUrl(kind: 'hss' | 'ess'): string { return `${this.base}/${kind}/sample`; }
  ess(flower: string): Observable<EssResult> {
    return this.http.get<EssResult>(`${this.base}/ess`, { params: new HttpParams().set('flower', flower) });
  }
}
