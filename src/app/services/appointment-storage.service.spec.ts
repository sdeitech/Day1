import { TestBed } from '@angular/core/testing';
import { AppointmentStorageService } from './appointment-storage.service';

describe('AppointmentStorageService', () => {
  let service: AppointmentStorageService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({});
    service = TestBed.inject(AppointmentStorageService);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('should book a new appointment and prevent slot conflicts', () => {
    const first = service.bookAppointment({
      title: 'Dental Checkup',
      attendeeName: 'Aarav',
      date: '2026-12-12',
      timeSlot: '10:00 AM',
      notes: 'Routine visit',
    });

    expect(first.booked).toBeTrue();
    expect(first.appointment?.id).toBeTruthy();
    expect(service.sortedAppointments().length).toBe(1);

    const conflict = service.bookAppointment({
      title: 'Team Sync',
      attendeeName: 'Priya',
      date: '2026-12-12',
      timeSlot: '10:00  am',
    });

    expect(conflict.booked).toBeFalse();
    expect(conflict.conflict?.id).toBe(first.appointment?.id);
    expect(service.sortedAppointments().length).toBe(1);
  });

  it('should filter appointments by date and support delete/clear', () => {
    service.bookAppointment({
      title: 'Morning Standup',
      attendeeName: 'Rohan',
      date: '2026-12-12',
      timeSlot: '09:30 AM',
    });
    const second = service.bookAppointment({
      title: 'Client Call',
      attendeeName: 'Meera',
      date: '2026-12-13',
      timeSlot: '02:00 PM',
    });

    expect(service.getAppointments('2026-12-12').length).toBe(1);
    expect(service.getAppointments().length).toBe(2);

    service.deleteAppointment(second.appointment!.id);
    expect(service.sortedAppointments().length).toBe(1);

    service.clearAppointments();
    expect(service.sortedAppointments().length).toBe(0);
  });
});
