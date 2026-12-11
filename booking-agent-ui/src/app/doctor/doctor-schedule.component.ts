import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { FormArray, FormControl, FormGroup } from '@angular/forms';
import { Subject, finalize, forkJoin, takeUntil } from 'rxjs';
import { affectedAppointments, toUserFacingError } from '../core/api-error';
import { AuthService } from '../core/auth.service';
import { DoctorApiService } from '../core/doctor-api.service';
import { HasPendingChanges } from '../core/pending-changes.guard';
import { AffectedAppointment, DoctorAppointment, DoctorProfile, ScheduleView, TimeOff } from '../core/models';
import {
  MAX_NOTE_LENGTH,
  MAX_RANGES_PER_DAY,
  SLOT_MINUTES_OPTIONS,
  TimeRange,
  WEEKDAYS,
  defaultTemplate,
  generateSlots,
  groupByDay,
  toRequestHours,
  todayIso,
  validateRanges,
  validateTimeOff
} from './schedule-rules';

type LoadState = 'loading' | 'ready' | 'error';
type RangeGroup = FormGroup<{ start: FormControl<string>; end: FormControl<string> }>;

/** A rejected change that would leave existing bookings outside the doctor's availability. */
export interface ConflictInfo {
  message: string;
  affected: AffectedAppointment[];
}

@Component({
  selector: 'app-doctor-schedule',
  templateUrl: './doctor-schedule.component.html',
  styleUrls: ['./doctor-schedule.component.css']
})
export class DoctorScheduleComponent implements OnInit, OnDestroy, HasPendingChanges {
  readonly weekdays = WEEKDAYS;
  readonly slotOptions = SLOT_MINUTES_OPTIONS;
  readonly maxRanges = MAX_RANGES_PER_DAY;
  readonly maxNote = MAX_NOTE_LENGTH;
  readonly minDate = todayIso();
  readonly previewLimit = 12;

  // ---- weekly hours form
  readonly slotMinutes = new FormControl<number>(30, { nonNullable: true });
  readonly dayArrays: FormArray<RangeGroup>[] = WEEKDAYS.map(() => new FormArray<RangeGroup>([]));
  readonly form = new FormGroup({
    slotMinutes: this.slotMinutes,
    days: new FormArray<FormArray<RangeGroup>>(this.dayArrays)
  });

  // ---- days-off form
  readonly timeOffForm = new FormGroup({
    startDate: new FormControl('', { nonNullable: true }),
    endDate: new FormControl('', { nonNullable: true }),
    note: new FormControl('', { nonNullable: true })
  });

  // ---- page state
  state: LoadState = 'loading';
  loadError = '';
  loadErrorForbidden = false;
  profile: DoctorProfile | null = null;
  schedule: ScheduleView | null = null;

  // ---- weekly hours state
  dayErrors: string[][] = WEEKDAYS.map(() => []);
  previews: string[][] = WEEKDAYS.map(() => []);
  totalSlots = 0;
  formValid = true;
  dirty = false;
  saving = false;
  notice = '';
  saveError = '';
  conflict: ConflictInfo | null = null;
  /** Another tab or device saved a newer version: saving is blocked until the schedule is reloaded. */
  stale = false;

  // ---- days-off state
  timeOffErrors: string[] = [];
  timeOffError = '';
  timeOffConflict: ConflictInfo | null = null;
  addingTimeOff = false;
  confirmRemoveId: number | null = null;
  removingId: number | null = null;

  // ---- appointments state
  appointments: DoctorAppointment[] = [];
  appointmentsState: LoadState = 'loading';
  appointmentsError = '';

  private baselineKey = '';
  private readonly destroy$ = new Subject<void>();

  constructor(private readonly api: DoctorApiService, private readonly auth: AuthService) {}

  get displayName(): string {
    return this.auth.displayName;
  }

  get canSave(): boolean {
    return (
      this.state === 'ready' &&
      !this.saving &&
      !this.stale &&
      this.formValid &&
      (this.dirty || this.schedule?.isCustom === false)
    );
  }

  get usingDefault(): boolean {
    return this.schedule !== null && !this.schedule.isCustom;
  }

  get defaultTimesLabel(): string {
    return this.schedule?.defaultSlotTimes.join(', ') ?? '';
  }

  get defaultDaysLabel(): string {
    return (this.schedule?.defaultWorkingDays ?? []).map(d => d.slice(0, 3)).join(', ');
  }

  get hasNoHours(): boolean {
    return this.dayArrays.every(a => a.length === 0);
  }

  logout(): void {
    this.auth.logout();
  }

  ngOnInit(): void {
    this.form.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(() => this.recompute());
    this.load();
    this.loadAppointments();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  hasPendingChanges(): boolean {
    return this.state === 'ready' && this.dirty;
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasPendingChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  // ------------------------------------------------------------------ loading

  load(): void {
    this.state = 'loading';
    this.loadError = '';
    this.loadErrorForbidden = false;
    forkJoin({ profile: this.api.me(), schedule: this.api.getSchedule() })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: ({ profile, schedule }) => {
          this.profile = profile;
          this.apply(schedule);
          this.state = 'ready';
        },
        error: err => {
          const info = toUserFacingError(err);
          this.loadError = info.message;
          this.loadErrorForbidden = info.code === 'FORBIDDEN';
          this.state = 'error';
        }
      });
  }

  /** Throws away unsaved edits and shows what is stored on the server (used after a conflicting save elsewhere). */
  reload(): void {
    if (this.saving) {
      return;
    }
    this.saveError = '';
    this.conflict = null;
    this.api
      .getSchedule()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: schedule => {
          this.apply(schedule);
          this.notice = 'Reloaded the latest schedule.';
        },
        error: err => (this.saveError = toUserFacingError(err).message)
      });
  }

  loadAppointments(): void {
    this.appointmentsState = 'loading';
    this.appointmentsError = '';
    this.api
      .appointments()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: list => {
          this.appointments = Array.isArray(list) ? list : [];
          this.appointmentsState = 'ready';
        },
        error: err => {
          this.appointmentsError = toUserFacingError(err).message;
          this.appointmentsState = 'error';
        }
      });
  }

  // ------------------------------------------------------------------ weekly hours

  rangesAt(dayIndex: number): FormArray<RangeGroup> {
    return this.dayArrays[dayIndex];
  }

  addRange(dayIndex: number): void {
    const ranges = this.rangesAt(dayIndex);
    if (ranges.length >= MAX_RANGES_PER_DAY) {
      return;
    }
    const last = ranges.length ? ranges.at(ranges.length - 1).controls.end.value : '';
    const [start, end] = this.nextRange(last);
    ranges.push(this.newRange(start, end));
  }

  removeRange(dayIndex: number, rangeIndex: number): void {
    this.rangesAt(dayIndex).removeAt(rangeIndex);
  }

  /** Replaces Monday to Friday with a copy of one day's ranges. */
  copyToWeekdays(dayIndex: number): void {
    const source = this.currentDays()[dayIndex];
    for (let i = 0; i < 5; i++) {
      if (i === dayIndex) {
        continue;
      }
      const target = this.rangesAt(i);
      target.clear({ emitEvent: false });
      source.forEach(r => target.push(this.newRange(r.start, r.end), { emitEvent: false }));
    }
    this.form.updateValueAndValidity();
  }

  clearAll(): void {
    this.dayArrays.forEach(a => a.clear({ emitEvent: false }));
    this.form.updateValueAndValidity();
  }

  save(): void {
    if (!this.canSave || !this.schedule) {
      return;
    }
    this.saving = true;
    this.notice = '';
    this.saveError = '';
    this.conflict = null;

    this.api
      .saveSchedule({
        expectedVersion: this.schedule.version,
        slotMinutes: this.slotMinutes.value,
        hours: toRequestHours(this.currentDays())
      })
      .pipe(
        finalize(() => (this.saving = false)),
        takeUntil(this.destroy$)
      )
      .subscribe({
        next: view => {
          this.apply(view);
          this.notice = 'Schedule saved. Patients can now book these times.';
        },
        error: err => this.onSaveError(err)
      });
  }

  // ------------------------------------------------------------------ days off

  addTimeOff(): void {
    if (this.addingTimeOff || !this.schedule) {
      return;
    }
    const { startDate, endDate, note } = this.timeOffForm.getRawValue();
    this.timeOffError = '';
    this.timeOffConflict = null;
    this.timeOffErrors = validateTimeOff(startDate, endDate, note, todayIso());
    if (this.timeOffErrors.length > 0) {
      return;
    }

    this.addingTimeOff = true;
    this.api
      .addTimeOff({ startDate, endDate, note: note.trim() || undefined })
      .pipe(
        finalize(() => (this.addingTimeOff = false)),
        takeUntil(this.destroy$)
      )
      .subscribe({
        next: created => {
          const current = this.schedule;
          if (current) {
            current.timeOff = [...current.timeOff, created].sort((a, b) => a.startDate.localeCompare(b.startDate));
          }
          this.timeOffForm.reset({ startDate: '', endDate: '', note: '' });
          this.notice = 'Days off added.';
        },
        error: err => {
          const info = toUserFacingError(err);
          const affected = affectedAppointments(err);
          if (info.code === 'SCHEDULE_HAS_BOOKINGS') {
            this.timeOffConflict = { message: info.message, affected };
          } else {
            this.timeOffError = info.message;
          }
        }
      });
  }

  askRemove(id: number): void {
    if (this.removingId === null) {
      this.confirmRemoveId = id;
    }
  }

  cancelRemove(): void {
    this.confirmRemoveId = null;
  }

  confirmRemove(entry: TimeOff): void {
    if (this.removingId !== null) {
      return;
    }
    this.removingId = entry.id;
    this.timeOffError = '';
    this.api
      .removeTimeOff(entry.id)
      .pipe(
        finalize(() => {
          this.removingId = null;
          this.confirmRemoveId = null;
        }),
        takeUntil(this.destroy$)
      )
      .subscribe({
        next: () => this.dropTimeOff(entry.id),
        error: err => {
          const info = toUserFacingError(err);
          if (info.code === 'NOT_FOUND') {
            this.dropTimeOff(entry.id); // already gone elsewhere: the list should match
          } else {
            this.timeOffError = info.message;
          }
        }
      });
  }

  // ------------------------------------------------------------------ internals

  private onSaveError(err: unknown): void {
    const info = toUserFacingError(err);
    if (info.code === 'SCHEDULE_CHANGED') {
      this.stale = true;
      this.saveError = info.message;
    } else if (info.code === 'SCHEDULE_HAS_BOOKINGS') {
      this.conflict = { message: info.message, affected: affectedAppointments(err) };
    } else {
      this.saveError = info.message;
    }
  }

  private dropTimeOff(id: number): void {
    const current = this.schedule;
    if (current) {
      current.timeOff = current.timeOff.filter(t => t.id !== id);
    }
  }

  private apply(view: ScheduleView): void {
    this.schedule = view;
    this.stale = false;
    const template = defaultTemplate();
    const slot = view.isCustom ? view.slotMinutes : template.slotMinutes;
    this.setForm(slot, view.isCustom ? groupByDay(view.hours) : template.days);
    this.baselineKey = JSON.stringify({ slot: this.slotMinutes.value, days: this.currentDays() });
    this.recompute();
  }

  private setForm(slot: number, days: TimeRange[][]): void {
    this.slotMinutes.setValue(slot, { emitEvent: false });
    this.dayArrays.forEach((array, i) => {
      array.clear({ emitEvent: false });
      days[i].forEach(r => array.push(this.newRange(r.start, r.end), { emitEvent: false }));
    });
  }

  private newRange(start: string, end: string): RangeGroup {
    return new FormGroup({
      start: new FormControl(start, { nonNullable: true }),
      end: new FormControl(end, { nonNullable: true })
    });
  }

  private currentDays(): TimeRange[][] {
    return this.dayArrays.map(array => array.controls.map(g => ({ start: g.controls.start.value, end: g.controls.end.value })));
  }

  /** The next range to suggest after one that ends at <paramref name="lastEnd"/>: an hour later, three hours long. */
  private nextRange(lastEnd: string): [string, string] {
    const match = /^(\d{2}):(\d{2})$/.exec(lastEnd);
    if (!match) {
      return ['09:00', '12:00'];
    }
    const start = Math.min(Number(match[1]) * 60 + Number(match[2]) + 60, 23 * 60 + 55);
    const end = Math.min(start + 180, 23 * 60 + 55);
    const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    return [fmt(start), fmt(end)];
  }

  private recompute(): void {
    const slot = this.slotMinutes.value;
    const days = this.currentDays();
    this.dayErrors = days.map(d => validateRanges(d, slot));
    this.previews = days.map(d => generateSlots(d, slot));
    this.totalSlots = this.previews.reduce((sum, p) => sum + p.length, 0);
    this.formValid = this.dayErrors.every(e => e.length === 0);
    this.dirty = JSON.stringify({ slot, days }) !== this.baselineKey;
    if (this.dirty) {
      this.notice = '';
    }
  }
}
