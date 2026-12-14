import { DatePipe, KeyValuePipe, NgClass } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { BookingStore } from './booking-store.service';

@Component({
  selector: 'app-dashboard-panel',
  standalone: true,
  imports: [DatePipe, KeyValuePipe, NgClass],
  template: `
    <section class="card">
      <div class="card-head">
        <h2>Schema inspector</h2>
        <span class="pill">{{ filled() }}/{{ fields().length }} fields</span>
      </div>
      <p class="sub">{{ store.activeDomain()?.name }} needs these before confirming a booking:</p>
      <div class="bar"><div [style.width.%]="progress()"></div></div>
      <ul class="fields">
        @for (f of fields(); track f.key) {
          <li [class.done]="value(f.key)">
            <span class="dot">{{ value(f.key) ? '✓' : '○' }}</span>
            <div>
              <div class="lbl">{{ f.label }} <code>{{ f.key }}</code></div>
              <div class="val">{{ value(f.key) || f.description }}</div>
            </div>
          </li>
        }
      </ul>
    </section>

    <section class="card grow">
      <div class="card-head">
        <h2>Live bookings</h2>
        <span class="pill live"><i></i> {{ store.bookings().length }} total · live</span>
      </div>
      @if (!store.bookings().length) {
        <div class="empty">No bookings yet. Chat with the agent and confirm a booking — it will appear here instantly.</div>
      }
      <div class="list">
        @for (b of store.bookings(); track b.reference) {
          <article class="booking" [class.flash]="store.highlighted().has(b.reference)" [class.cancelled]="b.status === 'Cancelled'">
            <div class="top">
              <b class="ref">{{ b.reference }}</b>
              <span class="status" [ngClass]="b.status">{{ b.status }}</span>
            </div>
            <div class="who">{{ b.customerName }} <span class="biz">· {{ b.domainName }}</span></div>
            <div class="when">📅 {{ b.scheduledDateTime | date: 'EEE, d MMM y, h:mm a' }}</div>
            <dl>
              @for (d of b.details | keyvalue; track d.key) {
                <dt>{{ d.key }}</dt><dd>{{ d.value }}</dd>
              }
            </dl>
          </article>
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 14px; padding: 16px; height: 100%; overflow-y: auto; box-sizing: border-box; }
    .card { background: #fff; border: 1px solid #e8eaf0; border-radius: 16px; padding: 14px 16px; }
    .card.grow { flex: 1; min-height: 200px; }
    .card-head { display: flex; justify-content: space-between; align-items: center; }
    h2 { font-size: 14px; margin: 0; text-transform: uppercase; letter-spacing: .06em; color: #4b5563; }
    .sub { font-size: 12.5px; color: #6b7280; margin: 6px 0 10px; }
    .pill { font-size: 12px; background: #eef2ff; color: #4338ca; border-radius: 999px; padding: 3px 10px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
    .pill.live { background: #ecfdf5; color: #047857; }
    .pill i { width: 7px; height: 7px; background: #10b981; border-radius: 50%; animation: pulse 1.6s infinite; }
    @keyframes pulse { 50% { opacity: .3; } }
    .bar { height: 6px; background: #eef0f6; border-radius: 99px; overflow: hidden; margin-bottom: 8px; }
    .bar div { height: 100%; background: linear-gradient(90deg,#6366f1,#10b981); transition: width .4s; }
    .fields { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .fields li { display: flex; gap: 10px; padding: 8px 10px; border-radius: 10px; background: #f7f8fc; border: 1px dashed #d5d9e4; transition: all .3s; }
    .fields li.done { background: #ecfdf5; border: 1px solid #a7f3d0; }
    .dot { color: #9ca3af; font-weight: 700; } .done .dot { color: #059669; }
    .lbl { font-size: 12.5px; font-weight: 600; } .lbl code { font-weight: 400; color: #6b7280; font-size: 11px; margin-left: 4px; }
    .val { font-size: 13px; color: #6b7280; word-break: break-word; } .done .val { color: #065f46; font-weight: 500; }
    .empty { color: #6b7280; font-size: 13px; padding: 14px 4px; }
    .list { display: grid; gap: 10px; margin-top: 10px; }
    .booking { border: 1px solid #e8eaf0; border-radius: 12px; padding: 10px 12px; background: #fff; transition: background .6s, box-shadow .6s; }
    .booking.flash { background: #fefce8; box-shadow: 0 0 0 3px rgba(250,204,21,.45); animation: pop .5s; }
    .booking.cancelled { opacity: .6; }
    @keyframes pop { from { transform: scale(.97); } to { transform: scale(1); } }
    .top { display: flex; justify-content: space-between; align-items: center; }
    .ref { font-size: 15px; color: #312e81; }
    .status { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 99px; }
    .Confirmed { background: #dcfce7; color: #166534; } .Modified { background: #fef3c7; color: #92400e; } .Cancelled { background: #fee2e2; color: #991b1b; }
    .who { font-weight: 600; font-size: 13.5px; margin-top: 4px; } .biz { color: #6b7280; font-weight: 400; }
    .when { font-size: 13px; color: #374151; margin: 2px 0 6px; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 0; font-size: 12px; }
    dt { color: #6b7280; } dd { margin: 0; word-break: break-word; }
  `],
})
export class DashboardPanelComponent {
  store = inject(BookingStore);
  fields = computed(() => this.store.activeDomain()?.requiredFields ?? []);
  filled = computed(() => this.fields().filter(f => this.value(f.key)).length);
  progress = computed(() => (this.fields().length ? (this.filled() / this.fields().length) * 100 : 0));

  value(key: string): string | undefined {
    return this.store.activeChat()?.collected[key];
  }
}
