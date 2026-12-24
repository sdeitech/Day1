import { Component, OnInit, inject, signal } from '@angular/core';
import { AppState } from './app-state.service';
import { ChatPanelComponent } from './chat-panel.component';
import { DashboardPanelComponent } from './dashboard-panel.component';
import { KnowledgeAgentComponent } from './knowledge-agent.component';
import { TrendsPredictionComponent } from './trends-prediction.component';
import { FlmsAgentComponent } from './flms-agent.component';
import { ExtractionAgentComponent } from './extraction-agent.component';
import { AdvisorAgentComponent } from './advisor-agent.component';

interface DayTab {
  id: string;
  /** ISO date of the day's assignment (yyyy-MM-dd). */
  date: string;
  title: string;
  subtitle: string;
}

/** Add one entry per day; the newest date is opened by default. */
const DAY_TABS: DayTab[] = [
  { id: 'booking', date: '2026-12-11', title: 'Universal AI Booking Agent', subtitle: 'Chat + live bookings' },
  { id: 'hss', date: '2026-12-15', title: 'Enterprise Knowledge Agent', subtitle: 'RAG search - HSS + ESS' },
  { id: 'trends', date: '2026-12-16', title: 'Trends and Prediction', subtitle: 'Risk flags + demand forecast' },
  { id: 'flms', date: '2026-12-18', title: 'FLMS Agentic AI', subtitle: 'Forecasts, risks, actions, chat' },
  { id: 'extraction', date: '2026-12-23', title: 'Document Extraction', subtitle: 'Pharmacy OCR + contracts' },
  { id: 'advisor', date: '2026-12-24', title: 'Recommendation Agent', subtitle: 'Supplier choice + pharmacy cost' }
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ChatPanelComponent, DashboardPanelComponent, KnowledgeAgentComponent, TrendsPredictionComponent, FlmsAgentComponent, ExtractionAgentComponent, AdvisorAgentComponent],
  template: `
    <header class="top">
      <div class="brand"><span class="logo">AI</span> Daily Assignments</div>
      @if (active() === 'booking' && state.status(); as s) {
        <span class="engine" [class.live]="s.engine === 'live'" [title]="s.model">
          {{ s.engine === 'live' ? 'Live LLM' : 'Mock LLM mode' }}
        </span>
      }
    </header>

    @if (active() === 'booking' && !state.apiOnline()) {
      <div class="banner">Cannot reach the API at http://localhost:5080 - start the backend (<code>dotnet run</code> in /backend).</div>
    }

    <div class="shell">
      <nav class="tabs" aria-label="Assignments by date">
        <div class="tabs-title">By date</div>
        @for (t of tabs; track t.id) {
          <button class="tab" [class.on]="active() === t.id" (click)="active.set(t.id)">
            <span class="date">
              <b>{{ day(t.date) }}</b>
              <small>{{ month(t.date) }}</small>
            </span>
            <span class="txt">
              <strong>{{ t.title }}</strong>
              <small>{{ t.subtitle }}</small>
              @if (t.date === today) { <em>Today</em> }
            </span>
          </button>
        }
      </nav>

      <main class="content">
        @switch (active()) {
          @case ('booking') {
            <div class="split">
              <app-chat-panel />
              <app-dashboard-panel />
            </div>
          }
          @case ('hss') { <app-knowledge-agent /> }
          @case ('trends') { <app-trends-prediction /> }
          @case ('flms') { <app-flms-agent /> }
          @case ('extraction') { <app-extraction-agent /> }
          @case ('advisor') { <app-advisor-agent /> }
        }
      </main>
    </div>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100vh; }
    .top { display: flex; align-items: center; justify-content: space-between; padding: 12px 22px; background: #0f172a; color: #fff; }
    .brand { font-weight: 700; font-size: 16px; display: flex; align-items: center; gap: 10px; }
    .logo { background: linear-gradient(135deg, #3b82f6, #8b5cf6); border-radius: 8px; padding: 4px 8px; font-size: 13px; }
    .engine { font-size: 12px; padding: 4px 11px; border-radius: 99px; background: #78350f; color: #fde68a; }
    .engine.live { background: #14532d; color: #bbf7d0; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 22px; font-size: 13px; border-bottom: 1px solid #fecaca; }

    .shell { flex: 1; min-height: 0; display: grid; grid-template-columns: 250px minmax(0, 1fr); }
    .tabs { background: #fff; border-right: 1px solid var(--line); padding: 14px 12px; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; }
    .tabs-title { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); padding: 0 6px 4px; }
    .tab { display: flex; align-items: center; gap: 12px; text-align: left; border: 1px solid var(--line); background: #f8fafc; border-radius: 12px; padding: 10px; cursor: pointer; }
    .tab:hover { background: #f1f5f9; }
    .tab.on { background: var(--brand-soft); border-color: var(--brand); box-shadow: 0 0 0 2px var(--brand-soft-line); }
    .date { flex: none; width: 46px; height: 50px; border-radius: 10px; background: #0f172a; color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.1; }
    .tab.on .date { background: var(--brand); }
    .date b { font-size: 19px; } .date small { font-size: 10.5px; text-transform: uppercase; opacity: .8; }
    .txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .txt strong { font-size: 13px; color: #0f172a; }
    .txt small { font-size: 11.5px; color: var(--muted); }
    .txt em { align-self: flex-start; font-style: normal; font-size: 10px; font-weight: 700; color: #166534; background: #dcfce7; padding: 1px 8px; border-radius: 99px; margin-top: 2px; }

    .content { min-width: 0; min-height: 0; padding: 16px 22px 20px; overflow: hidden; }
    .split { height: 100%; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 16px; }

    @media (max-width: 900px) {
      :host { height: auto; min-height: 100vh; }
      .shell { grid-template-columns: 1fr; }
      .tabs { flex-direction: row; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--line); }
      .tabs-title { display: none; }
      .tab { flex: none; }
      .content { overflow: visible; }
      .split { grid-template-columns: 1fr; }
      app-chat-panel { height: 80vh; }
    }
  `]
})
export class AppComponent implements OnInit {
  state = inject(AppState);
  readonly tabs = DAY_TABS;
  readonly today = new Date().toLocaleDateString('en-CA'); // yyyy-MM-dd in local time

  /** Open today's tab if there is one, otherwise the newest day. */
  readonly active = signal(
    (DAY_TABS.find(t => t.date === this.today) ?? DAY_TABS[DAY_TABS.length - 1]).id
  );

  ngOnInit(): void { this.state.init(); }

  day(iso: string): string { return String(+iso.slice(8, 10)); }
  month(iso: string): string {
    return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { month: 'short' });
  }
}
