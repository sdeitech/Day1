import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { Subject, of, throwError } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { DoctorApiService } from '../core/doctor-api.service';
import { DoctorAppointment, DoctorProfile, ScheduleView, TimeOff } from '../core/models';
import { DoctorScheduleComponent } from './doctor-schedule.component';

const profile: DoctorProfile = { doctorId: 7, name: 'Dr Rao', specialty: 'GP', clinic: 'Main Clinic' };

function view(over: Partial<ScheduleView> = {}): ScheduleView {
  return {
    doctorId: 7,
    isCustom: true,
    version: 3,
    slotMinutes: 30,
    hours: [{ day: 'Monday', start: '09:00', end: '11:00' }],
    timeOff: [],
    defaultSlotTimes: ['09:00', '09:30'],
    defaultWorkingDays: ['Monday', 'Tuesday'],
    ...over
  };
}

function problem(status: number, code: string, extra: object = {}): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: { title: `Message for ${code}`, code, ...extra } });
}

describe('DoctorScheduleComponent', () => {
  let fixture: ComponentFixture<DoctorScheduleComponent>;
  let component: DoctorScheduleComponent;
  let api: jasmine.SpyObj<DoctorApiService>;
  let auth: jasmine.SpyObj<AuthService>;

  function create(schedule: ScheduleView = view(), appointments: DoctorAppointment[] = []): void {
    api.me.and.returnValue(of(profile));
    api.getSchedule.and.returnValue(of(schedule));
    api.appointments.and.returnValue(of(appointments));
    fixture = TestBed.createComponent(DoctorScheduleComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  const root = (): HTMLElement => fixture.nativeElement;

  beforeEach(() => {
    api = jasmine.createSpyObj<DoctorApiService>('DoctorApiService', [
      'me', 'getSchedule', 'saveSchedule', 'addTimeOff', 'removeTimeOff', 'appointments'
    ]);
    auth = jasmine.createSpyObj<AuthService>('AuthService', ['logout'], { displayName: 'Dr Rao' });
    TestBed.configureTestingModule({
      declarations: [DoctorScheduleComponent],
      imports: [ReactiveFormsModule, RouterTestingModule],
      providers: [{ provide: DoctorApiService, useValue: api }, { provide: AuthService, useValue: auth }]
    });
  });

  describe('loading', () => {
    it('shows the stored schedule, with nothing unsaved', () => {
      create();
      expect(component.state).toBe('ready');
      expect(component.slotMinutes.value).toBe(30);
      expect(component.rangesAt(0).length).toBe(1);
      expect(component.rangesAt(1).length).toBe(0);
      expect(component.dirty).toBeFalse();
      expect(component.canSave).toBeFalse();
      expect(component.totalSlots).toBe(4);
      expect(root().textContent).toContain('Dr Rao');
      expect(root().textContent).toContain('Main Clinic');
    });

    it('offers the Monday to Friday template for a doctor on the clinic default, saveable without edits', () => {
      create(view({ isCustom: false, hours: [] }));
      expect(component.usingDefault).toBeTrue();
      expect(component.rangesAt(0).length).toBe(2);
      expect(component.rangesAt(5).length).toBe(0);
      expect(component.canSave).toBeTrue();
      expect(root().textContent).toContain('clinic\'s default times');
    });

    it('shows a friendly error with a retry when the load fails, and recovers', () => {
      api.me.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
      api.getSchedule.and.returnValue(of(view()));
      api.appointments.and.returnValue(of([]));
      fixture = TestBed.createComponent(DoctorScheduleComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.state).toBe('error');
      expect(root().textContent).toContain('Cannot reach the server');

      api.me.and.returnValue(of(profile));
      component.load();
      fixture.detectChanges();
      expect(component.state).toBe('ready');
    });

    it('explains a 403 as not-a-doctor instead of offering a retry', () => {
      api.me.and.returnValue(throwError(() => problem(403, 'FORBIDDEN')));
      api.getSchedule.and.returnValue(of(view()));
      api.appointments.and.returnValue(of([]));
      fixture = TestBed.createComponent(DoctorScheduleComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.loadErrorForbidden).toBeTrue();
      expect(Array.from(root().querySelectorAll('button')).some(b => b.textContent?.includes('Try again'))).toBeFalse();
    });

    it('keeps the page usable when only the appointments fail to load', () => {
      api.me.and.returnValue(of(profile));
      api.getSchedule.and.returnValue(of(view()));
      api.appointments.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      fixture = TestBed.createComponent(DoctorScheduleComponent);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.state).toBe('ready');
      expect(component.appointmentsState).toBe('error');
    });

    it('shows appointments (reference only) and an empty state', () => {
      create(view(), [{ reference: 'APT-1', start: '2026-12-20T09:00:00', reason: '<b>checkup</b>' }]);
      fixture.detectChanges();
      expect(root().textContent).toContain('APT-1');
      expect(root().querySelector('.appts b')).toBeNull(); // server text is never rendered as HTML
      create();
      fixture.detectChanges();
      expect(root().textContent).toContain('No upcoming appointments yet.');
    });
  });

  describe('editing hours', () => {
    beforeEach(() => create());

    it('becomes dirty on a change, and clean again when the change is undone', () => {
      component.addRange(1);
      expect(component.dirty).toBeTrue();
      expect(component.canSave).toBeTrue();
      component.removeRange(1, 0);
      expect(component.dirty).toBeFalse();
      expect(component.hasPendingChanges()).toBeFalse();
    });

    it('blocks saving while a range is invalid and names the problem', () => {
      component.rangesAt(0).at(0).controls.end.setValue('08:00');
      fixture.detectChanges();
      expect(component.formValid).toBeFalse();
      expect(component.canSave).toBeFalse();
      expect(component.dayErrors[0][0]).toContain('end must be after the start');
      expect(root().textContent).toContain('end must be after the start');
    });

    it('stops adding ranges at the daily maximum', () => {
      for (let i = 0; i < 10; i++) {
        component.addRange(2);
      }
      expect(component.rangesAt(2).length).toBe(component.maxRanges);
    });

    it('copies a day to Monday to Friday only', () => {
      component.copyToWeekdays(0);
      expect([1, 2, 3, 4].every(i => component.rangesAt(i).length === 1)).toBeTrue();
      expect(component.rangesAt(5).length + component.rangesAt(6).length).toBe(0);
      expect(component.rangesAt(3).at(0).controls.start.value).toBe('09:00');
    });

    it('warns when no hours remain, and clears everything', () => {
      component.clearAll();
      fixture.detectChanges();
      expect(component.hasNoHours).toBeTrue();
      expect(root().textContent).toContain('patients will not be able to book');
      expect(component.totalSlots).toBe(0);
      expect(component.formValid).toBeTrue(); // empty is valid: it means "not taking appointments"
    });

    it('re-validates when the appointment length changes', () => {
      component.rangesAt(0).at(0).controls.end.setValue('10:00'); // a one-hour range
      expect(component.dayErrors[0]).toEqual([]);
      component.slotMinutes.setValue(90);
      expect(component.dayErrors[0][0]).toContain('at least 90 minutes');
    });
  });

  describe('saving', () => {
    beforeEach(() => create());

    it('sends the version and the edited hours, then adopts the result', () => {
      api.saveSchedule.and.returnValue(of(view({ version: 4, hours: [{ day: 'Monday', start: '09:00', end: '12:00' }] })));
      component.rangesAt(0).at(0).controls.end.setValue('12:00');
      component.save();
      expect(api.saveSchedule).toHaveBeenCalledWith({
        expectedVersion: 3,
        slotMinutes: 30,
        hours: [{ day: 'Monday', start: '09:00', end: '12:00' }]
      });
      expect(component.schedule?.version).toBe(4);
      expect(component.dirty).toBeFalse();
      expect(component.notice).toContain('Schedule saved');
      expect(component.saving).toBeFalse();
    });

    it('ignores a second save while the first is in flight', () => {
      const pending = new Subject<ScheduleView>();
      api.saveSchedule.and.returnValue(pending);
      component.addRange(1);
      component.save();
      component.save();
      expect(api.saveSchedule).toHaveBeenCalledTimes(1);
      expect(component.saving).toBeTrue();
      pending.next(view({ version: 4 }));
      pending.complete();
      expect(component.saving).toBeFalse();
    });

    it('does not call the API when nothing changed or the form is invalid', () => {
      component.save();
      component.rangesAt(0).at(0).controls.end.setValue('08:00');
      component.save();
      expect(api.saveSchedule).not.toHaveBeenCalled();
    });

    it('treats a changed-elsewhere schedule as stale: blocks saving until reloaded', () => {
      api.saveSchedule.and.returnValue(throwError(() => problem(409, 'SCHEDULE_CHANGED')));
      component.addRange(1);
      component.save();
      fixture.detectChanges();
      expect(component.stale).toBeTrue();
      expect(component.canSave).toBeFalse();
      expect(root().textContent).toContain('Message for SCHEDULE_CHANGED');

      api.getSchedule.and.returnValue(of(view({ version: 9 })));
      component.reload();
      expect(component.stale).toBeFalse();
      expect(component.schedule?.version).toBe(9);
      expect(component.dirty).toBeFalse();
    });

    it('lists the bookings that a change would strand, validating the server list', () => {
      api.saveSchedule.and.returnValue(
        throwError(() =>
          problem(409, 'SCHEDULE_HAS_BOOKINGS', {
            affectedAppointments: [{ reference: 'APT-9', start: '2026-12-21T09:00:00' }, { reference: 5 }]
          })
        )
      );
      component.addRange(1);
      component.save();
      fixture.detectChanges();
      expect(component.conflict?.affected).toEqual([{ reference: 'APT-9', start: '2026-12-21T09:00:00' }]);
      expect(root().querySelector('.affected')?.textContent).toContain('APT-9');
      expect(component.canSave).toBeTrue(); // the doctor can adjust the hours and try again
    });

    it('shows a safe message for other failures and keeps the edits', () => {
      api.saveSchedule.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500, error: 'System.Exception stack trace' })));
      component.addRange(1);
      component.save();
      expect(component.saveError).not.toContain('Exception');
      expect(component.dirty).toBeTrue();
      expect(component.saving).toBeFalse();
    });
  });

  describe('days off', () => {
    const entry: TimeOff = { id: 5, startDate: '2099-01-02', endDate: '2099-01-03', note: 'Trip' };

    function fill(start: string, end: string, note = ''): void {
      component.timeOffForm.setValue({ startDate: start, endDate: end, note });
    }

    it('validates before calling the API', () => {
      create();
      fill('', '');
      component.addTimeOff();
      fill('2000-01-01', '2000-01-02');
      component.addTimeOff();
      expect(api.addTimeOff).not.toHaveBeenCalled();
      expect(component.timeOffErrors.length).toBeGreaterThan(0);
    });

    it('adds a period, keeps the list sorted, and resets the form', () => {
      create(view({ timeOff: [{ id: 1, startDate: '2099-06-01', endDate: '2099-06-02', note: '' }] }));
      api.addTimeOff.and.returnValue(of(entry));
      fill('2099-01-02', '2099-01-03', '  Trip ');
      component.addTimeOff();
      expect(api.addTimeOff).toHaveBeenCalledWith({ startDate: '2099-01-02', endDate: '2099-01-03', note: 'Trip' });
      expect(component.schedule?.timeOff.map(t => t.id)).toEqual([5, 1]);
      expect(component.timeOffForm.getRawValue()).toEqual({ startDate: '', endDate: '', note: '' });
      expect(component.addingTimeOff).toBeFalse();
    });

    it('omits an empty note and ignores double submits', () => {
      create();
      const pending = new Subject<TimeOff>();
      api.addTimeOff.and.returnValue(pending);
      fill('2099-01-02', '2099-01-03');
      component.addTimeOff();
      component.addTimeOff();
      expect(api.addTimeOff).toHaveBeenCalledTimes(1);
      expect(api.addTimeOff.calls.mostRecent().args[0].note).toBeUndefined();
    });

    it('explains an overlap and a clash with booked appointments without changing the list', () => {
      create();
      api.addTimeOff.and.returnValue(throwError(() => problem(409, 'TIME_OFF_OVERLAP')));
      fill('2099-01-02', '2099-01-03');
      component.addTimeOff();
      expect(component.timeOffError).toBe('Message for TIME_OFF_OVERLAP');

      api.addTimeOff.and.returnValue(
        throwError(() => problem(409, 'SCHEDULE_HAS_BOOKINGS', { affectedAppointments: [{ reference: 'APT-2', start: '2099-01-02T10:00:00' }] }))
      );
      component.addTimeOff();
      expect(component.timeOffConflict?.affected.length).toBe(1);
      expect(component.schedule?.timeOff.length).toBe(0);
    });

    it('needs a confirmation before removing, and can be cancelled', () => {
      create(view({ timeOff: [entry] }));
      component.askRemove(5);
      expect(component.confirmRemoveId).toBe(5);
      component.cancelRemove();
      expect(component.confirmRemoveId).toBeNull();
      expect(api.removeTimeOff).not.toHaveBeenCalled();
    });

    it('removes a period once confirmed', () => {
      create(view({ timeOff: [entry] }));
      api.removeTimeOff.and.returnValue(of(undefined));
      component.askRemove(5);
      component.confirmRemove(entry);
      expect(api.removeTimeOff).toHaveBeenCalledWith(5);
      expect(component.schedule?.timeOff).toEqual([]);
      expect(component.removingId).toBeNull();
      expect(component.confirmRemoveId).toBeNull();
    });

    it('drops an entry that is already gone (404) and keeps it on other failures', () => {
      create(view({ timeOff: [entry] }));
      api.removeTimeOff.and.returnValue(throwError(() => problem(404, 'NOT_FOUND')));
      component.confirmRemove(entry);
      expect(component.schedule?.timeOff).toEqual([]);

      create(view({ timeOff: [entry] }));
      api.removeTimeOff.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      component.confirmRemove(entry);
      expect(component.schedule?.timeOff.length).toBe(1);
      expect(component.timeOffError).not.toBe('');
    });
  });

  describe('leaving the page', () => {
    beforeEach(() => create());

    it('warns about unsaved edits through the browser unload prompt only when there are some', () => {
      const clean = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      component.onBeforeUnload(clean);
      expect(clean.defaultPrevented).toBeFalse();

      component.addRange(1);
      const dirty = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
      component.onBeforeUnload(dirty);
      expect(dirty.defaultPrevented).toBeTrue();
      expect(component.hasPendingChanges()).toBeTrue();
    });

    it('signs out through the auth service', () => {
      component.logout();
      expect(auth.logout).toHaveBeenCalled();
    });
  });

  it('submits the weekly form through the real submit event without a page reload', () => {
    create();
    api.saveSchedule.and.returnValue(of(view({ version: 4 })));
    component.addRange(1);
    fixture.detectChanges();
    const submit = new Event('submit', { cancelable: true });
    root().querySelector('form')!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBeTrue();
    expect(api.saveSchedule).toHaveBeenCalledTimes(1);
  });
});
