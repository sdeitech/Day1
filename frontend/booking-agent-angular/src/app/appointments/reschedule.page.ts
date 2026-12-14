import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { toApiError } from '../core/errors/api-error';
import { AppointmentDto, SlotDto } from '../core/models/api.models';
import { LocalDatePipe } from '../shared/pipes/local-date.pipe';
import { ToastService } from '../shared/toast/toast.service';
import { ErrorBannerComponent } from '../shared/ui/error-banner.component';
import { LoadingComponent } from '../shared/ui/loading.component';
import { AppointmentsService } from './appointments.service';
import { SlotPickerComponent } from './slot-picker.component';

@Component({
  selector: 'app-reschedule-page',
  imports: [RouterLink, SlotPickerComponent, LoadingComponent, ErrorBannerComponent, LocalDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <h1>Reschedule appointment</h1>
      @if (appt(); as a) {
        <section class="panel">
          <p>
            <strong>{{ a.doctorName }}</strong> ({{ a.specialty }}), {{ a.clinicName }}<br />
            Currently: {{ a.startUtc | localDate }} &middot; Ref {{ a.reference }}
          </p>
          <h2>Pick a new time</h2>
          <app-slot-picker [doctorId]="a.doctorId" [specialty]="a.specialty" (picked)="slot.set($event)" />
          @if (error()) {
            <p class="field-error" role="alert">{{ error() }}</p>
          }
          <div class="actions">
            <button type="button" class="btn primary" [disabled]="!slot() || saving()" (click)="save(a)">
              {{ saving() ? 'Saving...' : 'Confirm new time' }}
            </button>
            <a class="btn" routerLink="/appointments">Back</a>
          </div>
        </section>
      } @else if (loading()) {
        <app-loading />
      } @else if (loadError()) {
        <app-error-banner [message]="loadError()!" />
      }
    </div>
  `,
  styleUrl: '../shared/page.scss',
})
export class ReschedulePage implements OnInit {
  readonly id = input.required<string>(); // route param via withComponentInputBinding
  private readonly api = inject(AppointmentsService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly appt = signal<AppointmentDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly slot = signal<SlotDto | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.api.get(this.id()).subscribe({
      next: (a) => {
        this.appt.set(a);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.loadError.set(toApiError(e).message);
        this.loading.set(false);
      },
    });
  }

  protected save(a: AppointmentDto): void {
    const s = this.slot();
    if (!s) return;
    this.saving.set(true);
    this.error.set(null);
    this.api.reschedule(a.id, s.startUtc).subscribe({
      next: (u) => {
        this.toast.success(`Appointment ${u.reference} moved to ${u.localDisplay}.`);
        void this.router.navigate(['/appointments']);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.error.set(toApiError(e).message);
      },
    });
  }
}
