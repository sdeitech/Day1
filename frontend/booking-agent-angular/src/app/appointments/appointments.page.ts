import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../core/errors/api-error';
import { AppointmentDto } from '../core/models/api.models';
import { ConfirmService } from '../shared/confirm/confirm.service';
import { LocalDatePipe } from '../shared/pipes/local-date.pipe';
import { ToastService } from '../shared/toast/toast.service';
import { EmptyStateComponent } from '../shared/ui/empty-state.component';
import { ErrorBannerComponent } from '../shared/ui/error-banner.component';
import { LoadingComponent } from '../shared/ui/loading.component';
import { AppointmentsService } from './appointments.service';

const FINAL = new Set(['CANCELLED', 'COMPLETED', 'NOSHOW', 'NO_SHOW']);

@Component({
  selector: 'app-appointments-page',
  imports: [RouterLink, LoadingComponent, EmptyStateComponent, ErrorBannerComponent, LocalDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <header class="head">
        <h1>My appointments</h1>
        <a routerLink="/appointments/new" class="btn primary">New booking</a>
      </header>
      <div class="tabs" role="group" aria-label="Filter">
        <button type="button" class="btn" [class.primary]="upcoming()" [attr.aria-pressed]="upcoming()" (click)="setUpcoming(true)">Upcoming</button>
        <button type="button" class="btn" [class.primary]="!upcoming()" [attr.aria-pressed]="!upcoming()" (click)="setUpcoming(false)">All</button>
      </div>

      @if (loading()) {
        <app-loading label="Loading appointments..." />
      } @else if (error()) {
        <app-error-banner [message]="error()!" [retryable]="true" (retry)="load()" />
      } @else if (items().length === 0) {
        <app-empty-state title="No appointments" message="You have nothing booked here yet.">
          <a routerLink="/appointments/new" class="btn primary">Book an appointment</a>
        </app-empty-state>
      } @else {
        <ul class="cards">
          @for (a of items(); track a.id) {
            <li class="card">
              <div class="top">
                <strong>{{ a.doctorName }}</strong>
                <span class="status" [class.cancelled]="a.status === 'CANCELLED'">{{ a.status }}</span>
              </div>
              <div>{{ a.specialty }} &middot; {{ a.clinicName }}</div>
              <div class="muted">{{ a.clinicAddress }}</div>
              <div class="when">{{ a.startUtc | localDate }}</div>
              <div class="muted">Ref {{ a.reference }} &middot; {{ a.patientName }}</div>
              @if (!isFinal(a)) {
                <div class="actions">
                  <a class="btn" [routerLink]="['/appointments', a.id, 'reschedule']">Reschedule</a>
                  <button type="button" class="btn danger" [disabled]="busyId() === a.id" (click)="cancel(a)">Cancel</button>
                </div>
              }
            </li>
          }
        </ul>
      }
    </div>
  `,
  styleUrl: '../shared/page.scss',
})
export class AppointmentsPage implements OnInit {
  private readonly api = inject(AppointmentsService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  protected readonly items = signal<AppointmentDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly upcoming = signal(true);
  protected readonly busyId = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  protected isFinal(a: AppointmentDto): boolean {
    return FINAL.has(a.status.toUpperCase());
  }

  protected setUpcoming(v: boolean): void {
    this.upcoming.set(v);
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list(this.upcoming()).subscribe({
      next: (l) => {
        this.items.set(l);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toApiError(e).message);
        this.loading.set(false);
      },
    });
  }

  protected async cancel(a: AppointmentDto): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Cancel appointment?',
      message: `Cancel your appointment with ${a.doctorName} on ${new LocalDatePipe().transform(a.startUtc)}?`,
      confirmText: 'Cancel appointment',
      cancelText: 'Keep appointment',
      danger: true,
    });
    if (!ok) return;
    this.busyId.set(a.id);
    this.api.cancel(a.id).subscribe({
      next: (updated) => {
        this.busyId.set(null);
        this.items.update((l) => l.map((x) => (x.id === updated.id ? updated : x)));
        this.toast.success(`Appointment ${updated.reference} cancelled.`);
        if (this.upcoming()) this.items.update((l) => l.filter((x) => x.id !== updated.id));
      },
      error: (e: unknown) => {
        this.busyId.set(null);
        this.toast.error(toApiError(e).message);
      },
    });
  }
}
