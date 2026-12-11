import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ButtonComponent } from './button.component';

/** Application header with navigation, user info and sign-out. */
@Component({
  selector: 'app-top-bar',
  imports: [RouterLink, RouterLinkActive, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (showMenuButton()) {
      <button appButton variant="ghost" [icon]="true" class="menu-btn" (click)="menuToggle.emit()" [attr.aria-label]="menuLabel()">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    }
    <a class="brand" [routerLink]="auth.homeRoute()">
      <span class="logo" aria-hidden="true">AI</span>
      <span class="name">Agent Platform</span>
      @if (section()) { <span class="section">{{ section() }}</span> }
    </a>
    <nav class="nav" aria-label="Main">
      <a routerLink="/chat" routerLinkActive="active">Chat</a>
      @if (auth.isAdmin()) {
        <a routerLink="/admin" routerLinkActive="active">Admin</a>
      }
    </nav>
    <div class="spacer"></div>
    @if (auth.user(); as user) {
      <div class="user" [attr.title]="'Tenant: ' + user.tenantId">
        <span class="avatar" aria-hidden="true">{{ initials(user.name) }}</span>
        <span class="meta">
          <span class="uname">{{ user.name }}</span>
          <span class="role">{{ user.roles.join(', ') }} · {{ user.tenantId }}</span>
        </span>
      </div>
      <button appButton variant="ghost" size="sm" (click)="auth.logout()">Sign out</button>
    }
  `,
  styles: `
    :host {
      position: sticky; top: 0; z-index: 50;
      display: flex; align-items: center; gap: 16px;
      height: var(--topbar-height); padding: 0 16px;
      background: var(--color-surface); border-bottom: 1px solid var(--color-border);
    }
    .brand { display: flex; align-items: center; gap: 10px; color: var(--color-text); font-weight: 700; text-decoration: none !important; }
    .logo {
      width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center;
      background: linear-gradient(135deg, #6366f1, #4338ca); color: #fff; font-size: 12px; font-weight: 800;
    }
    .section { font-weight: 500; color: var(--color-text-muted); padding-left: 10px; border-left: 1px solid var(--color-border); }
    .nav { display: flex; gap: 4px; }
    .nav a { padding: 6px 10px; border-radius: var(--radius-sm); color: var(--color-text-muted); font-weight: 500; text-decoration: none; }
    .nav a:hover { background: var(--color-surface-sunken); color: var(--color-text); }
    .nav a.active { color: var(--color-primary); background: var(--color-primary-soft); }
    .spacer { flex: 1; }
    .user { display: flex; align-items: center; gap: 8px; }
    .avatar {
      width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center;
      background: var(--color-primary-soft); color: var(--color-primary); font-weight: 700; font-size: 12px;
    }
    .meta { display: flex; flex-direction: column; line-height: 1.2; }
    .uname { font-weight: 600; font-size: 0.85rem; }
    .role { font-size: 0.72rem; color: var(--color-text-muted); }
    .menu-btn { display: none; }
    @media (max-width: 900px) {
      .menu-btn { display: inline-flex; }
    }
    @media (max-width: 640px) {
      :host { gap: 8px; padding: 0 10px; }
      .name, .section, .meta { display: none; }
    }
  `,
})
export class TopBarComponent {
  protected readonly auth = inject(AuthService);
  readonly section = input<string | null>(null);
  readonly showMenuButton = input(false);
  readonly menuLabel = input('Toggle navigation');
  readonly menuToggle = output<void>();

  protected initials(name: string): string {
    return (
      name
        .split(/[\s._-]+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() ?? '')
        .join('') || '?'
    );
  }
}
