import { HTTP_INTERCEPTORS, HttpClient } from '@angular/common/http';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../environments/environment';
import { AuthInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

describe('AuthInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let auth: { token: string | null; logout: jasmine.Spy };

  beforeEach(() => {
    auth = { token: 'abc123', logout: jasmine.createSpy('logout') };
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true }
      ]
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('adds the bearer token to API calls', () => {
    http.get(`${environment.apiUrl}/api/agent/conversations/1`).subscribe();
    const req = backend.expectOne(() => true);
    expect(req.request.headers.get('Authorization')).toBe('Bearer abc123');
    req.flush({});
  });

  it('never sends the token to a different origin', () => {
    http.get('https://evil.example/api/steal').subscribe();
    const req = backend.expectOne(() => true);
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({});
  });

  it('does not attach a token to the login call', () => {
    http.post(`${environment.apiUrl}/api/auth/dev-login`, {}).subscribe();
    const req = backend.expectOne(() => true);
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({});
  });

  it('signs the user out when the API answers 401', () => {
    http.get(`${environment.apiUrl}/api/agent/conversations/1`).subscribe({ error: () => undefined });
    backend.expectOne(() => true).flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(auth.logout).toHaveBeenCalled();
  });

  it('does not sign out on other errors', () => {
    http.get(`${environment.apiUrl}/api/agent/conversations/1`).subscribe({ error: () => undefined });
    backend.expectOne(() => true).flush({}, { status: 500, statusText: 'Server Error' });
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('sends no Authorization header when signed out', () => {
    auth.token = null;
    http.get(`${environment.apiUrl}/api/agent/conversations/1`).subscribe();
    const req = backend.expectOne(() => true);
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({});
  });
});
