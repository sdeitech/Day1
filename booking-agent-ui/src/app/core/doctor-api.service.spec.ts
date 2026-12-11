import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DoctorApiService } from './doctor-api.service';

describe('DoctorApiService', () => {
  let api: DoctorApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HttpClientTestingModule] });
    api = TestBed.inject(DoctorApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the profile and the schedule', () => {
    let profile: unknown;
    api.me().subscribe(p => (profile = p));
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/api/doctor/me')).flush({ doctorId: 1, name: 'Dr A', specialty: 'GP', clinic: 'C' });
    expect(profile).toEqual({ doctorId: 1, name: 'Dr A', specialty: 'GP', clinic: 'C' });

    let schedule: unknown;
    api.getSchedule().subscribe(v => (schedule = v));
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/api/doctor/schedule')).flush({ version: 2 });
    expect(schedule).toEqual({ version: 2 });
  });

  it('saves the schedule with PUT and the expected version, and never sends a doctor id', () => {
    api.saveSchedule({ expectedVersion: 3, slotMinutes: 30, hours: [{ day: 'Monday', start: '09:00', end: '12:00' }] }).subscribe();
    const req = http.expectOne(r => r.method === 'PUT' && r.url.endsWith('/api/doctor/schedule'));
    expect(req.request.body.expectedVersion).toBe(3);
    expect(Object.keys(req.request.body)).not.toContain('doctorId');
    req.flush({});
  });

  it('adds and removes days off', () => {
    let created: unknown;
    api.addTimeOff({ startDate: '2026-12-20', endDate: '2026-12-22' }).subscribe(t => (created = t));
    const post = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/api/doctor/time-off'));
    expect(post.request.body).toEqual({ startDate: '2026-12-20', endDate: '2026-12-22' });
    post.flush({ id: 1 });
    expect(created).toEqual({ id: 1 });

    let done = false;
    api.removeTimeOff(7).subscribe({ complete: () => (done = true) });
    http.expectOne(r => r.method === 'DELETE' && r.url.endsWith('/api/doctor/time-off/7')).flush(null, { status: 204, statusText: 'No Content' });
    expect(done).toBeTrue();
  });

  it('lists appointments', () => {
    let result: unknown;
    api.appointments().subscribe(a => (result = a));
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/api/doctor/appointments')).flush([{ reference: 'APT-1', start: '2026-12-20T09:00:00', reason: 'x' }]);
    expect(result).toEqual([{ reference: 'APT-1', start: '2026-12-20T09:00:00', reason: 'x' }]);
  });
});
