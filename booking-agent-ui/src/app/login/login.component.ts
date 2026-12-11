import { Component, OnDestroy } from '@angular/core';
import { FormControl, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, finalize, takeUntil } from 'rxjs';
import { toUserFacingError } from '../core/api-error';
import { AuthService } from '../core/auth.service';
import { DevDoctor } from '../core/models';

@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.css']
})
export class LoginComponent implements OnDestroy {
  readonly name = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.minLength(2), Validators.maxLength(40)]
  });
  readonly isDoctor = new FormControl(false, { nonNullable: true });
  readonly doctorId = new FormControl<number | null>(null);

  busy = false;
  error = '';
  doctors: DevDoctor[] = [];
  loadingDoctors = false;
  /** Hidden when the server offers no demo doctors (for example outside development). */
  doctorOptionAvailable = true;
  doctorMissing = false;

  private doctorsLoaded = false;
  private readonly destroy$ = new Subject<void>();

  constructor(private readonly auth: AuthService, private readonly router: Router) {
    this.isDoctor.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(on => {
      this.doctorMissing = false;
      if (on) {
        this.loadDoctors();
      }
    });
  }

  submit(): void {
    if (this.busy) {
      return;
    }

    const doctor = this.isDoctor.value ? this.doctors.find(d => d.id === this.doctorId.value) ?? null : null;
    if (this.isDoctor.value && !doctor) {
      this.doctorMissing = true;
      return;
    }
    if (!doctor && this.name.invalid) {
      this.name.markAsTouched();
      return;
    }

    this.busy = true;
    this.error = '';
    const typed = this.name.value.trim();
    const login$ = doctor
      ? this.auth.login(this.name.valid ? typed : doctor.name.slice(0, 40), doctor.id)
      : this.auth.login(typed);

    login$
      .pipe(finalize(() => (this.busy = false)), takeUntil(this.destroy$))
      .subscribe({
        next: () => void this.router.navigate([doctor ? '/doctor' : '/chat']),
        error: err => (this.error = toUserFacingError(err).message)
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private loadDoctors(): void {
    if (this.doctorsLoaded || this.loadingDoctors) {
      return;
    }
    this.loadingDoctors = true;
    this.auth
      .devDoctors()
      .pipe(finalize(() => (this.loadingDoctors = false)), takeUntil(this.destroy$))
      .subscribe({
        next: doctors => {
          this.doctors = doctors;
          this.doctorsLoaded = true;
          if (doctors.length === 0) {
            this.hideDoctorOption();
          }
        },
        // Not offered (404 outside development) or unreachable: the option quietly disappears.
        error: () => this.hideDoctorOption()
      });
  }

  private hideDoctorOption(): void {
    this.doctorOptionAvailable = false;
    this.isDoctor.setValue(false, { emitEvent: false });
  }
}
