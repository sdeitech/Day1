import { fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { FormSession } from './form-session';
import { CLINICAL, LOGISTICS } from './form-schemas';
import { ExtractRequest, ExtractResponse } from './forms.models';
import { FormsError, FormsService } from './forms.service';

function response(over: Partial<ExtractResponse>): ExtractResponse {
  return {
    scenario: 'CLINICAL',
    values: {},
    patch: {},
    missingRequired: [],
    issues: [],
    evidence: {},
    nextQuestion: null,
    steps: [],
    engine: 'llm',
    model: 'test-model',
    degraded: false,
    ...over,
  };
}

class FakeService {
  requests: ExtractRequest[] = [];
  next: () => Observable<ExtractResponse> = () => of(response({}));
  extract(req: ExtractRequest): Observable<ExtractResponse> {
    this.requests.push(req);
    return this.next();
  }
}

describe('FormSession', () => {
  let svc: FakeService;
  let announced: string[];
  let session: FormSession;

  beforeEach(() => {
    svc = new FakeService();
    announced = [];
    session = new FormSession(CLINICAL, svc as unknown as FormsService, (m) => announced.push(m), 'Asia/Kolkata');
  });
  afterEach(() => session.destroy());

  it('rejects an empty transcript without calling the server', async () => {
    expect(await session.submit('   ')).toBeFalse();
    expect(svc.requests.length).toBe(0);
    expect(session.error()?.kind).toBe('empty');
  });

  it('sends current form values (user edits) and applies the patch', async () => {
    session.form.get('patient_name')?.setValue('Ravi');
    session.markEdited('patient_name');
    svc.next = () =>
      of(
        response({
          patch: { age: 54, vitals: { bp_systolic: 150, bp_diastolic: 95 } },
          evidence: { age: 'fifty four' },
          nextQuestion: 'What is the patient ID?',
          issues: [{ field: 'patient_id', code: 'x', message: 'bad id' }],
        }),
      );
    expect(await session.submit('fifty four year old', 'voice')).toBeTrue();

    expect(svc.requests[0]).toEqual(
      jasmine.objectContaining({ scenario: 'CLINICAL', transcript: 'fifty four year old', current: { patient_name: 'Ravi' }, timeZoneId: 'Asia/Kolkata', turn: 1 }),
    );
    expect(svc.requests[0].currentProvenance?.['patient_name'].origin).toBe('user_edit');
    expect(session.form.value.age).toBe(54);
    expect(session.turns().length).toBe(1);
    expect(session.turns()[0].diff.map((d) => d.path).sort()).toEqual(['age', 'vitals.bp_diastolic', 'vitals.bp_systolic']);
    expect(session.evidence()['age']).toEqual({ quote: 'fifty four', turnId: 1 });
    expect(session.nextQuestion()).toBe('What is the patient ID?');
    expect(session.issuesFor('patient_id').length).toBe(1);
    expect(announced.at(-1)).toContain('3 fields updated');
    expect(announced.at(-1)).toContain('What is the patient ID?');
    expect(session.completion().filled).toBe(2);

    // The next request carries everything filled so far.
    await session.submit('again');
    expect(svc.requests[1].turn).toBe(2);
    expect(Object.keys(svc.requests[1].currentProvenance ?? {})).toContain('age');
    expect(svc.requests[1].current).toEqual({ patient_name: 'Ravi', age: 54, vitals: { bp_systolic: 150, bp_diastolic: 95 } });
  });

  it('tracks user edits and flags when the agent overrides one', async () => {
    session.form.get('age')?.setValue(40);
    session.markEdited('age');
    expect(session.edited().has('age')).toBeTrue();
    svc.next = () => of(response({ patch: { age: 56 } }));
    await session.submit('age is 56');
    expect(session.turns()[0].diff[0].overrode).toBeTrue();
    expect(session.edited().has('age')).toBeFalse();
    expect(session.form.value.age).toBe(56);
  });

  it('uses server provenance when present, falls back to evidence otherwise, and marks hand edits immediately', async () => {
    svc.next = () =>
      of(
        response({
          patch: { age: 54, sex: 'male' },
          provenance: { age: { value: 54, origin: 'normalized', quote: 'fifty four', start: 4, end: 14, line: 1, column: 5, turn: 1, method: 'rules', rule: 'words', model: null, confidence: 0.7, reason: 'words to number' } },
        }),
      );
    await session.submit('age fifty four');
    expect(session.provenance()['age'].origin).toBe('normalized');
    expect(session.provenance()['sex'].origin).toBe('inferred');

    session.form.get('age')?.setValue(60);
    session.markEdited('age');
    expect(session.provenance()['age'].origin).toBe('user_edit');

    svc.next = () => of(response({ patch: { chief_complaint: 'cough' }, evidence: { chief_complaint: 'cough' } }));
    await session.submit('has a cough');
    expect(session.provenance()['chief_complaint']).toEqual(jasmine.objectContaining({ origin: 'extracted', turn: 2, start: 6, end: 11 }));
    expect(session.provenance()['sex'].origin).toBe('carried');
    expect(session.provenance()['age'].origin).toBe('user_edit');
  });

  it('drops a stale server issue once the user edits that field', async () => {
    svc.next = () => of(response({ issues: [{ field: 'age', code: 'range', message: 'too old' }] }));
    await session.submit('x');
    expect(session.issuesFor('age').length).toBe(1);
    session.markEdited('age');
    expect(session.issuesFor('age').length).toBe(0);
  });

  it('keeps the transcript on failure and exposes retry info', async () => {
    svc.next = () => throwError(() => new FormsError('down', 'agent-unavailable', 503, true));
    expect(await session.submit('chest pain')).toBeFalse();
    const err = session.error();
    expect(err?.kind).toBe('agent-unavailable');
    expect(err?.transcript).toBe('chest pain');
    expect(err?.retryable).toBeTrue();
    expect(session.turns().length).toBe(0);
    svc.next = () => of(response({ patch: { chief_complaint: 'chest pain' } }));
    expect(await session.submit(err?.transcript ?? '')).toBeTrue();
    expect(session.error()).toBeNull();
  });

  it('flashes changed fields briefly', fakeAsync(() => {
    svc.next = () => of(response({ patch: { patient_name: 'A' } }));
    void session.submit('a');
    flushMicrotasks();
    expect(session.flashed().has('patient_name')).toBeTrue();
    tick(3000);
    expect(session.flashed().size).toBe(0);
  }));

  it('trySubmit validates and produces final JSON; reset clears everything', async () => {
    expect(session.trySubmit()).toBeNull();
    expect(session.result()).toBeNull();
    svc.next = () =>
      of(response({ patch: { patient_name: 'Ravi', patient_id: 'P1', age: 54, sex: 'male', chief_complaint: 'pain', duration: '3 days', history: ['Diabetes'] } }));
    await session.submit('all of it');
    const out = session.trySubmit();
    expect(out).toEqual({ patient_name: 'Ravi', patient_id: 'P1', age: 54, sex: 'male', chief_complaint: 'pain', duration: '3 days', history: ['Diabetes'] });
    expect(JSON.parse(session.result()?.json ?? '{}')).toEqual(out as object);
    session.reset();
    expect(session.result()).toBeNull();
    expect(session.turns().length).toBe(0);
    expect(session.form.value.history).toEqual([]);
    expect(session.completion().filled).toBe(0);
  });

  it('works for the logistics scenario with unmatched issues surfaced', async () => {
    const s = new FormSession(LOGISTICS, svc as unknown as FormsService);
    svc.next = () => of(response({ scenario: 'LOGISTICS', patch: { company: 'Acme' }, issues: [{ field: 'nonexistent', code: 'c', message: 'm' }] }));
    await s.submit('company acme');
    expect(s.form.value.company).toBe('Acme');
    expect(s.unmatchedIssues().length).toBe(1);
    s.destroy();
  });
});
