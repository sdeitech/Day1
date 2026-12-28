import { TestBed } from '@angular/core/testing';
import { AppointmentStorageService } from '../services/appointment-storage.service';
import { addDaysIso, getIstNow } from '../utils/ist-time';
import { bookAppointmentTool, getAppointmentsTool } from './appointment.tool';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Result = any;

describe('Appointment tools', () => {
  const today = getIstNow().date;
  const tomorrow = addDaysIso(today, 1);
  const base = { title: 'Dentist', attendeeName: 'Riya', date: tomorrow, timeSlot: '16:00' };

  let book: ReturnType<typeof bookAppointmentTool>;
  let list: ReturnType<typeof getAppointmentsTool>;
  let storage: AppointmentStorageService;

  beforeEach(() => {
    localStorage.clear();
    storage = TestBed.inject(AppointmentStorageService);
    book = TestBed.runInInjectionContext(() => bookAppointmentTool());
    list = TestBed.runInInjectionContext(() => getAppointmentsTool());
  });
  afterEach(() => localStorage.clear());

  it('books a free slot and returns confirmation', async () => {
    const r: Result = await book.execute({ ...base, notes: 'Bring reports' });
    expect(r.booked).toBeTrue();
    expect(r.appointment).toEqual(jasmine.objectContaining({ ...base, notes: 'Bring reports' }));
    expect(storage.appointments().length).toBe(1);
  });

  it('normalises 12-hour times', async () => {
    const r: Result = await book.execute({ ...base, timeSlot: '4 PM' });
    expect(r.appointment.timeSlot).toBe('16:00');
  });

  it('returns the conflict (and does not save) when the slot is taken', async () => {
    await book.execute(base);
    const r: Result = await book.execute({ ...base, title: 'Haircut', attendeeName: 'Aman', timeSlot: '4:00 pm' });
    expect(r.booked).toBeFalse();
    expect(r.reason).toBe('SLOT_TAKEN');
    expect(r.conflict).toEqual({ title: 'Dentist', attendeeName: 'Riya', date: tomorrow, timeSlot: '16:00' });
    expect(storage.appointments().length).toBe(1);
  });

  it('rejects past dates and past times today', async () => {
    const yesterday: Result = await book.execute({ ...base, date: addDaysIso(today, -1) });
    expect(yesterday.booked).toBeFalse();
    expect(yesterday.error).toContain('past');

    const earlierToday: Result = await book.execute({ ...base, date: today, timeSlot: '00:00' });
    expect(earlierToday.booked).toBeFalse();
  });

  it('rejects dates too far ahead', async () => {
    const r: Result = await book.execute({ ...base, date: addDaysIso(today, 400) });
    expect(r.booked).toBeFalse();
    expect(r.error).toContain('days ahead');
  });

  it('rejects invalid dates and times', async () => {
    expect(((await book.execute({ ...base, date: '2027-02-30' })) as Result).booked).toBeFalse();
    expect(((await book.execute({ ...base, timeSlot: 'after lunch' })) as Result).error).toContain('Invalid timeSlot');
  });

  it('getAppointments returns all or filters by date', async () => {
    await book.execute(base);
    await book.execute({ ...base, date: addDaysIso(today, 2) });
    const all: Result = await list.execute({});
    expect(all.count).toBe(2);
    const one: Result = await list.execute({ date: tomorrow });
    expect(one.count).toBe(1);
    expect(one.appointments[0].date).toBe(tomorrow);
  });
});
