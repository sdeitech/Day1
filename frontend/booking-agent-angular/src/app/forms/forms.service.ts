import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, throwError } from 'rxjs';
import { apiUrl } from '../core/config/app-config';
import { toApiError } from '../core/errors/api-error';
import { normalizeProvenanceMap } from './provenance';
import { ExtractRequest, ExtractResponse, JsonObject } from './forms.models';

export const MAX_TRANSCRIPT_LENGTH = 8000;

export type FormsErrorKind = 'agent-unavailable' | 'rate-limit' | 'unauthorized' | 'validation' | 'network' | 'server' | 'unknown';

/** Error surfaced to the Voice Forms UI; `message` is always safe to show. */
export class FormsError extends Error {
  constructor(
    message: string,
    readonly kind: FormsErrorKind,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'FormsError';
  }
}

export const AGENT_UNAVAILABLE_MESSAGE =
  'The AI assistant is unavailable right now. You can keep filling the form by hand; nothing you entered is lost. Try the voice or text extraction again in a moment.';

/** Maps anything thrown by the HTTP layer to a FormsError. */
export function mapFormsError(err: unknown): FormsError {
  if (err instanceof FormsError) return err;
  const api = toApiError(err);
  if (api.status === 503 || api.code === 'AGENT_UNAVAILABLE') {
    return new FormsError(AGENT_UNAVAILABLE_MESSAGE, 'agent-unavailable', api.status || 503, true);
  }
  switch (api.kind) {
    case 'rate-limit':
      return new FormsError(api.message, 'rate-limit', 429, true);
    case 'unauthorized':
      return new FormsError(api.message, 'unauthorized', 401, false);
    case 'validation':
      return new FormsError(api.message, 'validation', api.status, false);
    case 'network':
    case 'timeout':
      return new FormsError(api.message, 'network', api.status, true);
    case 'server':
      return new FormsError(api.message, 'server', api.status, true);
    default:
      return new FormsError(api.message, 'unknown', api.status, api.retryable);
  }
}

/** Builds the wire request: trims/clamps the transcript, sends null when nothing is filled yet. */
export function shapeRequest(req: ExtractRequest): ExtractRequest {
  const current = req.current && Object.keys(req.current).length > 0 ? req.current : null;
  const out: ExtractRequest = {
    scenario: req.scenario,
    transcript: req.transcript.trim().slice(0, MAX_TRANSCRIPT_LENGTH),
    current,
    timeZoneId: req.timeZoneId || null,
  };
  if (req.turn !== undefined) out.turn = Math.max(1, Math.floor(req.turn));
  if (req.currentProvenance && Object.keys(req.currentProvenance).length > 0) out.currentProvenance = req.currentProvenance;
  return out;
}

/** Fills defaults so the UI never trips over omitted collections. */
export function normalizeResponse(r: Partial<ExtractResponse>, fallbackScenario: ExtractRequest['scenario']): ExtractResponse {
  const out: ExtractResponse = {
    scenario: r.scenario ?? fallbackScenario,
    values: (r.values ?? {}) as JsonObject,
    patch: (r.patch ?? {}) as JsonObject,
    missingRequired: r.missingRequired ?? [],
    issues: r.issues ?? [],
    evidence: r.evidence ?? {},
    nextQuestion: r.nextQuestion ?? null,
    steps: r.steps ?? [],
    engine: r.engine ?? 'rules',
    model: r.model ?? null,
    degraded: r.degraded ?? false,
  };
  if (r.provenance && typeof r.provenance === 'object') out.provenance = normalizeProvenanceMap(r.provenance);
  return out;
}

@Injectable({ providedIn: 'root' })
export class FormsService {
  private readonly http = inject(HttpClient);

  extract(req: ExtractRequest): Observable<ExtractResponse> {
    const body = shapeRequest(req);
    return this.http.post<Partial<ExtractResponse>>(apiUrl('/api/forms/extract'), body).pipe(
      map((r) => normalizeResponse(r, body.scenario)),
      catchError((e: unknown) => throwError(() => mapFormsError(e))),
    );
  }
}
