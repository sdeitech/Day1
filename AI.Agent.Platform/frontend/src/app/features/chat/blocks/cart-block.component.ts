import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CartBlockData, CartLine, UiBlock } from '../../../core/models';
import { MoneyPipe } from '../../../shared/pipes/money.pipe';
import { dataOf } from './block-action';

@Component({
  selector: 'app-cart-block',
  imports: [MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block' },
  template: `
    <div class="block-title">{{ block().title || 'Your cart' }}</div>
    @if (lines().length) {
      <table>
        <caption class="sr-only">Cart items</caption>
        <thead>
          <tr><th scope="col">Item</th><th scope="col" class="num">Qty</th><th scope="col" class="num">Price</th><th scope="col" class="num">Total</th></tr>
        </thead>
        <tbody>
          @for (l of lines(); track l.variantId) {
            <tr>
              <td>{{ l.name }}</td>
              <td class="num">{{ l.quantity }}</td>
              <td class="num">{{ l.unitPrice | money: cur() }}</td>
              <td class="num">{{ l.lineTotal | money: cur() }}</td>
            </tr>
          }
        </tbody>
      </table>
      <dl class="totals">
        <dt>Subtotal</dt><dd>{{ d().subtotal | money: cur() }}</dd>
        @if (d().discount) { <dt>Discount</dt><dd class="discount">−{{ abs(d().discount) | money: cur() }}</dd> }
        <dt>Tax</dt><dd>{{ d().tax | money: cur() }}</dd>
        <dt>Delivery</dt><dd>{{ d().deliveryFee ? (d().deliveryFee | money: cur()) : 'Free' }}</dd>
        <dt class="total">Total</dt><dd class="total">{{ d().total | money: cur() }}</dd>
      </dl>
    } @else {
      <p class="muted small">Your cart is empty.</p>
    }
  `,
  styles: `
    table { width: 100%; border-collapse: collapse; font-size: 0.85rem; }
    th { text-align: left; font-size: 0.72rem; color: var(--color-text-muted); font-weight: 600; padding: 4px 0; border-bottom: 1px solid var(--color-border); }
    td { padding: 6px 0; border-bottom: 1px dashed var(--color-border); }
    .num { text-align: right; padding-left: 10px; white-space: nowrap; }
    .totals { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; margin: 10px 0 0; font-size: 0.85rem; }
    dt { color: var(--color-text-muted); }
    dd { margin: 0; text-align: right; }
    .discount { color: var(--color-success); }
    .total { font-weight: 700; color: var(--color-text); font-size: 0.95rem; border-top: 1px solid var(--color-border); padding-top: 6px; }
  `,
})
export class CartBlockComponent {
  readonly block = input.required<UiBlock>();
  protected readonly d = computed(() => dataOf<CartBlockData>(this.block().data));
  protected readonly lines = computed<CartLine[]>(() => (Array.isArray(this.d().items) ? (this.d().items as CartLine[]) : []));
  protected readonly cur = computed(() => this.d().currency ?? 'USD');
  protected abs(v: number | undefined): number {
    return Math.abs(v ?? 0);
  }
}
