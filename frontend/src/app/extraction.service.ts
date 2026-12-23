import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE } from './api.service';

export type Domain = 'hss' | 'ess';
export interface FieldDef { name: string; label: string; type: string; required: boolean; }
export interface Sample { id: string; domain: Domain; channel: string; title: string; expect: string; text: string; fault: string; }
export interface Meta {
  schema: { domain: Domain; title: string; version: string; destination: string; fields: FieldDef[] };
  samples: Sample[];
  channels: { channel: string; name: string; version: string }[];
  providers: { id: string; model: string; modelVersion: string; available: boolean }[];
}
export interface Field { name: string; label: string; required: boolean; value: string | null; status: string; confidence: number; evidence: string | null; note: string | null; }
export interface Run {
  id: number; domain: Domain; docName: string; channel: string; originalText: string; normalizedText: string; adapterNotes: string[];
  outcome: 'Accepted' | 'NeedsReview' | 'Failed'; reason: string; fields: Field[];
  issues: { field: string; severity: string; message: string }[];
  attempts: { number: number; outcome: string; reason: string; durationMs: number; at: string }[];
  record: { provider: string; model: string; modelVersion: string; promptVersion: string; schemaVersion: string; adapter: string; adapterVersion: string; configVersion: number; maxAttempts: number; at: string };
  reviewStatus: 'Open' | 'Approved' | 'Rejected' | null; reviewedBy: string | null; reviewedAt: string | null; reviewNote: string | null;
}
export interface Downstream { id: number; runId: number; destination: string; fields: Record<string, string>; approvedBy: string; at: string; }
export interface Config { version: number; provider: string; maxAttempts: number; timeoutMs: number; minConfidence: number; }
export interface Settings { config: Config; history: { version: number; at: string; by: string; change: string }[]; }

@Injectable({ providedIn: 'root' })
export class ExtractionService {
  private http = inject(HttpClient);
  private base = `${API_BASE}/extraction`;

  meta(d: Domain): Observable<Meta> { return this.http.get<Meta>(`${this.base}/meta?domain=${d}`); }
  runs(d: Domain): Observable<Run[]> { return this.http.get<Run[]>(`${this.base}/runs?domain=${d}`); }
  downstream(d: Domain): Observable<Downstream[]> { return this.http.get<Downstream[]>(`${this.base}/downstream?domain=${d}`); }
  process(body: { domain: Domain; sampleId?: string; channel: string; text: string; fault: string; docName?: string }): Observable<Run> { return this.http.post<Run>(`${this.base}/process`, body); }
  review(id: number, body: { action: 'approve' | 'reject'; fields?: Record<string, string>; reviewer: string; note: string }): Observable<Run> { return this.http.post<Run>(`${this.base}/review/${id}`, body); }
  settings(): Observable<Settings> { return this.http.get<Settings>(`${this.base}/settings`); }
  save(c: Config & { by: string }): Observable<Settings> { return this.http.put<Settings>(`${this.base}/settings`, c); }
  reset(): Observable<unknown> { return this.http.post(`${this.base}/reset`, {}); }
}
