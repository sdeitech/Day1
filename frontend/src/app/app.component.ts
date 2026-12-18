import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { BookingStore } from './booking-store.service';
import { ChatPanelComponent } from './chat-panel.component';
import { ConsultationComponent } from './consultation.component';
import { DashboardPanelComponent } from './dashboard-panel.component';
import { KnowledgeAgentComponent } from './knowledge-agent.component';
import { TrendsComponent } from './trends.component';
import { FlmsComponent } from './flms.component';
import { ShipmentComponent } from './shipment.component';

type TabId = 'booking' | 'scribe' | 'ship' | 'rag' | 'trends' | 'flms';

interface Tab { id: TabId; label: string; }
interface Day { n: number; date: string; title: string; summary: string; tabs: Tab[]; }

/** One entry per working day. Add a new object here each day - the newest date is shown on top. */
const DAYS: Day[] = [
  {
    n: 1, date: '2026-12-11', title: 'Universal Booking Agent',
    summary: 'Chat agent that books clinic and florist appointments with tool calling.',
    tabs: [{ id: 'booking', label: '💬 Booking Agent' }],
  },
  {
    n: 2, date: '2026-12-12', title: 'Extraction agents',
    summary: 'Turn conversations into structured data: clinical notes and shipment bookings.',
    tabs: [{ id: 'scribe', label: '🩺 Consultation Scribe' }, { id: 'ship', label: '🚚 Shipment Desk' }],
  },
  {
    n: 3, date: '2026-12-15', title: 'Knowledge Intelligence Agent',
    summary: 'RAG + LLM over many documents: citations, access control and "not available" instead of guessing.',
    tabs: [{ id: 'rag', label: '🧠 Knowledge Agent' }],
  },
  {
    n: 4, date: '2026-12-16', title: 'Trends & prediction',
    summary: 'HSS: flag patients at risk tomorrow. ESS: forecast flower demand. Baselines, models and honest metrics.',
    tabs: [{ id: 'trends', label: '📈 Trends & Prediction' }],
  },
  {
    n: 5, date: '2026-12-18', title: 'FLMS forecasting agent',
    summary: 'Project end date and final cost: PM forecast vs AI forecast, risks in days and dollars, one database per client.',
    tabs: [{ id: 'flms', label: '🏗️ FLMS Forecast' }],
  },
];

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ChatPanelComponent, DashboardPanelComponent, ConsultationComponent, ShipmentComponent, KnowledgeAgentComponent, TrendsComponent, FlmsComponent, DatePipe],
  template: `
    <aside class="days">
      <div class="brand">✦ Daily work</div>
      @for (d of days(); track d.date) {
        <button class="day" [class.active]="d.date === dayDate()" (click)="selectDay(d)">
          <span class="when">
            <b>{{ asDate(d.date) | date: 'd MMM' }}</b>
            <small>{{ asDate(d.date) | date: 'EEE, y' }}</small>
            @if ($first) { <em>latest</em> }
          </span>
          <span class="what">Day {{ d.n }} · {{ d.title }}</span>
          <span class="sum">{{ d.summary }}</span>
        </button>
      }
    </aside>

    <div class="content">
      <nav class="tabs">
        @for (t of activeDay().tabs; track t.id) {
          <button [class.active]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}</button>
        }
      </nav>
      @if (store.backendError(); as err) { <div class="banner">⚠ {{ err }}</div> }
      @switch (tab()) {
        @case ('booking') {
          <main class="split">
            <app-chat-panel class="left" />
            <app-dashboard-panel class="right" />
          </main>
        }
        @case ('scribe') { <app-consultation class="scribe" /> }
        @case ('ship') { <app-shipment class="scribe" /> }
        @case ('rag') { <app-knowledge-agent class="scribe" /> }
        @case ('trends') { <app-trends class="scribe" /> }
        @case ('flms') { <app-flms class="scribe" /> }
      }
    </div>
  `,
  styles: [`
    :host { display: flex; height: 100vh; }
    .days { width: 250px; flex: none; background: #1f2340; color: #e5e7f5; padding: 14px 10px; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
    .brand { font-weight: 700; font-size: 15px; padding: 6px 8px 10px; letter-spacing: .02em; }
    .day { text-align: left; border: 1px solid transparent; background: rgba(255,255,255,.05); color: inherit; border-radius: 12px; padding: 10px 12px; cursor: pointer; display: flex; flex-direction: column; gap: 3px; font: inherit; }
    .day:hover { background: rgba(255,255,255,.1); }
    .day.active { background: #4f46e5; border-color: #818cf8; }
    .when { display: flex; align-items: baseline; gap: 8px; } .when b { font-size: 16px; } .when small { opacity: .7; font-size: 12px; }
    .when em { margin-left: auto; font-style: normal; font-size: 10.5px; font-weight: 700; text-transform: uppercase; background: #22c55e; color: #052e16; padding: 1px 8px; border-radius: 99px; }
    .what { font-size: 13px; font-weight: 600; } .sum { font-size: 11.5px; opacity: .7; line-height: 1.35; }
    .content { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .tabs { display: flex; gap: 4px; padding: 8px 12px 0; background: #e5e8f2; border-bottom: 1px solid #d5d9e4; min-height: 46px; align-items: flex-end; }
    .tabs button { border: 0; background: transparent; padding: 9px 18px; font: inherit; font-size: 14px; font-weight: 600; color: #4b5563; border-radius: 10px 10px 0 0; cursor: pointer; }
    .tabs button.active { background: #fff; color: #4338ca; }
    .tabs button:hover:not(.active) { background: #eef0f8; }
    .banner { background: #fef2f2; color: #991b1b; padding: 8px 16px; font-size: 13px; border-bottom: 1px solid #fecaca; }
    .split { flex: 1; display: grid; grid-template-columns: minmax(380px, 1.15fr) minmax(340px, 1fr); min-height: 0; }
    .scribe { flex: 1; min-height: 0; }
    .left { border-right: 1px solid #e8eaf0; min-height: 0; }
    .right { background: #f1f3f9; min-height: 0; }
    @media (max-width: 860px) {
      :host { flex-direction: column; height: auto; }
      .days { width: auto; flex-direction: row; overflow-x: auto; } .sum { display: none; } .day { min-width: 190px; }
      .split { grid-template-columns: 1fr; }
      .left { height: 85vh; border-right: 0; }
    }
  `],
})
export class AppComponent implements OnInit {
  store = inject(BookingStore);

  /** newest day first; n = day number counted from the first day */
  days = computed(() =>
    [...DAYS].sort((a, b) => a.date.localeCompare(b.date)).reverse());

  dayDate = signal<string>(DAYS.map(d => d.date).sort().reverse()[0]);   // start on the latest day
  activeDay = computed(() => this.days().find(d => d.date === this.dayDate()) ?? this.days()[0]);
  tab = signal<TabId>(this.activeDay().tabs[0].id);

  ngOnInit(): void { this.store.init(); }

  selectDay(d: Day): void {
    this.dayDate.set(d.date);
    this.tab.set(d.tabs[0].id);
  }

  /** parse yyyy-MM-dd as a local date (avoids timezone shifting the day) */
  asDate(s: string): Date {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
}
