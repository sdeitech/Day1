import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toApiError } from '../core/errors/api-error';
import { OrderDto } from '../core/models/api.models';
import { LocalDatePipe } from '../shared/pipes/local-date.pipe';
import { MoneyPipe } from '../shared/pipes/money.pipe';
import { EmptyStateComponent } from '../shared/ui/empty-state.component';
import { ErrorBannerComponent } from '../shared/ui/error-banner.component';
import { LoadingComponent } from '../shared/ui/loading.component';
import { OrdersService } from './orders.service';

@Component({
  selector: 'app-orders-page',
  imports: [RouterLink, LoadingComponent, EmptyStateComponent, ErrorBannerComponent, LocalDatePipe, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page">
      <h1>My orders</h1>
      @if (loading()) {
        <app-loading label="Loading orders..." />
      } @else if (error()) {
        <app-error-banner [message]="error()!" [retryable]="true" (retry)="load()" />
      } @else if (items().length === 0) {
        <app-empty-state title="No orders yet" message="Ask the assistant to order food or products for you.">
          <a routerLink="/chat" class="btn primary">Go to chat</a>
        </app-empty-state>
      } @else {
        <ul class="cards">
          @for (o of items(); track o.id) {
            <li class="card">
              <div class="top">
                <a [routerLink]="['/orders', o.id]"><strong>{{ o.reference }}</strong></a>
                <span class="status" [class.cancelled]="o.status === 'CANCELLED'">{{ o.status }}</span>
              </div>
              <div>{{ o.restaurantName || o.kind }} &middot; {{ o.items.length }} item(s)</div>
              <div class="muted">{{ o.createdAtUtc | localDate }}</div>
              <div class="when">{{ o.total | money: o.currency }}</div>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styleUrl: '../shared/page.scss',
})
export class OrdersPage implements OnInit {
  private readonly api = inject(OrdersService);
  protected readonly items = signal<OrderDto[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list().subscribe({
      next: (l) => {
        this.items.set([...l].sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc)));
        this.loading.set(false);
      },
      error: (e: unknown) => {
        this.error.set(toApiError(e).message);
        this.loading.set(false);
      },
    });
  }
}
