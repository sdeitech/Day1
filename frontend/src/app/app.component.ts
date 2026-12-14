import { Component, OnInit, inject, signal } from '@angular/core';
import { BookingStore } from './booking-store.service';
import { ChatPanelComponent } from './chat-panel.component';
import { ConsultationComponent } from './consultation.component';
import { ShipmentComponent } from './shipment.component';
import { DashboardPanelComponent } from './dashboard-panel.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ChatPanelComponent, DashboardPanelComponent, ConsultationComponent, ShipmentComponent],
  template: `
    <nav class="tabs">
      <button [class.active]="tab() === 'booking'" (click)="tab.set('booking')">💬 Booking Agent</button>
      <button [class.active]="tab() === 'scribe'" (click)="tab.set('scribe')">🩺 Consultation Scribe</button>
      <button [class.active]="tab() === 'ship'" (click)="tab.set('ship')">🚚 Shipment Desk</button>
    </nav>
    @if (store.backendError(); as err) { <div class="banner">⚠ {{ err }}</div> }
    @if (tab() === 'booking') {
      <main class="split">
        <app-chat-panel class="left" />
        <app-dashboard-panel class="right" />
      </main>
    } @else if (tab() === 'scribe') {
      <app-consultation class="scribe" />
    } @else {
      <app-shipment class="scribe" />
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100vh; }
    .tabs { display: flex; gap: 4px; padding: 8px 12px 0; background: #e5e8f2; border-bottom: 1px solid #d5d9e4; }
    .tabs button { border: 0; background: transparent; padding: 9px 18px; font: inherit; font-size: 14px; font-weight: 600; color: #4b5563; border-radius: 10px 10px 0 0; cursor: pointer; }
    .tabs button.active { background: #fff; color: #4338ca; }
    .tabs button:hover:not(.active) { background: #eef0f8; }
    .banner { background: #fef2f2; color: #991b1b; padding: 8px 16px; font-size: 13px; border-bottom: 1px solid #fecaca; }
    .split { flex: 1; display: grid; grid-template-columns: minmax(380px, 1.15fr) minmax(340px, 1fr); min-height: 0; }
    .scribe { flex: 1; min-height: 0; }
    .left { border-right: 1px solid #e8eaf0; min-height: 0; }
    .right { background: #f1f3f9; min-height: 0; }
    @media (max-width: 860px) {
      :host { height: auto; }
      .split { grid-template-columns: 1fr; }
      .left { height: 85vh; border-right: 0; }
    }
  `],
})
export class AppComponent implements OnInit {
  store = inject(BookingStore);
  tab = signal<'booking' | 'scribe' | 'ship'>('booking');
  ngOnInit(): void { this.store.init(); }
}
