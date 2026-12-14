import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ApiError } from '../core/errors/api-error';
import { ExtractResponse } from './forms.models';
import { AGENT_UNAVAILABLE_MESSAGE, FormsError, FormsService, MAX_TRANSCRIPT_LENGTH, mapFormsError, shapeRequest } from './forms.service';

describe('FormsService', () => {
  let svc: FormsService;
  let ctrl: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(FormsService);
    ctrl = TestBed.inject(HttpTestingController);
  });
  afterEach(() => ctrl.verify());

  it('posts the shaped request to /api/forms/extract', () => {
    svc.extract({ scenario: 'CLINICAL', transcript: '  hello  ', current: { age: 40 }, timeZoneId: 'Asia/Kolkata' }).subscribe();
    const req = ctrl.expectOne((r) => r.url.endsWith('/api/forms/extract'));
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ scenario: 'CLINICAL', transcript: 'hello', current: { age: 40 }, timeZoneId: 'Asia/Kolkata' });
    req.flush({});
  });

  it('shapeRequest sends current=null when nothing is filled and clamps long transcripts', () => {
    const r = shapeRequest({ scenario: 'LOGISTICS', transcript: 'x'.repeat(9000), current: {}, timeZoneId: '' });
    expect(r.current).toBeNull();
    expect(r.timeZoneId).toBeNull();
    expect(r.transcript.length).toBe(MAX_TRANSCRIPT_LENGTH);
  });

  it('adds turn and currentProvenance only when provided', () => {
    const base = { scenario: 'CLINICAL' as const, transcript: 'a', current: null, timeZoneId: null };
    expect('turn' in shapeRequest(base)).toBeFalse();
    const r = shapeRequest({ ...base, turn: 3, currentProvenance: { age: { value: 1, origin: 'extracted', quote: null, start: null, end: null, line: null, column: null, turn: 1, method: 'llm', rule: null, model: null, confidence: 1, reason: null } } });
    expect(r.turn).toBe(3);
    expect(r.currentProvenance?.['age']).toBeDefined();
    expect('currentProvenance' in shapeRequest({ ...base, currentProvenance: {} })).toBeFalse();
  });

  it('normalizes provenance in the response and tolerates its absence', () => {
    let out: ExtractResponse | undefined;
    svc.extract({ scenario: 'CLINICAL', transcript: 'a', current: null, timeZoneId: null }).subscribe((r) => (out = r));
    ctrl.expectOne((r) => r.url.endsWith('/api/forms/extract')).flush({ provenance: { age: { origin: 'bogus', value: 5 } } });
    expect(out?.provenance?.['age'].origin).toBe('inferred');
    let out2: ExtractResponse | undefined;
    svc.extract({ scenario: 'CLINICAL', transcript: 'a', current: null, timeZoneId: null }).subscribe((r) => (out2 = r));
    ctrl.expectOne((r) => r.url.endsWith('/api/forms/extract')).flush({});
    expect(out2?.provenance).toBeUndefined();
  });

  it('fills defaults for omitted response fields', () => {
    let out: ExtractResponse | undefined;
    svc.extract({ scenario: 'LOGISTICS', transcript: 'a', current: null, timeZoneId: null }).subscribe((r) => (out = r));
    ctrl.expectOne((r) => r.url.endsWith('/api/forms/extract')).flush({ patch: { company: 'X' } });
    expect(out?.scenario).toBe('LOGISTICS');
    expect(out?.patch).toEqual({ company: 'X' });
    expect(out?.issues).toEqual([]);
    expect(out?.steps).toEqual([]);
    expect(out?.engine).toBe('rules');
    expect(out?.nextQuestion).toBeNull();
  });

  function failWith(status: number, body: object | null): FormsError {
    let err!: FormsError;
    svc.extract({ scenario: 'CLINICAL', transcript: 'a', current: null, timeZoneId: null }).subscribe({ error: (e: FormsError) => (err = e) });
    ctrl.expectOne((r) => r.url.endsWith('/api/forms/extract')).flush(body, { status, statusText: 'x' });
    return err;
  }

  it('maps 503 AGENT_UNAVAILABLE to a friendly retryable error', () => {
    const e = failWith(503, { status: 503, code: 'AGENT_UNAVAILABLE', title: 'down' });
    expect(e.kind).toBe('agent-unavailable');
    expect(e.message).toBe(AGENT_UNAVAILABLE_MESSAGE);
    expect(e.message).toContain('by hand');
    expect(e.retryable).toBeTrue();
  });

  it('maps 429, 400, 500 and network failures', () => {
    expect(failWith(429, { status: 429 }).kind).toBe('rate-limit');
    const v = failWith(400, { status: 400, detail: 'Transcript is required.' });
    expect(v.kind).toBe('validation');
    expect(v.message).toContain('Transcript');
    expect(v.retryable).toBeFalse();
    expect(failWith(500, null).kind).toBe('server');
    expect(failWith(0, null).kind).toBe('network');
  });

  it('maps already-normalised ApiErrors from the interceptor', () => {
    expect(mapFormsError(new ApiError('expired', 'unauthorized', 401)).kind).toBe('unauthorized');
    expect(mapFormsError(new ApiError('down', 'server', 503, 'AGENT_UNAVAILABLE')).kind).toBe('agent-unavailable');
    expect(mapFormsError(new HttpErrorResponse({ status: 503 })).kind).toBe('agent-unavailable');
    expect(mapFormsError(new Error('boom')).kind).toBe('unknown');
  });
});
