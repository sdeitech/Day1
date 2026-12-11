import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ConfirmationBlockData, ConfirmationDecision, UiBlock } from '../../../core/models';
import { entries, toDate } from '../../../core/utils/format';
import { BadgeComponent } from '../../../shared/components/badge.component';
import { ButtonComponent } from '../../../shared/components/button.component';
import { BlockAction, dataOf } from './block-action';

@Component({
  selector: 'app-confirmation-block',
  imports: [DatePipe, BadgeComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'chat-block confirmation', '[class.done]': '!!decision() || expired()' },
  template: `
    <div class="block-title">
      <span>{{ block().title || 'Please confirm' }}</span>
      @if (d().kind) { <app-badge tone="info">{{ d().kind }}</app-badge> }
    </div>
    @if (d().summary) { <p class="summary">{{ d().summary }}</p> }
    @if (rows().length) {
      <table class="kv-table">
        <caption class="sr-only">Confirmation details</caption>
        <tbody>
          @for (r of rows(); track r.key) {
            <tr><th scope="row">{{ r.key }}</th><td>{{ r.value }}</td></tr>
          }
        </tbody>
      </table>
    }
    <div class="footer">
      <span class="small muted">
        @if (expiresAt(); as exp) {
          @if (expired()) { <span class="expired">Expired {{ exp | date: 'shortTime' }}</span> }
          @else { Expires at {{ exp | date: 'shortTime' }} }
        }
      </span>
      @switch (decision()) {
        @case ('confirm') { <app-badge tone="success" [dot]="true">Confirmed</app-badge> }
        @case ('reject') { <app-badge tone="neutral" [dot]="true">Cancelled</app-badge> }
        @default {
          <div class="actions">
            <button appButton variant="secondary" size="sm" [disabled]="locked()" (click)="decide('reject')">Cancel</button>
            <button appButton variant="primary" size="sm" [disabled]="locked()" (click)="decide('confirm')">Confirm</button>
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { border-left: 4px solid var(--color-primary); }
    :host(.done) { border-left-color: var(--color-border-strong); }
    .summary { font-weight: 500; margin-bottom: 10px; white-space: pre-line; }
    .footer { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-top: 12px; flex-wrap: wrap; }
    .expired { color: var(--color-danger); font-weight: 600; }
  `,
})
export class ConfirmationBlockComponent {
  readonly block = input.required<UiBlock>();
  readonly disabled = input(false);
  /** Decision already taken for this confirmation (tracked by the chat store). */
  readonly decision = input<ConfirmationDecision | null>(null);
  readonly action = output<BlockAction>();

  private readonly now = signal(Date.now());
  protected readonly d = computed(() => dataOf<ConfirmationBlockData>(this.block().data));
  protected readonly rows = computed(() => entries(this.d().details as Record<string, unknown> | undefined));
  protected readonly expiresAt = computed(() => toDate(this.d().expiresAt));
  protected readonly expired = computed(() => {
    const exp = this.expiresAt();
    return !!exp && exp.getTime() <= this.now();
  });
  protected readonly locked = computed(() => this.disabled() || this.expired() || !!this.decision() || !this.d().confirmationId);

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 15_000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected decide(decision: ConfirmationDecision): void {
    const id = this.d().confirmationId;
    if (!id || this.locked()) return;
    this.action.emit({ kind: 'decision', confirmationId: id, decision });
  }
}
