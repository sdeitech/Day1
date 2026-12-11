import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [{ provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.resolveTo(true) } }]
    });
    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  it('stores the session after login and reports logged in', () => {
    service.login('Alice').subscribe();
    http.expectOne(r => r.url.endsWith('/api/auth/dev-login')).flush({
      token: 't', userId: 'dev-alice', expiresUtc: new Date(Date.now() + 60_000).toISOString()
    });
    expect(service.isLoggedIn()).toBeTrue();
    expect(service.token).toBe('t');
  });

  it('treats an expired token as logged out', () => {
    service.login('Alice').subscribe();
    http.expectOne(() => true).flush({ token: 't', userId: 'u', expiresUtc: new Date(Date.now() - 1000).toISOString() });
    expect(service.isLoggedIn()).toBeFalse();
  });

  it('survives corrupt storage', () => {
    sessionStorage.setItem('booking-agent.session', '{not json');
    expect(service.isLoggedIn()).toBeFalse();
    expect(sessionStorage.getItem('booking-agent.session')).toBeNull();
  });

  it('clears the session on logout', () => {
    service.login('Alice').subscribe();
    http.expectOne(() => true).flush({ token: 't', userId: 'u', expiresUtc: new Date(Date.now() + 60_000).toISOString() });
    service.logout();
    expect(service.token).toBeNull();
  });

  it('sends the doctor id only when signing in as a doctor, and remembers it', () => {
    service.login('Dr Who', 4).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/auth/dev-login'));
    expect(req.request.body).toEqual({ displayName: 'Dr Who', doctorId: 4 });
    req.flush({ token: 't', userId: 'u', expiresUtc: new Date(Date.now() + 60_000).toISOString(), doctorId: 4 });
    expect(service.doctorId).toBe(4);
    expect(service.isDoctor).toBeTrue();
  });

  it('is not a doctor after a patient sign-in, and the body has no doctorId', () => {
    service.login('Alice').subscribe();
    const req = http.expectOne(() => true);
    expect(req.request.body).toEqual({ displayName: 'Alice' });
    req.flush({ token: 't', userId: 'u', expiresUtc: new Date(Date.now() + 60_000).toISOString(), doctorId: null });
    expect(service.doctorId).toBeNull();
    expect(service.isDoctor).toBeFalse();
  });

  it('is not a doctor once the session has expired', () => {
    service.login('Dr Who', 4).subscribe();
    http.expectOne(() => true).flush({ token: 't', userId: 'u', expiresUtc: new Date(Date.now() - 1000).toISOString(), doctorId: 4 });
    expect(service.isDoctor).toBeFalse();
  });

  it('drops malformed demo doctors and tolerates a non-array body', () => {
    let result: unknown;
    service.devDoctors().subscribe(d => (result = d));
    http.expectOne(r => r.url.endsWith('/api/auth/dev-doctors')).flush([
      { id: 1, name: 'Dr A', specialty: 'GP', clinic: 'C' },
      { id: '2', name: 'Dr B', specialty: 'GP', clinic: 'C' },
      null,
      { id: 3, name: 'Dr C' }
    ]);
    expect(result).toEqual([{ id: 1, name: 'Dr A', specialty: 'GP', clinic: 'C' }]);

    service.devDoctors().subscribe(d => (result = d));
    http.expectOne(r => r.url.endsWith('/api/auth/dev-doctors')).flush({ not: 'an array' });
    expect(result).toEqual([]);
  });
});
