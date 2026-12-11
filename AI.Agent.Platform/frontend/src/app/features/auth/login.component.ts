import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { errorMessage } from '../../core/utils/problem-details';
import { ButtonComponent } from '../../shared/components/button.component';

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="wrap">
      <section class="panel" aria-labelledby="login-title">
        <div class="brand">
          <span class="logo" aria-hidden="true">AI</span>
          <div>
            <h1 id="login-title">AI Agent Platform</h1>
            <p class="muted">Sign in to chat with an assistant or manage agents.</p>
          </div>
        </div>

        <div class="alert info" role="note">
          <span aria-hidden="true">ⓘ</span>
          <span><strong>Development sign-in</strong> – production uses OAuth 2.0 / OIDC.</span>
        </div>

        @if (error()) {
          <div class="alert danger" role="alert">{{ error() }}</div>
        }

        <form [formGroup]="form" (ngSubmit)="submit()" class="stack" novalidate>
          <div class="field">
            <label for="userName">User name</label>
            <input id="userName" class="input" formControlName="userName" autocomplete="username" required />
            @if (form.controls.userName.touched && form.controls.userName.invalid) {
              <span class="error">User name is required.</span>
            }
          </div>

          <fieldset class="field roles">
            <legend class="field-label">Role</legend>
            <div class="role-options">
              <label class="role-opt" [class.selected]="form.controls.role.value === 'Customer'">
                <input type="radio" formControlName="role" value="Customer" />
                <span><strong>Customer</strong><small>Chat with booking & shopping agents</small></span>
              </label>
              <label class="role-opt" [class.selected]="form.controls.role.value === 'Admin'">
                <input type="radio" formControlName="role" value="Admin" />
                <span><strong>Admin</strong><small>Configure agents & monitor activity</small></span>
              </label>
            </div>
          </fieldset>

          <div class="field">
            <label for="tenantId">Tenant</label>
            <input id="tenantId" class="input" formControlName="tenantId" required />
            <span class="hint">Use <code>demo</code> for the synthetic demo tenant.</span>
          </div>

          <button appButton variant="primary" size="lg" [block]="true" type="submit" [loading]="busy()" [disabled]="busy()">
            Sign in
          </button>
        </form>
      </section>
    </main>
  `,
  styles: `
    .wrap {
      min-height: 100vh; display: grid; place-items: center; padding: 24px;
      background: radial-gradient(circle at 20% 10%, #e0e7ff 0, transparent 45%), radial-gradient(circle at 80% 90%, #fce7f3 0, transparent 40%), var(--color-bg);
    }
    .panel {
      width: 100%; max-width: 440px; display: flex; flex-direction: column; gap: 18px;
      background: var(--color-surface); border: 1px solid var(--color-border);
      border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); padding: 28px;
    }
    .brand { display: flex; gap: 14px; align-items: center; }
    .logo {
      width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; flex-shrink: 0;
      background: linear-gradient(135deg, #6366f1, #4338ca); color: #fff; font-weight: 800;
    }
    h1 { font-size: 1.25rem; }
    fieldset { border: 0; padding: 0; margin: 0; }
    .role-options { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .role-opt {
      display: flex; gap: 8px; align-items: flex-start; padding: 10px; cursor: pointer;
      border: 1px solid var(--color-border-strong); border-radius: var(--radius);
      transition: border-color var(--transition), background var(--transition);
    }
    .role-opt.selected { border-color: var(--color-primary); background: var(--color-primary-soft); }
    .role-opt input { margin-top: 3px; accent-color: var(--color-primary); }
    .role-opt span { display: flex; flex-direction: column; }
    .role-opt small { color: var(--color-text-muted); font-size: 0.72rem; }
    @media (max-width: 420px) { .role-options { grid-template-columns: 1fr; } }
  `,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly form = inject(FormBuilder).nonNullable.group({
    userName: ['demo.user', [Validators.required, Validators.maxLength(100)]],
    role: ['Customer' as 'Customer' | 'Admin', Validators.required],
    tenantId: ['demo', Validators.required],
  });

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const v = this.form.getRawValue();
      await this.auth.devSignIn({ userName: v.userName.trim(), role: v.role, tenantId: v.tenantId.trim() });
      const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
      const target = returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//') && (this.auth.isAdmin() || !returnUrl.startsWith('/admin'))
        ? returnUrl
        : this.auth.homeRoute();
      await this.router.navigateByUrl(target);
    } catch (err) {
      this.error.set(errorMessage(err, 'Sign-in failed.'));
    } finally {
      this.busy.set(false);
    }
  }
}
