import { TestBed } from '@angular/core/testing';
import { APPOINTMENTS_STORAGE_KEY, AppointmentStorageService } from './appointment-storage.service';

describe('AppointmentStorageService', () => {
  const input = { title: 'Dentist', attendeeName: 'Riya', date: '2030-01-10', timeSlot: '10:00' };

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const create = () => TestBed.inject(AppointmentStorageService);

  it('books and persists to localStorage', () => {
    const svc = create();
    const r = svc.book(input);
    expect(r.ok).toBeTrue();
    const stored = JSON.parse(localStorage.getItem(APPOINTMENTS_STORAGE_KEY)!);
    expect(stored.length).toBe(1);
    expect(stored[0].id).toBeTruthy();
    expect(svc.appointments().length).toBe(1);
  });

  it('returns the conflict when the slot is taken', () => {
    const svc = create();
    svc.book(input);
    const r = svc.book({ ...input, title: 'Other', attendeeName: 'Aman' });
    expect(r.ok).toBeFalse();
    if (!r.ok && r.reason === 'SLOT_TAKEN') expect(r.conflict.title).toBe('Dentist');
    expect(svc.appointments().length).toBe(1);
  });

  it('respects bookings written by another tab (re-reads storage)', () => {
    const svc = create();
    localStorage.setItem(APPOINTMENTS_STORAGE_KEY, JSON.stringify([{ id: 'x', ...input, createdAt: '' }]));
    expect(svc.book(input).ok).toBeFalse();
  });

  it('enforces the maximum appointment limit', () => {
    const svc = create();
    svc.book(input, 1);
    const r = svc.book({ ...input, timeSlot: '11:00' }, 1);
    expect(r.ok).toBeFalse();
    if (!r.ok) expect(r.reason).toBe('LIMIT_REACHED');
  });

  it('lists sorted and filters by date', () => {
    const svc = create();
    svc.book({ ...input, date: '2030-01-11', timeSlot: '09:00' });
    svc.book({ ...input, timeSlot: '14:00' });
    svc.book({ ...input, timeSlot: '08:00' });
    expect(svc.list().map((a) => `${a.date} ${a.timeSlot}`)).toEqual([
      '2030-01-10 08:00',
      '2030-01-10 14:00',
      '2030-01-11 09:00',
    ]);
    expect(svc.list('2030-01-11').length).toBe(1);
  });

  it('removes one and clears all', () => {
    const svc = create();
    const r = svc.book(input);
    svc.book({ ...input, timeSlot: '12:00' });
    if (r.ok) svc.remove(r.appointment.id);
    expect(svc.appointments().length).toBe(1);
    svc.clear();
    expect(svc.appointments().length).toBe(0);
    expect(localStorage.getItem(APPOINTMENTS_STORAGE_KEY)).toBeNull();
  });

  it('survives corrupted storage', () => {
    localStorage.setItem(APPOINTMENTS_STORAGE_KEY, '{not json');
    expect(create().appointments()).toEqual([]);
  });

  it('drops malformed entries', () => {
    localStorage.setItem(APPOINTMENTS_STORAGE_KEY, JSON.stringify([{ foo: 1 }, { id: 'a', ...input, createdAt: '' }]));
    expect(create().appointments().length).toBe(1);
  });
});
