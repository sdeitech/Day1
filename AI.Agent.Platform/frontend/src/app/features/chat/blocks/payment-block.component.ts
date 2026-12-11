import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DatePipe } from '@angular/common';
import { PaymentBlockData, UiBlock } from '../../../core/models';
import { toDate } from '../../../core/utils/format';
import { DemoBadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { dataOf } from './block-action';

@Component({
  selector: 'app-payment-block',
  imports: [DatePipe, DemoBadgeComponent, ButtonComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">
      <span>{{ block().title || 'Payment' }}</span>
      @if (d().isDemo) { <app-demo-badge label="Demo payment" /> }
    </div>
    <div class="pay">
      <div>
        <div class="amount">{{ d().amount | money: d().currency }}</div>
        @if (expiresAt(); as exp) { <div class="muted small">Link expires {{ exp | date: 'short' }}</div> }
      </div>
      @if (safeUrl(); as url) {
        <a appButton variant="primary" [href]="url" target="_blank" rel="noopener noreferrer">
          Pay now <span aria-hidden="true">↗</span><span class="sr-only">(opens in a new tab)</span>
        </a>
      } @else {
        <span class="muted small">Payment link unavailable</span>
      }
    </div>
    @if (d().isDemo) {
      <p class="muted small note">This is a simulated payment page. No real money will be charged.</p>
    }
  `,
  styles: `
    .pay { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .amount { font-size: 1.4rem; font-weight: 700; }
    .note { margin-top: 8px; }
  `,
})
export class PaymentBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly d = computed(() => dataOf<PaymentBlockData>(this.block().data));
  protected readonly expiresAt = computed(() => toDate(this.d().expiresAt));
  /** Only http(s) links are rendered. */
  protected readonly safeUrl = computed(() => {
    const url = this.d().paymentUrl;
    if (!url) return null;
    try {
      const parsed = new URL(url, window.location.origin);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
    } catch {
      return null;
    }
  });
}
