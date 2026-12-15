import { Component, inject } from '@angular/core';
import { DatePipe, JsonPipe } from '@angular/common';
import { AppState } from './app-state.service';
import { Booking } from './models';

@Component({
  selector: 'app-dashboard-panel',
  standalone: true,
  imports: [DatePipe, JsonPipe],
  template: `
    <div class="wrap">
      <!-- Schema inspector -->
      <section class="card">
        <h2>Schema Inspector
          <span class="count">{{ state.filledCount() }} / {{ state.fieldProgress().length }} fields</span>
        </h2>
        <p class="sub">Required fields for <b>{{ state.activeDomain()?.name }}</b> - watch the agent fill them in.</p>
        <div class="bar"><div [style.width.%]="pct()"></div></div>
        <ul class="fields">
          @for (x of state.fieldProgress(); track x.field.key) {
            <li [class.done]="x.value !== null">
              <span class="dot">{{ x.value !== null ? '✓' : '' }}</span>
              <div class="fbody">
                <div class="fname">{{ x.field.label }} <code>{{ x.field.key }}</code> <em>{{ x.field.type }}</em></div>
                <div class="fval">{{ x.value ?? 'waiting...' }}</div>
              </div>
            </li>
          }
        </ul>
      </section>

      <!-- Live bookings -->
      <section class="card grow">
        <h2>Live Bookings <span class="count">{{ state.bookings().length }}</span>
          <span class="live" [class.off]="!state.apiOnline()">{{ state.apiOnline() ? 'live' : 'offline' }}</span>
        </h2>
        @if (state.bookings().length === 0) {
          <p class="empty">No bookings yet. Chat with the assistant and confirm a booking - it will appear here instantly.</p>
        }
        @for (b of state.bookings(); track b.id) {
          <article class="booking" [class.flash]="state.highlighted().has(b.id)" [class.cancelled]="b.status === 'Cancelled'">
            <div class="top">
              <strong>{{ b.reference }}</strong>
              <span class="badge" [class.bad]="b.status === 'Cancelled'">{{ b.status }}</span>
              <span class="cat">{{ b.category }}</span>
            </div>
            <div class="biz">{{ b.domainName }}</div>
            <div class="when">{{ b.customerName }} &middot; {{ when(b) }}</div>
            <div class="det">
              @for (e of entries(b); track e[0]) {
                <span><i>{{ e[0] }}</i> {{ e[1] }}</span>
              }
            </div>
          </article>
        }
      </section>

      <!-- Tool activity -->
      <section class="card">
        <details>
          <summary>Tool activity <span class="count">{{ state.toolLog().length }}</span></summary>
          @if (state.toolLog().length === 0) { <p class="empty">Tool calls made by the agent will be listed here.</p> }
          @for (t of state.toolLog(); track $index) {
            <details class="tool">
              <summary><code>{{ t.name }}</code> <small>{{ t.at | date: 'mediumTime' }}</small></summary>
              <pre>args: {{ t.arguments | json }}</pre>
              <pre>result: {{ t.result | json }}</pre>
            </details>
          }
        </details>
      </section>
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; }
    .wrap { height: 100%; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; padding-right: 2px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 16px; }
    .grow { flex: 1 0 auto; }
    h2 { font-size: 15px; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
    .count { font-size: 11px; font-weight: 600; color: var(--brand-dark); background: var(--brand-soft); border-radius: 999px; padding: 2px 9px; }
    .live { margin-left: auto; font-size: 11px; color: #15803d; display: inline-flex; align-items: center; gap: 5px; }
    .live::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: #22c55e; animation: pulse 1.6s infinite; }
    .live.off { color: #b91c1c; } .live.off::before { background: #ef4444; animation: none; }
    @keyframes pulse { 50% { opacity: .3; } }
    .sub { margin: 0 0 10px; font-size: 12.5px; color: var(--muted); }
    .bar { height: 6px; background: #e2e8f0; border-radius: 99px; overflow: hidden; margin-bottom: 10px; }
    .bar div { height: 100%; background: linear-gradient(90deg, #3b82f6, #22c55e); transition: width .4s; }
    .fields { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
    .fields li { display: flex; gap: 10px; padding: 8px 10px; border: 1px dashed var(--line); border-radius: 9px; background: #f8fafc; }
    .fields li.done { border-style: solid; border-color: #bbf7d0; background: #f0fdf4; }
    .dot { flex: none; width: 20px; height: 20px; border-radius: 50%; border: 2px solid #cbd5e1; display: grid; place-items: center; font-size: 12px; color: #fff; }
    .done .dot { background: #22c55e; border-color: #22c55e; }
    .fname { font-size: 12.5px; font-weight: 600; }
    .fname code { font-weight: 400; color: var(--muted); font-size: 11px; margin-left: 4px; }
    .fname em { font-style: normal; font-size: 10px; color: #7c3aed; background: #f3e8ff; padding: 1px 6px; border-radius: 99px; margin-left: 4px; }
    .fval { font-size: 13px; color: #334155; word-break: break-word; }
    li:not(.done) .fval { color: #94a3b8; font-style: italic; }
    .empty { color: var(--muted); font-size: 13px; margin: 8px 0 0; }
    .booking { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-top: 10px; transition: background .6s, box-shadow .6s; }
    .booking.flash { background: #fefce8; box-shadow: 0 0 0 3px #fde68a; animation: pop .45s; }
    @keyframes pop { from { transform: scale(.97); opacity: 0; } to { transform: none; opacity: 1; } }
    .booking.cancelled { opacity: .6; }
    .booking.cancelled strong { text-decoration: line-through; }
    .top { display: flex; align-items: center; gap: 8px; }
    .top strong { font-size: 15px; letter-spacing: .02em; }
    .badge { font-size: 10.5px; font-weight: 700; text-transform: uppercase; background: #dcfce7; color: #166534; padding: 2px 8px; border-radius: 99px; }
    .badge.bad { background: #fee2e2; color: #991b1b; }
    .cat { margin-left: auto; font-size: 11px; color: var(--muted); }
    .biz { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .when { font-size: 13.5px; margin-top: 4px; }
    .det { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .det span { font-size: 11.5px; background: #f1f5f9; border-radius: 6px; padding: 3px 8px; }
    .det i { font-style: normal; color: var(--muted); margin-right: 4px; }
    details > summary { cursor: pointer; font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 8px; }
    .tool { margin-top: 8px; border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; }
    .tool summary { font-weight: 500; font-size: 12.5px; }
    .tool small { color: var(--muted); margin-left: auto; }
    pre { margin: 6px 0 0; font-size: 11px; background: #0f172a; color: #e2e8f0; padding: 8px; border-radius: 6px; max-height: 180px; overflow: auto; white-space: pre-wrap; word-break: break-word; }
  `]
})
export class DashboardPanelComponent {
  state = inject(AppState);

  pct(): number {
    const total = this.state.fieldProgress().length;
    return total ? (this.state.filledCount() / total) * 100 : 0;
  }

  entries(b: Booking): [string, unknown][] {
    return Object.entries(b.details ?? {});
  }

  when(b: Booking): string {
    const d = new Date(b.scheduledDateTime);
    const dateOnly = d.getHours() === 0 && d.getMinutes() === 0;
    return d.toLocaleString(undefined, dateOnly
      ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
      : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
}
