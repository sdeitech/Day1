import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '../auth/auth.service';
import { TokenStorage } from '../auth/token-storage';
import { ApiError } from '../errors/api-error';
import { MemoryTokenStorage, TEST_USER, futureIso } from '../testing/test-helpers';
import { authInterceptor } from './auth.interceptor';
import { errorInterceptor } from './error.interceptor';

describe('HTTP interceptors', () => {
  let http: HttpClient;
  let ctrl: HttpTestingController;
  let auth: AuthService;
  let router: Router;
  let storage: MemoryTokenStorage;

  beforeEach(() => {
    storage = new MemoryTokenStorage();
    storage.value = { token: 'tok', expiresAtUtc: futureIso(), user: TEST_USER };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: TokenStorage, useValue: storage },
      ],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
  });

  afterEach(() => ctrl.verify());

  async function fail(status: number, body: object | null = null, headers: Record<string, string> = {}): Promise<ApiError> {
    const p = new Promise<ApiError>((resolve) =>
      http.get('/api/things').subscribe({ error: (e: ApiError) => resolve(e) }),
    );
    ctrl.expectOne('/api/things').flush(body, { status, statusText: 'x', headers });
    return p;
  }

  it('adds bearer token and correlation id', () => {
    http.get('/api/things').subscribe();
    const req = ctrl.expectOne('/api/things');
    expect(req.request.headers.get('Authorization')).toBe('Bearer tok');
    expect(req.request.headers.get('X-Correlation-Id')).toMatch(/[0-9a-f-]{36}/);
    req.flush({});
  });

  it('does not send the token to login', () => {
    http.post('/api/auth/login', {}).subscribe();
    const req = ctrl.expectOne('/api/auth/login');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({});
  });

  it('on 401 clears the session and redirects to login', async () => {
    const err = await fail(401);
    expect(err.kind).toBe('unauthorized');
    expect(auth.isAuthenticated()).toBeFalse();
    expect(router.navigate).toHaveBeenCalled();
  });

  it('maps a bad login to a friendly message without redirecting', async () => {
    const p = new Promise<ApiError>((resolve) =>
      http.post('/api/auth/login', {}).subscribe({ error: (e: ApiError) => resolve(e) }),
    );
    ctrl.expectOne('/api/auth/login').flush({ status: 401 }, { status: 401, statusText: 'x' });
    const err = await p;
    expect(err.message).toContain('incorrect');
    expect(auth.isAuthenticated()).toBeTrue();
  });

  it('maps 429 to a friendly rate-limit error', async () => {
    const err = await fail(429, null, { 'Retry-After': '12' });
    expect(err.kind).toBe('rate-limit');
    expect(err.retryable).toBeTrue();
    expect(err.message).toContain('12 seconds');
  });

  it('maps status 0 to a network error', async () => {
    const p = new Promise<ApiError>((resolve) =>
      http.get('/api/things').subscribe({ error: (e: ApiError) => resolve(e) }),
    );
    ctrl.expectOne('/api/things').error(new ProgressEvent('error'));
    const err = await p;
    expect(err.kind).toBe('network');
    expect(err.retryable).toBeTrue();
  });

  it('maps validation problem+json issues', async () => {
    const err = await fail(400, {
      status: 400,
      code: 'VALIDATION_FAILED',
      issues: [{ code: 'x', field: 'email', message: 'Email is invalid.' }],
    });
    expect(err.kind).toBe('validation');
    expect(err.message).toBe('Email is invalid.');
  });

  it('maps 5xx to a retryable server error', async () => {
    const err = await fail(503);
    expect(err.kind).toBe('server');
    expect(err.retryable).toBeTrue();
  });
});
