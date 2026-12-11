import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TransactionBlockData, UiBlock } from '../../../core/models';
import { entries } from '../../../core/utils/format';
import { DemoBadgeComponent, StatusBadgeComponent } from '../../../shared/components/badge.component';
import { dataOf } from './block-action';

@Component({
  selector: 'app-transaction-block',
  imports: [StatusBadgeComponent, DemoBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block', '[class.demo]': 'd().isDemo' },
  template: `
    @if (d().isDemo) {
      <div class="watermark" aria-hidden="true">DEMO</div>
    }
    <div class="block-title">
      <span>{{ block().title || 'Transaction' }}</span>
      <span class="row">
        @if (d().isDemo) { <app-demo-badge label="Demo – no real booking/order" /> }
        <app-status-badge [status]="d().status" />
      </span>
    </div>
    <div class="ref">
      <span class="muted small">Reference</span>
      <strong class="mono">{{ d().reference || '—' }}</strong>
      @if (d().kind) { <span class="muted small">{{ d().kind }}</span> }
    </div>
    @if (rows().length) {
      <table class="kv-table">
        <caption class="sr-only">Transaction details</caption>
        <tbody>
          @for (r of rows(); track r.key) {
            <tr><th scope="row">{{ r.key }}</th><td>{{ r.value }}</td></tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: `
    :host { position: relative; overflow: hidden; border-left: 4px solid var(--color-success); }
    :host(.demo) { border-left-color: #fb923c; }
    .watermark {
      position: absolute; right: -10px; top: 50%; transform: translateY(-50%) rotate(-18deg);
      font-size: 4.5rem; font-weight: 900; letter-spacing: 0.1em; color: rgba(251, 146, 60, 0.14);
      pointer-events: none; user-select: none;
    }
    .ref { display: flex; flex-direction: column; margin-bottom: 8px; position: relative; }
    .ref strong { font-size: 1.05rem; }
    table { position: relative; }
  `,
})
export class TransactionBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly d = computed(() => dataOf<TransactionBlockData>(this.block().data));
  protected readonly rows = computed(() => entries(this.d().details as Record<string, unknown> | undefined));
}
