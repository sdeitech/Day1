import { HttpErrorResponse } from '@angular/common/http';
import { affectedAppointments, toUserFacingError } from './api-error';

describe('toUserFacingError', () => {
  it('maps a dropped connection to a retryable NETWORK error', () => {
    const e = toUserFacingError(new HttpErrorResponse({ status: 0 }));
    expect(e.code).toBe('NETWORK');
    expect(e.retryable).toBeTrue();
  });

  it('uses the API title and code for expected conflicts', () => {
    const e = toUserFacingError(
      new HttpErrorResponse({ status: 409, error: { title: 'This action was already resolved.', code: 'ACTION_ALREADY_RESOLVED' } })
    );
    expect(e.code).toBe('ACTION_ALREADY_RESOLVED');
    expect(e.message).toBe('This action was already resolved.');
    expect(e.retryable).toBeFalse();
  });

  it('never shows raw server error bodies', () => {
    const e = toUserFacingError(new HttpErrorResponse({ status: 500, error: 'System.NullReferenceException at Foo.Bar() secret' }));
    expect(e.message).not.toContain('NullReference');
    expect(e.message).not.toContain('secret');
  });

  it('ignores a title that does not come with a stable code', () => {
    const e = toUserFacingError(new HttpErrorResponse({ status: 404, error: { title: 'Internal path /etc/passwd' } }));
    expect(e.message).not.toContain('/etc/passwd');
  });

  it('treats 503 as retryable and 401 as not', () => {
    expect(toUserFacingError(new HttpErrorResponse({ status: 503, error: { title: 'busy', code: 'AI_UNAVAILABLE' } })).retryable).toBeTrue();
    expect(toUserFacingError(new HttpErrorResponse({ status: 401 })).code).toBe('UNAUTHENTICATED');
  });

  it('maps rxjs timeouts', () => {
    const err = new Error('timeout');
    err.name = 'TimeoutError';
    expect(toUserFacingError(err).code).toBe('TIMEOUT');
  });

  it('survives a null body', () => {
    expect(toUserFacingError(new HttpErrorResponse({ status: 400, error: null })).code).toBe('HTTP_400');
  });
});

describe('toUserFacingError for the doctor API', () => {
  it('uses the API message for a schedule conflict', () => {
    const e = toUserFacingError(
      new HttpErrorResponse({ status: 409, error: { title: 'Your schedule was changed elsewhere.', code: 'SCHEDULE_CHANGED' } })
    );
    expect(e.code).toBe('SCHEDULE_CHANGED');
    expect(e.message).toBe('Your schedule was changed elsewhere.');
  });

  it('maps business-rule failures (422) and gives 403 a safe default', () => {
    const rule = toUserFacingError(new HttpErrorResponse({ status: 422, error: { title: 'Too many.', code: 'BUSINESS_RULE' } }));
    expect(rule.message).toBe('Too many.');
    expect(rule.retryable).toBeFalse();
    expect(toUserFacingError(new HttpErrorResponse({ status: 422 })).message).toContain('could not be done');
    expect(toUserFacingError(new HttpErrorResponse({ status: 403 })).message).toBe('You are not allowed to do that.');
  });
});

describe('affectedAppointments', () => {
  const body = (affectedAppointments: unknown) => new HttpErrorResponse({ status: 409, error: { code: 'SCHEDULE_HAS_BOOKINGS', affectedAppointments } });

  it('returns well-formed entries only', () => {
    const list = affectedAppointments(
      body([
        { reference: 'APT-1', start: '2026-12-20T09:00:00' },
        { reference: '', start: '2026-12-20T09:00:00' },
        { reference: 'APT-2', start: 'tomorrow' },
        { reference: 5, start: '2026-12-20T09:00:00' },
        null,
        'x'
      ])
    );
    expect(list).toEqual([{ reference: 'APT-1', start: '2026-12-20T09:00:00' }]);
  });

  it('caps the list and tolerates other shapes', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ reference: `APT-${i}`, start: '2026-12-20T09:00:00' }));
    expect(affectedAppointments(body(many)).length).toBe(50);
    expect(affectedAppointments(body('nope'))).toEqual([]);
    expect(affectedAppointments(body(undefined))).toEqual([]);
    expect(affectedAppointments(new HttpErrorResponse({ status: 500, error: 'text' }))).toEqual([]);
    expect(affectedAppointments(new Error('x'))).toEqual([]);
  });
});
