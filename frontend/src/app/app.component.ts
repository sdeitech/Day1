import { Component, OnInit, inject } from '@angular/core';
import { AppState } from './app-state.service';
import { ChatPanelComponent } from './chat-panel.component';
import { DashboardPanelComponent } from './dashboard-panel.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ChatPanelComponent, DashboardPanelComponent],
  template: `
    <header class="top">
      <div class="brand"><span class="logo">AI</span> Universal Booking Agent</div>
      @if (state.status(); as s) {
        <span class="engine" [class.live]="s.engine === 'live'" [title]="s.model">
          {{ s.engine === 'live' ? 'Live LLM' : 'Mock LLM mode' }}
        </span>
      }
    </header>

    @if (!state.apiOnline()) {
      <div class="banner">Cannot reach the API at http://localhost:5080 - start the backend (<code>dotnet run</code> in /backend).</div>
    }

    <main class="split">
      <app-chat-panel />
      <app-dashboard-panel />
    </main>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100vh; }
    .top { display: flex; align-items: center; justify-content: space-between; padding: 12px 22px; background: #0f172a; color: #fff; }
    .brand { font-weight: 700; font-size: 16px; display: flex; align-items: center; gap: 10px; }
    .logo { background: linear-gradient(135deg, #3b82f6, #8b5cf6); border-radius: 8px; padding: 4px 8px; font-size: 13px; }
    .engine { font-size: 12px; padding: 4px 11px; border-radius: 99px; background: #78350f; color: #fde68a; }
    .engine.live { background: #14532d; color: #bbf7d0; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 22px; font-size: 13px; border-bottom: 1px solid #fecaca; }
    .split { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 16px; padding: 16px 22px 20px; }
    @media (max-width: 900px) {
      :host { height: auto; min-height: 100vh; }
      .split { grid-template-columns: 1fr; }
      app-chat-panel { height: 80vh; }
    }
  `]
})
export class AppComponent implements OnInit {
  state = inject(AppState);
  ngOnInit(): void { this.state.init(); }
}
