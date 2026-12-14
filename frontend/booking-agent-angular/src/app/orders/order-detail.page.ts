import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../core/errors/api-error';
import { OrderDto } from '../core/models/api.models';
import { ConfirmService } from '../shared/confirm/confirm.service';
import { LocalDatePipe } from '../shared/pipes/local-date.pipe';
import { MoneyPipe } from '../shared/pipes/money.pipe';
import { ToastService } from '../shared/toast/toast.service';
import { ErrorBannerComponent } from '../shared/ui/error-banner.component';
import { LoadingComponent } from '../shared/ui/loading.component';
import { OrderTimelineComponent } from '../shared/ui/order-timeline.component';
import { OrdersService } from './orders.service';

@Component({
  selector: 'app-order-detail-page',
  imports: [RouterLink, LoadingComponent, ErrorBannerComponent, OrderTimelineComponent, LocalDatePipe, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <a routerLink="/orders">&larr; All orders</a>
      @if (order(); as o) {
        <h1>Order {{ o.reference }}</h1>
        <p class="muted">
          {{ o.restaurantName || o.kind }} &middot; placed {{ o.createdAtUtc | localDate }} &middot; {{ o.fulfillment }}
          @if (o.deliveryAddress) { to {{ o.deliveryAddress }} }
        </p>
        <section class="panel" aria-label="Tracking">
          <h2>Tracking</h2>
          <app-order-timeline [status]="o.status" />
          @if (o.estimatedReadyUtc && o.status !== 'CANCELLED' && o.status !== 'DELIVERED') {
            <p>Estimated ready: <strong>{{ o.estimatedReadyUtc | localDate }}</strong></p>
          }
        </section>
        <section class="panel" aria-label="Items" style="margin-top: 12px">
          <h2>Items</h2>
          <table class="lines">
            <caption class="sr-only">Order items</caption>
            <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col" class="num">Total</th></tr></thead>
            <tbody>
              @for (l of o.items; track $index) {
                <tr>
                  <td>{{ l.name }}@if (l.optionsText) {<span class="muted"> ({{ l.optionsText }})</span>}</td>
                  <td>{{ l.quantity }}</td>
                  <td class="num">{{ l.lineTotal | money: o.currency }}</td>
                </tr>
              }
            </tbody>
          </table>
          <dl class="totals">
            <dt>Subtotal</dt><dd>{{ o.subtotal | money: o.currency }}</dd>
            @if (o.discount) { <dt>Discount</dt><dd>-{{ o.discount | money: o.currency }}</dd> }
            <dt>Delivery</dt><dd>{{ o.deliveryFee | money: o.currency }}</dd>
            <dt>Tax</dt><dd>{{ o.tax | money: o.currency }}</dd>
            <dt class="strong">Total</dt><dd class="strong">{{ o.total | money: o.currency }}</dd>
          </dl>
          <p class="muted">Payment: {{ o.paymentMethod }} ({{ o.paymentStatus }})</p>
        </section>
        @if (cancellable()) {
          <div class="actions">
            <button type="button" class="btn danger" [disabled]="cancelling()" (click)="cancel(o)">Cancel order</button>
          </div>
        }
      } @else if (loading()) {
        <app-loading />
      } @else if (error()) {
        <app-error-banner [message]="error()!" [retryable]="true" (retry)="load()" />
      }
    </div>
  `,
  styleUrl: '../shared/page.scss',
})
export class OrderDetailPage implements OnInit {
  readonly id = input.required<string>();
  private readonly api = inject(OrdersService);
  private readonly confirm = inject(ConfirmService);
  private readonly toast = inject(ToastService);

  protected readonly order = signal<OrderDto | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly cancelling = signal(false);
  protected readonly cancellable = computed(() => {
    const s = this.order()?.status;
    return s === 'PENDING' || s === 'CONFIRMED';
  });

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.get(this.id()).subscribe({
      next: (o) => {
        this.order.set(o);
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toApiError(e).message);
        this.loading.set(false);
      },
    });
  }

  protected async cancel(o: OrderDto): Promise<void> {
    const ok = await this.confirm.confirm({
      title: 'Cancel this order?',
      message: `Order ${o.reference} will be cancelled. This cannot be undone.`,
      confirmText: 'Cancel order',
      cancelText: 'Keep order',
      danger: true,
    });
    if (!ok) return;
    this.cancelling.set(true);
    this.api.cancel(o.id).subscribe({
      next: (u) => {
        this.order.set(u);
        this.cancelling.set(false);
        this.toast.success(`Order ${u.reference} cancelled.`);
      },
      error: (e: unknown) => {
        this.cancelling.set(false);
        this.toast.error(toApiError(e).message);
      },
    });
  }
}
