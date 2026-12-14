import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import {
  ConfirmationPayload,
  OptionsPayload,
  UiOptionItem,
  UiPayload,
} from '../../core/models/api.models';
import { MoneyPipe } from '../../shared/pipes/money.pipe';
import { OrderTimelineComponent } from '../../shared/ui/order-timeline.component';
import { ConfirmationCardComponent } from './confirmation-card.component';
import { OptionsCardComponent } from './options-card.component';

/** Renders any UiPayload variant. */
@Component({
  selector: 'app-ui-payload',
  imports: [OptionsCardComponent, ConfirmationCardComponent, OrderTimelineComponent, MoneyPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (ui().type) {
      @case ('options') {
        <app-options-card
          [payload]="asOptions()"
          [active]="active()"
          (select)="select.emit($event)"
          (add)="add.emit($event)"
        />
      }
      @case ('confirmation') {
        <app-confirmation-card
          [payload]="asConfirmation()"
          [active]="active()"
          [resolved]="resolvedActions().has(asConfirmation().actionId)"
          [busy]="busy()"
          (respond)="respond.emit({ actionId: asConfirmation().actionId, approved: $event })"
        />
      }
      @case ('result') {
        @if (ui(); as r) {
          @if (r.type === 'result') {
            <section class="card result" aria-label="Result">
              <div class="kind">{{ r.kind === 'CANCELLATION' ? 'Cancelled' : 'Confirmed' }}</div>
              <div class="ref">Reference: <strong>{{ r.reference }}</strong></div>
              <p>{{ r.message }}</p>
            </section>
          }
        }
      }
      @case ('order-tracking') {
        @if (ui(); as o) {
          @if (o.type === 'order-tracking') {
            <section class="card" aria-label="Order tracking">
              <div class="ref">Order <strong>{{ o.order.reference }}</strong>
                @if (o.order.restaurantName) { from {{ o.order.restaurantName }} }
              </div>
              <app-order-timeline [status]="o.order.status" />
              <div class="total">Total: <strong>{{ o.order.total | money: o.order.currency }}</strong></div>
            </section>
          }
        }
      }
      @case ('emergency') {
        @if (ui(); as e) {
          @if (e.type === 'emergency') {
            <div class="emergency" role="alert">
              <strong>Emergency</strong>
              <p>{{ e.message }}</p>
              <p>If you or someone else is in danger, call your local emergency number immediately.</p>
            </div>
          }
        }
      }
      @case ('escalation') {
        @if (ui(); as s) {
          @if (s.type === 'escalation') {
            <section class="card" aria-label="Support escalation">
              <div class="kind">Passed to a human</div>
              <div class="ref">Support ticket: <strong>{{ s.ticketReference }}</strong></div>
              <p>A member of our team will follow up with you.</p>
            </section>
          }
        }
      }
      @case ('error') {
        @if (ui(); as er) {
          @if (er.type === 'error') {
            <div class="error" role="alert">
              <span>{{ er.message }}</span>
              @if (er.retryable && active()) {
                <button type="button" class="btn" [disabled]="busy()" (click)="retry.emit()">Retry</button>
              }
            </div>
          }
        }
      }
    }
  `,
  styles: `
    .card { margin-top: 8px; padding: 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); }
    .result { border-color: var(--success); }
    .kind { font-weight: 700; color: var(--success-text); }
    .ref { font-size: 1.05rem; }
    p { margin: 6px 0 0; }
    .total { margin-top: 8px; }
    .emergency { margin-top: 8px; padding: 14px; border-radius: 10px; background: var(--emergency-bg); color: var(--emergency-text); border: 3px solid var(--emergency-border); font-size: 1.05rem; }
    .emergency strong { text-transform: uppercase; letter-spacing: 0.05em; }
    .error { margin-top: 8px; display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; padding: 10px 12px; border-radius: 10px; background: var(--danger-bg); color: var(--danger-text); border: 1px solid var(--danger); }
  `,
})
export class UiPayloadComponent {
  readonly ui = input.required<UiPayload>();
  readonly active = input(false);
  readonly busy = input(false);
  readonly resolvedActions = input<ReadonlySet<string>>(new Set());
  readonly select = output<UiOptionItem>();
  readonly add = output<UiOptionItem>();
  readonly respond = output<{ actionId: string; approved: boolean }>();
  readonly retry = output<void>();

  protected asOptions(): OptionsPayload {
    return this.ui() as OptionsPayload;
  }
  protected asConfirmation(): ConfirmationPayload {
    return this.ui() as ConfirmationPayload;
  }
}
