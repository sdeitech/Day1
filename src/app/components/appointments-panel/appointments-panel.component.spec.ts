import { TestBed } from '@angular/core/testing';
import { AppointmentStorageService } from '../../services/appointment-storage.service';
import { AppointmentsPanelComponent } from './appointments-panel.component';

describe('AppointmentsPanelComponent', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('shows an empty state, then live-updates when an appointment is booked', () => {
    const fixture = TestBed.createComponent(AppointmentsPanelComponent);
    const el: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();
    expect(el.querySelector('.appt-empty')).not.toBeNull();

    TestBed.inject(AppointmentStorageService).book({ title: 'Dentist', attendeeName: 'Riya', date: '2030-01-10', timeSlot: '16:00' });
    fixture.detectChanges();
    expect(el.querySelectorAll('.appt').length).toBe(1);
    expect(el.querySelector('.appt__title')!.textContent).toContain('Dentist');
    expect(el.querySelector('.appt__when strong')!.textContent).toContain('4:00 PM');
  });

  it('deletes a single appointment and clears all after confirmation', () => {
    const storage = TestBed.inject(AppointmentStorageService);
    storage.book({ title: 'A', attendeeName: 'X', date: '2030-01-10', timeSlot: '10:00' });
    storage.book({ title: 'B', attendeeName: 'Y', date: '2030-01-10', timeSlot: '11:00' });
    const fixture = TestBed.createComponent(AppointmentsPanelComponent);
    const el: HTMLElement = fixture.nativeElement;
    fixture.detectChanges();

    el.querySelector<HTMLButtonElement>('.icon-btn')!.click();
    fixture.detectChanges();
    expect(storage.appointments().length).toBe(1);

    spyOn(window, 'confirm').and.returnValue(true);
    el.querySelector<HTMLButtonElement>('.btn--danger')!.click();
    fixture.detectChanges();
    expect(storage.appointments().length).toBe(0);
  });
});
