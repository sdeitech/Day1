import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { toApiError } from '../core/errors/api-error';
import { SlotDto } from '../core/models/api.models';
import { LoadingComponent } from '../shared/ui/loading.component';
import { AppointmentsService } from './appointments.service';

function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Date + time-of-day search against /api/availability/search (CLINIC) and slot selection. */
@Component({
  selector: 'app-slot-picker',
  imports: [ReactiveFormsModule, LoadingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form [formGroup]="form" (ngSubmit)="search()" class="picker">
      <div class="field">
        <label for="sp-date">Date</label>
        <input id="sp-date" type="date" formControlName="date" />
      </div>
      <div class="field">
        <label for="sp-pref">Time of day</label>
        <select id="sp-pref" formControlName="timePreference">
          <option value="">Any time</option>
          <option value="MORNING">Morning</option>
          <option value="AFTERNOON">Afternoon</option>
          <option value="EVENING">Evening</option>
        </select>
      </div>
      <button type="submit" class="btn" [disabled]="loading() || !form.controls.date.value || !canSearch()">Find times</button>
    </form>

    @if (loading()) {
      <app-loading label="Searching availability..." />
    }
    @if (error()) {
      <p class="err" role="alert">{{ error() }}</p>
    }
    @if (searched() && !loading() && !error()) {
      @if (slots().length === 0) {
        <p role="status">
          No times available on this date.
          @if (nextDate()) {
            <button type="button" class="link" (click)="useNext()">Try {{ nextDate() }}</button>
          }
        </p>
      } @else {
        <div role="radiogroup" aria-label="Available times" class="slots">
          @for (s of slots(); track s.startUtc + s.doctorId) {
            <button
              type="button"
              role="radio"
              class="slot"
              [attr.aria-checked]="selected()?.startUtc === s.startUtc && selected()?.doctorId === s.doctorId"
              [class.on]="selected()?.startUtc === s.startUtc && selected()?.doctorId === s.doctorId"
              (click)="choose(s)"
            >
              <strong>{{ s.localDisplay }}</strong>
              <span>{{ s.doctorName }} &middot; {{ s.clinicName }}</span>
            </button>
          }
        </div>
      }
    }
  `,
  styles: `
    .picker { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin-bottom: 12px; }
    .field { display: flex; flex-direction: column; gap: 4px; }
    input, select { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: inherit; min-height: 44px; }
    .slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 8px; }
    .slot { display: flex; flex-direction: column; text-align: left; padding: 10px 12px; border-radius: 10px; border: 2px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; font: inherit; min-height: 44px; }
    .slot span { color: var(--muted); font-size: 0.85rem; }
    .slot.on { border-color: var(--primary); background: var(--primary-soft); }
    .err { color: var(--danger-text); }
    .link { background: none; border: 0; color: var(--primary-text); text-decoration: underline; cursor: pointer; font: inherit; }
  `,
})
export class SlotPickerComponent {
  private readonly api = inject(AppointmentsService);
  private readonly fb = inject(FormBuilder).nonNullable;

  readonly specialty = input<string | null>(null);
  readonly doctorId = input<string | null>(null);
  readonly picked = output<SlotDto | null>();

  protected readonly form = this.fb.group({ date: [tomorrowIso()], timePreference: [''] });
  protected readonly slots = signal<SlotDto[]>([]);
  protected readonly selected = signal<SlotDto | null>(null);
  protected readonly loading = signal(false);
  protected readonly searched = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly nextDate = signal<string | null>(null);

  protected canSearch(): boolean {
    return !!(this.specialty() || this.doctorId());
  }

  protected search(): void {
    const v = this.form.getRawValue();
    this.loading.set(true);
    this.error.set(null);
    this.selected.set(null);
    this.picked.emit(null);
    this.api
      .searchSlots({
        domain: 'CLINIC',
        specialty: this.specialty() ?? undefined,
        doctorId: this.doctorId() ?? undefined,
        date: v.date,
        timePreference: (v.timePreference || undefined) as 'MORNING' | 'AFTERNOON' | 'EVENING' | undefined,
      })
      .subscribe({
        next: (r) => {
          this.slots.set(r.slots);
          this.nextDate.set(r.nextAvailableDate ?? null);
          this.searched.set(true);
          this.loading.set(false);
        },
        error: (e: unknown) => {
          this.error.set(toApiError(e).message);
          this.loading.set(false);
        },
      });
  }

  protected useNext(): void {
    const n = this.nextDate();
    if (!n) return;
    this.form.controls.date.setValue(n.substring(0, 10));
    this.search();
  }

  protected choose(s: SlotDto): void {
    this.selected.set(s);
    this.picked.emit(s);
  }
}
