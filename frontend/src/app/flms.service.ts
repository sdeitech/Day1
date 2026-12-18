import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE } from './api.service';

export interface FlmsUser { id: number; name: string; role: 'PM' | 'BUHead' | 'Admin'; tenantName: string; bu: string | null; }
export interface RunInfo { runId: string; at: string; trigger: string; projects: number; red: number; amber: number; green: number; durationMs: number; newActions: number; checksumBefore: string; checksumAfter: string; approvedUnchanged: boolean; }
export interface FlmsMe { user: { id: number; name: string; role: string; bu: string | null }; tenant: string; projects: number; today: string; canRunAgent: boolean; canSendSummary: boolean; lastRun: RunInfo | null; suggestedQuestions: string[]; }
export interface ProjectRow {
  id: number; code: string; name: string; bu: string; pm: string; openActions: number;
  approved: { budget: number; eac: number; plannedEnd: string };
  ai: { eac: number; forecastEnd: string; riskAdjEac: number; riskAdjEnd: string; rag: 'Red' | 'Amber' | 'Green'; confidence: string; cpi: number; spi: number; slipDays: number; overrunPct: number; runId: string };
}
export interface RiskImpact { riskId: number; title: string; probability: number; expectedDays: number; expectedCost: number; impactDays: number; impactCost: number; }
export interface Forecast { runId: string; runAt: string; eac: number; forecastEnd: string; riskAdjEac: number; riskAdjEnd: string; cpi: number; spi: number; percentComplete: number; plannedPercent: number; weeklyRate: number; neededRate: number; confidence: string; rag: string; slipDays: number; overrunPct: number; assumptions: string[]; riskImpacts: RiskImpact[]; }
export interface Task { id: number; name: string; plannedStart: string; plannedEnd: string; plannedPct: number; actualPct: number; slipDays: number; cause: string | null; }
export interface Action { id: number; projectId: number; projectCode?: string; projectName?: string; rag?: string; title: string; rationale: string; estDaysSaved: number; estCostDelta: number; status: 'Proposed' | 'Accepted' | 'Edited' | 'Rejected'; editedText: string | null; decidedBy: string | null; decidedAt: string | null; canDecide?: boolean; }
export interface ProjectDetail {
  project: { id: number; code: string; name: string; bu: string; pm: string; pmId: number; budget: number; approvedEac: number; start: string; plannedEnd: string };
  forecast: Forecast; milestones: MilestoneRow[]; weeks: { date: string; pv: number; ev: number; ac: number }[]; tasks: Task[];
  risks: { id: number; title: string; probability: number; impactDays: number; impactCost: number; mitigation: string; status: string }[];
  actions: Action[]; canDecide: boolean;
}
export interface MilestoneRow { id: number; projectId: number; projectCode: string; projectName: string; seq: number; name: string; owner: string; plannedDate: string; forecastDate: string; actualDate: string | null; status: 'Completed' | 'In progress' | 'Not started'; slipDays: number; rag: 'Red' | 'Amber' | 'Green'; percent: number; billingPct: number; billing: number; }
export interface MilestoneDetail {
  milestone: MilestoneRow; description: string;
  approved: { plannedDate: string; billingPct: number; billing: number; owner: string };
  ai: { runId: string; forecastDate: string; status: string; slipDays: number; rag: string; percent: number; basis: string };
  task: { name: string; plannedPct: number; actualPct: number; slipDays: number; cause: string | null; plannedStart: string; plannedEnd: string };
  deliverables: { name: string; done: boolean }[];
  previous: { id: number; name: string; forecastDate: string; status: string } | null;
  next: { id: number; name: string; forecastDate: string; plannedDate: string } | null;
  delayedBy: { task: string; slipDays: number; cause: string | null; plannedPct: number; actualPct: number }[];
  risks: { riskId: number; title: string; probability: number; expectedDays: number; expectedCost: number; impactDays: number; impactCost: number }[];
  billingNote: string; actions: Action[];
  project: { id: number; code: string; name: string; bu: string; plannedEnd: string; forecastEnd: string };
}
export interface Mail { id: number; to: string; bu: string; subject: string; body: string; at: string; red: number; amber: number; green: number; lines: { code: string; name: string; rag: string; headline: string }[]; }
export interface ChatAnswer { mode: string; status: 'ANSWERED' | 'NOT_FOUND' | 'CLARIFY'; answer: string; projectId: number | null; projectCode: string | null; facts: { label: string; value: string; source: string }[]; notice: string; }
export interface AuditRow { id: number; at: string; userName: string; action: string; detail: string; }

/** FLMS API client. X-User-Id stands in for the FLMS login token: it fixes the tenant and role on the server. */
@Injectable({ providedIn: 'root' })
export class FlmsService {
  private http = inject(HttpClient);
  private base = `${API_BASE}/flms`;
  private h(uid: number) { return { headers: new HttpHeaders({ 'X-User-Id': String(uid) }) }; }

  users(): Observable<FlmsUser[]> { return this.http.get<FlmsUser[]>(`${this.base}/users`); }
  me(uid: number): Observable<FlmsMe> { return this.http.get<FlmsMe>(`${this.base}/me`, this.h(uid)); }
  projects(uid: number): Observable<ProjectRow[]> { return this.http.get<ProjectRow[]>(`${this.base}/projects`, this.h(uid)); }
  project(uid: number, id: number): Observable<ProjectDetail> { return this.http.get<ProjectDetail>(`${this.base}/projects/${id}`, this.h(uid)); }
  milestones(uid: number): Observable<MilestoneRow[]> { return this.http.get<MilestoneRow[]>(`${this.base}/milestones`, this.h(uid)); }
  milestone(uid: number, id: number): Observable<MilestoneDetail> { return this.http.get<MilestoneDetail>(`${this.base}/milestones/${id}`, this.h(uid)); }
  run(uid: number): Observable<RunInfo> { return this.http.post<RunInfo>(`${this.base}/agent/run`, {}, this.h(uid)); }
  actions(uid: number): Observable<Action[]> { return this.http.get<Action[]>(`${this.base}/actions`, this.h(uid)); }
  decide(uid: number, id: number, decision: string, text?: string): Observable<Action> { return this.http.post<Action>(`${this.base}/actions/${id}/decide`, { decision, text }, this.h(uid)); }
  summaries(uid: number): Observable<{ canSend: boolean; note: string | null; mails: Mail[] }> { return this.http.get<{ canSend: boolean; note: string | null; mails: Mail[] }>(`${this.base}/summaries`, this.h(uid)); }
  sendSummaries(uid: number): Observable<Mail[]> { return this.http.post<Mail[]>(`${this.base}/summaries/send`, {}, this.h(uid)); }
  chat(uid: number, message: string): Observable<ChatAnswer> { return this.http.post<ChatAnswer>(`${this.base}/chat`, { message }, this.h(uid)); }
  audit(uid: number): Observable<AuditRow[]> { return this.http.get<AuditRow[]>(`${this.base}/audit`, this.h(uid)); }
}
