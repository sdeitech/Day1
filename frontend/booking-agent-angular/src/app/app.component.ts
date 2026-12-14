import { anonymousMode } from './core/config/app-config';
import { ChangeDetectionStrategy, Component, effect, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ChatService } from './chat/chat.service';
import { AuthService } from './core/auth/auth.service';
import { NotificationService } from './core/notifications/notification.service';
import { ConfirmDialogComponent } from './shared/confirm/confirm-dialog.component';
import { ToastContainerComponent } from './shared/toast/toast-container.component';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, ToastContainerComponent, ConfirmDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a class="skip" href="#main">Skip to content</a>
    <header class="topbar">
      <a routerLink="/chat" class="brand">BookingAgent</a>
      @if (auth.isAuthenticated()) {
        <nav aria-label="Main">
          <a routerLink="/chat" routerLinkActive="active">Chat</a>
          <a routerLink="/appointments" routerLinkActive="active">Appointments</a>
          <a routerLink="/orders" routerLinkActive="active">Orders</a>
          <a routerLink="/forms" routerLinkActive="active">Voice Forms</a>
        </nav>
        <div class="user">
          <span class="name">{{ auth.user()?.fullName }}</span>
          @if (!demo) { <button type="button" class="btn small" (click)="signOut()">Sign out</button> } @else { <span class="name">Demo mode · no sign-in</span> }
        </div>
      }
    </header>
    <div id="main" class="main" tabindex="-1"><router-outlet /></div>
    <app-toast-container />
    <app-confirm-dialog />
  `,
  styleUrl: './app.component.scss',
})
export class AppComponent {
  protected readonly auth = inject(AuthService);
  private readonly chat = inject(ChatService);

  constructor() {
    inject(NotificationService); // starts SignalR when signed in
    // Drop in-memory chat state when the signed-in user changes or signs out (the draft survives a 401).
    effect(() => {
      if (!this.auth.isAuthenticated()) this.chat.reset();
    });
  }

  protected readonly demo = anonymousMode();

  protected signOut(): void {
    this.chat.reset(true);
    this.auth.logout();
  }
}
