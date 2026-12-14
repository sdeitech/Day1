import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { OrderStatus } from '../../core/models/api.models';

const FLOW: { status: OrderStatus; label: string }[] = [
  { status: 'PENDING', label: 'Order placed' },
  { status: 'CONFIRMED', label: 'Confirmed' },
  { status: 'PREPARING', label: 'Preparing' },
  { status: 'OUTFORDELIVERY', label: 'Out for delivery / ready' },
  { status: 'DELIVERED', label: 'Delivered' },
];

@Component({
  selector: 'app-order-timeline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (status() === 'CANCELLED') {
      <p class="cancelled" role="status">This order was cancelled.</p>
    } @else {
      <ol class="timeline" aria-label="Order progress">
        @for (s of steps(); track s.status) {
          <li [class.done]="s.done" [class.current]="s.current" [attr.aria-current]="s.current ? 'step' : null">
            <span class="dot" aria-hidden="true"></span>
            <span>{{ s.label }}@if (s.current) {<span class="sr-only"> (current step)</span>}</span>
          </li>
        }
      </ol>
    }
  `,
  styles: `
    .timeline { list-style: none; margin: 0; padding: 0 0 0 10px; border-left: 2px solid var(--border); }
    li { position: relative; padding: 4px 0 12px 18px; color: var(--muted); }
    .dot { position: absolute; left: -7px; top: 8px; width: 12px; height: 12px; border-radius: 50%; background: var(--surface); border: 2px solid var(--border); }
    li.done { color: var(--text); }
    li.done .dot { background: var(--primary); border-color: var(--primary); }
    li.current { font-weight: 600; }
    li.current .dot { box-shadow: 0 0 0 4px var(--primary-soft); }
    .cancelled { color: var(--danger-text); font-weight: 600; }
  `,
})
export class OrderTimelineComponent {
  readonly status = input.required<OrderStatus>();
  protected readonly steps = computed(() => {
    const idx = FLOW.findIndex((f) => f.status === this.status());
    return FLOW.map((f, i) => ({ ...f, done: i <= idx, current: i === idx }));
  });
}
