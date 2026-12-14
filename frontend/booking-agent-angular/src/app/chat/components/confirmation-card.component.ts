import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, input, output, signal } from '@angular/core';
import { ConfirmationPayload } from '../../core/models/api.models';
import { LocalDatePipe } from '../../shared/pipes/local-date.pipe';
import { MoneyPipe } from '../../shared/pipes/money.pipe';
import { summarizeDetails } from '../details.util';

@Component({
  selector: 'app-confirmation-card',
  imports: [MoneyPipe, LocalDatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card" aria-label="Confirmation required">
      <h3>Please confirm</h3>
      <p class="summary">{{ payload().summary }}</p>

      @if (view().rows.length) {
        <dl class="rows">
          @for (r of view().rows; track r.label) {
            <dt>{{ r.label }}</dt>
            <dd>{{ r.isDate ? (r.value | localDate) : r.value }}</dd>
          }
        </dl>
      }
      @if (view().lines.length) {
        <table class="lines">
          <caption class="sr-only">Order items</caption>
          <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col" class="num">Price</th></tr></thead>
          <tbody>
            @for (l of view().lines; track $index) {
              <tr>
                <td>{{ l.name }}@if (l.options) {<span class="opt"> ({{ l.options }})</span>}</td>
                <td>{{ l.quantity ?? '' }}</td>
                <td class="num">{{ l.total === null ? '' : (l.total | money: view().currency) }}</td>
              </tr>
            }
          </tbody>
        </table>
      }
      @if (view().totals.length) {
        <dl class="totals">
          @for (t of view().totals; track t.key) {
            <dt [class.strong]="t.strong">{{ t.label }}</dt>
            <dd [class.strong]="t.strong">{{ t.value | money: view().currency }}</dd>
          }
        </dl>
      }

      @if (state() === 'expired') {
        <p class="expired" role="status">This confirmation has expired. Please ask again to restart the request.</p>
      } @else if (state() === 'used') {
        <p class="hint">You already responded to this request.</p>
      } @else if (state() === 'inactive') {
        <p class="hint">This request is no longer pending.</p>
      } @else {
        <p class="hint" [attr.aria-label]="'Expires in ' + remainingText()">Expires in <strong>{{ remainingText() }}</strong></p>
      }

      <div class="actions">
        <button type="button" class="btn primary" [disabled]="state() !== 'open' || busy()" (click)="respond.emit(true)">Confirm</button>
        <button type="button" class="btn" [disabled]="state() !== 'open' || busy()" (click)="respond.emit(false)">Cancel</button>
      </div>
    </section>
  `,
  styles: `
    .card { margin-top: 8px; border: 1px solid var(--primary); border-radius: 10px; padding: 12px; background: var(--surface); }
    h3 { margin: 0 0 4px; font-size: 1rem; }
    .summary { margin: 0 0 8px; font-weight: 600; }
    dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin: 8px 0; }
    dt { color: var(--muted); }
    dd { margin: 0; text-align: right; }
    .rows dd { text-align: left; }
    .strong { font-weight: 700; color: var(--text); }
    .lines { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 0.92rem; }
    .lines th, .lines td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--border); }
    .num { text-align: right !important; }
    .opt, .hint { color: var(--muted); font-size: 0.85rem; }
    .expired { color: var(--danger-text); font-weight: 600; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
  `,
})
export class ConfirmationCardComponent implements OnInit, OnDestroy {
  readonly payload = input.required<ConfirmationPayload>();
  /** Latest message in the conversation and not yet answered. */
  readonly active = input(false);
  readonly resolved = input(false);
  readonly busy = input(false);
  readonly respond = output<boolean>();

  private readonly now = signal(Date.now());
  private timer: ReturnType<typeof setInterval> | null = null;

  protected readonly view = computed(() => summarizeDetails(this.payload().details));
  private readonly remainingMs = computed(() => Date.parse(this.payload().expiresAtUtc) - this.now());
  protected readonly state = computed<'open' | 'used' | 'expired' | 'inactive'>(() => {
    if (this.resolved()) return 'used';
    if (this.remainingMs() <= 0) return 'expired';
    if (!this.active()) return 'inactive';
    return 'open';
  });
  protected readonly remainingText = computed(() => {
    const s = Math.max(0, Math.floor(this.remainingMs() / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  ngOnInit(): void {
    if (this.remainingMs() > 0) {
      this.timer = setInterval(() => {
        this.now.set(Date.now());
        if (this.remainingMs() <= 0) this.stop();
      }, 1000);
    }
  }
  ngOnDestroy(): void {
    this.stop();
  }
  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
