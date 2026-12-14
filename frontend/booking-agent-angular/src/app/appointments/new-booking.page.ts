import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { toApiError } from '../core/errors/api-error';
import { DoctorDto, ServiceSummaryDto, SlotDto } from '../core/models/api.models';
import { ToastService } from '../shared/toast/toast.service';
import { ErrorBannerComponent } from '../shared/ui/error-banner.component';
import { AppointmentsService } from './appointments.service';
import { SlotPickerComponent } from './slot-picker.component';

@Component({
  selector: 'app-new-booking-page',
  imports: [ReactiveFormsModule, RouterLink, SlotPickerComponent, ErrorBannerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <h1>New appointment</h1>
      @if (catalogError()) {
        <app-error-banner [message]="catalogError()!" [retryable]="true" (retry)="ngOnInit()" />
      }
      <form class="panel" [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <div class="field">
          <label for="specialty">Specialty</label>
          <select id="specialty" formControlName="specialty" (change)="onSpecialty()">
            <option value="">Select a specialty</option>
            @for (s of services(); track s.specialty) {
              <option [value]="s.specialty">{{ s.specialty }}</option>
            }
          </select>
          @if (show('specialty')) { <small class="field-error">Choose a specialty.</small> }
        </div>
        <div class="field">
          <label for="doctor">Doctor (optional)</label>
          <select id="doctor" formControlName="doctorId" (change)="slot.set(null)">
            <option value="">Any doctor</option>
            @for (d of doctors(); track d.id) {
              <option [value]="d.id">{{ d.name }} - {{ d.clinicName }}</option>
            }
          </select>
        </div>

        <h2>Choose a time</h2>
        <app-slot-picker
          [specialty]="form.controls.specialty.value || null"
          [doctorId]="form.controls.doctorId.value || null"
          (picked)="slot.set($event)"
        />
        @if (slot(); as s) {
          <p role="status">Selected: <strong>{{ s.localDisplay }}</strong> with {{ s.doctorName }}</p>
        }

        <div class="field">
          <label for="patientName">Patient name</label>
          <input id="patientName" formControlName="patientName" autocomplete="name" />
          @if (show('patientName')) { <small class="field-error">Enter the patient's name.</small> }
        </div>
        <div class="field">
          <label for="phone">Contact phone (optional)</label>
          <input id="phone" type="tel" formControlName="contactPhone" autocomplete="tel" />
        </div>
        <div class="field">
          <label for="type">Reason / type (optional)</label>
          <input id="type" formControlName="appointmentType" />
        </div>

        @if (error()) {
          <p class="field-error" role="alert">{{ error() }}</p>
        }
        <div class="actions">
          <button type="submit" class="btn primary" [disabled]="saving() || !slot()">{{ saving() ? 'Booking...' : 'Book appointment' }}</button>
          <a class="btn" routerLink="/appointments">Cancel</a>
        </div>
      </form>
    </div>
  `,
  styleUrl: '../shared/page.scss',
})
export class NewBookingPage implements OnInit {
  private readonly api = inject(AppointmentsService);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);

  protected readonly services = signal<ServiceSummaryDto[]>([]);
  protected readonly doctors = signal<DoctorDto[]>([]);
  protected readonly slot = signal<SlotDto | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly catalogError = signal<string | null>(null);
  /** One key per booking attempt so a double-click / retry cannot create duplicates. */
  private idempotencyKey = crypto.randomUUID();

  protected readonly form = this.fb.group({
    specialty: ['', Validators.required],
    doctorId: [''],
    patientName: [this.auth.user()?.fullName ?? '', Validators.required],
    contactPhone: [this.auth.user()?.phone ?? ''],
    appointmentType: [''],
  });

  ngOnInit(): void {
    this.catalogError.set(null);
    this.api.services().subscribe({
      next: (s) => this.services.set(s),
      error: (e: unknown) => this.catalogError.set(toApiError(e).message),
    });
  }

  protected show(name: 'specialty' | 'patientName'): boolean {
    const c = this.form.controls[name];
    return c.invalid && c.touched;
  }

  protected onSpecialty(): void {
    this.form.controls.doctorId.setValue('');
    this.slot.set(null);
    this.doctors.set([]);
    const sp = this.form.controls.specialty.value;
    if (!sp) return;
    this.api.doctors(sp).subscribe({
      next: (d) => this.doctors.set(d),
      error: (e: unknown) => this.catalogError.set(toApiError(e).message),
    });
  }

  protected submit(): void {
    this.form.markAllAsTouched();
    const s = this.slot();
    if (this.form.invalid || !s || this.saving()) return;
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.error.set(null);
    this.api
      .create(
        {
          doctorId: s.doctorId,
          startUtc: s.startUtc,
          patientName: v.patientName.trim(),
          contactPhone: v.contactPhone.trim() || undefined,
          appointmentType: v.appointmentType.trim() || undefined,
        },
        this.idempotencyKey,
      )
      .subscribe({
        next: (a) => {
          this.toast.success(`Booked! Your reference is ${a.reference}.`);
          void this.router.navigate(['/appointments']);
        },
        error: (e: unknown) => {
          this.saving.set(false);
          const err = toApiError(e);
          // A definitive rejection means the next attempt is a new request; network errors reuse the key.
          if (err.kind === 'validation' || err.kind === 'conflict') this.idempotencyKey = crypto.randomUUID();
          this.error.set(err.message);
        },
      });
  }
}
