import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { toApiError } from '../core/errors/api-error';

@Component({
  selector: 'app-login-page',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="auth-wrap">
      <form class="auth-card" [formGroup]="form" (ngSubmit)="submit()" novalidate>
        <h1>{{ mode() === 'login' ? 'Sign in' : 'Create account' }}</h1>
        @if (expired) {
          <p class="notice" role="status">Your session expired. Please sign in again.</p>
        }
        @if (error()) {
          <p class="form-error" role="alert">{{ error() }}</p>
        }

        @if (mode() === 'register') {
          <label for="fullName">Full name</label>
          <input id="fullName" formControlName="fullName" autocomplete="name" />
          @if (invalid('fullName')) { <small class="field-error">Please enter your name.</small> }
          <label for="phone">Phone (optional)</label>
          <input id="phone" formControlName="phone" type="tel" autocomplete="tel" />
        }

        <label for="email">Email</label>
        <input id="email" formControlName="email" type="email" autocomplete="email" />
        @if (invalid('email')) { <small class="field-error">Enter a valid email address.</small> }

        <label for="password">Password</label>
        <input id="password" formControlName="password" type="password" [autocomplete]="mode() === 'login' ? 'current-password' : 'new-password'" />
        @if (invalid('password')) { <small class="field-error">Password is required (min. 8 characters when registering).</small> }

        <button type="submit" class="btn primary" [disabled]="busy()">
          {{ busy() ? 'Please wait...' : mode() === 'login' ? 'Sign in' : 'Register' }}
        </button>
        <button type="button" class="link" (click)="toggle()">
          {{ mode() === 'login' ? 'New here? Create an account' : 'Already registered? Sign in' }}
        </button>
      </form>
    </main>
  `,
  styles: `
    .auth-wrap { min-height: 100%; display: grid; place-items: center; padding: 16px; }
    .auth-card { width: min(420px, 100%); display: flex; flex-direction: column; gap: 6px; padding: 24px; border: 1px solid var(--border); border-radius: 14px; background: var(--surface); }
    h1 { margin: 0 0 8px; font-size: 1.4rem; }
    label { font-weight: 600; margin-top: 6px; }
    input { padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border); background: var(--bg); color: var(--text); font: inherit; min-height: 44px; }
    .field-error { color: var(--danger-text); }
    .form-error { color: var(--danger-text); background: var(--danger-bg); padding: 8px 12px; border-radius: 8px; margin: 0; }
    .notice { margin: 0; padding: 8px 12px; border-radius: 8px; background: var(--surface-2); }
    .btn { margin-top: 12px; }
    .link { background: none; border: 0; color: var(--primary-text); text-decoration: underline; cursor: pointer; padding: 10px; font: inherit; }
  `,
})
export class LoginPage {
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly mode = signal<'login' | 'register'>('login');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly expired = this.route.snapshot.queryParamMap.get('expired') === '1';

  protected readonly form = this.fb.group({
    fullName: [''],
    phone: [''],
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  protected toggle(): void {
    const next = this.mode() === 'login' ? 'register' : 'login';
    this.mode.set(next);
    this.error.set(null);
    const fullName = this.form.controls.fullName;
    const password = this.form.controls.password;
    if (next === 'register') {
      fullName.setValidators([Validators.required]);
      password.setValidators([Validators.required, Validators.minLength(8)]);
    } else {
      fullName.clearValidators();
      password.setValidators([Validators.required]);
    }
    fullName.updateValueAndValidity();
    password.updateValueAndValidity();
  }

  protected invalid(name: 'fullName' | 'email' | 'password'): boolean {
    const c = this.form.controls[name];
    return c.invalid && (c.touched || c.dirty);
  }

  protected submit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    const v = this.form.getRawValue();
    const call =
      this.mode() === 'login'
        ? this.auth.login({ email: v.email.trim(), password: v.password })
        : this.auth.register({
            email: v.email.trim(),
            password: v.password,
            fullName: v.fullName.trim(),
            phone: v.phone.trim() || undefined,
            timeZoneId: Intl.DateTimeFormat().resolvedOptions().timeZone,
          });
    call.subscribe({
      next: () => {
        const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
        void this.router.navigateByUrl(returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/chat');
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.error.set(toApiError(e).message);
      },
    });
  }
}
