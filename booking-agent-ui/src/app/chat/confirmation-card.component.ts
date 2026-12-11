import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, OnDestroy, Output } from '@angular/core';
import { PendingAction } from '../core/models';

/** Shows what the agent is about to do and lets the user approve or decline it. Nothing runs until they approve. */
@Component({
  selector: 'app-confirmation-card',
  templateUrl: './confirmation-card.component.html',
  styleUrls: ['./confirmation-card.component.css'],
  changeDetection: ChangeDetectionStrategy.Default
})
export class ConfirmationCardComponent implements OnChanges, OnDestroy {
  @Input() action!: PendingAction;
  /** True while a request is in flight; disables both buttons so a double click can't submit twice. */
  @Input() busy = false;
  @Output() decided = new EventEmitter<boolean>();

  expired = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  ngOnChanges(): void {
    this.clearTimer();
    const msLeft = new Date(this.action.expiresUtc).getTime() - Date.now();
    this.expired = msLeft <= 0;
    if (!this.expired) {
      // setTimeout caps at ~24.8 days; confirmations live minutes, so this is safe.
      this.timer = setTimeout(() => (this.expired = true), msLeft);
    }
  }

  ngOnDestroy(): void {
    this.clearTimer();
  }

  isTotal(label: string): boolean {
    return label.toLowerCase() === 'total';
  }

  get expiresAt(): Date {
    return new Date(this.action.expiresUtc);
  }

  decide(approve: boolean): void {
    if (this.busy || (approve && this.expired)) {
      return;
    }
    this.decided.emit(approve);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
