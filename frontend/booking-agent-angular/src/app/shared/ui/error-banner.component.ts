import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'app-error-banner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="err" role="alert">
      <span>{{ message() }}</span>
      @if (retryable()) {
        <button type="button" class="btn" (click)="retry.emit()">Try again</button>
      }
    </div>
  `,
  styles: `
    .err { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; padding: 12px; border-radius: 8px; background: var(--danger-bg); color: var(--danger-text); border: 1px solid var(--danger); }
  `,
})
export class ErrorBannerComponent {
  readonly message = input.required<string>();
  readonly retryable = input(false);
  readonly retry = output<void>();
}
