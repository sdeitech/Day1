import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AppointmentsPanelComponent } from './components/appointments-panel/appointments-panel.component';
import { ChatComponent } from './components/chat/chat.component';
import { AgentService } from './services/agent.service';
import { AppointmentStorageService } from './services/appointment-storage.service';

@Component({
  selector: 'app-root',
  imports: [ChatComponent, AppointmentsPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="shell" [class.shell--drawer-open]="drawerOpen()">
      <header class="topbar">
        <div class="brand">
          <span class="brand__logo">🇮🇳</span>
          <div>
            <h1>Assistant</h1>
            <small>Frontend-only AI agent · {{ agent.providerName }}</small>
          </div>
        </div>
        <div class="topbar__actions">
          <button type="button" class="btn btn--ghost" (click)="clearChat()" [disabled]="agent.isLoading()">New chat</button>
          <button type="button" class="btn btn--ghost drawer-toggle" (click)="drawerOpen.set(!drawerOpen())">
            📅 {{ appointments.appointments().length }}
          </button>
        </div>
      </header>
      <main class="layout">
        <app-chat />
        <app-appointments-panel />
      </main>
    </div>
  `,
})
export class AppComponent {
  protected readonly agent = inject(AgentService);
  protected readonly appointments = inject(AppointmentStorageService);
  protected readonly drawerOpen = signal(false);

  protected clearChat(): void {
    if (confirm('Start a new conversation? The current chat history will be cleared.')) this.agent.clearConversation();
  }
}
