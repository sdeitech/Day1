import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../services/toast.service';

@Component({
  selector: 'app-toast-container',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stack" aria-live="polite" aria-relevant="additions">
      @for (t of toasts.toasts(); track t.id) {
        <div class="toast" [class]="'toast ' + t.kind" [attr.role]="t.kind === 'error' ? 'alert' : 'status'">
          <div class="bar" aria-hidden="true"></div>
          <div class="content">
            <strong>{{ t.title }}</strong>
            <p>{{ t.message }}</p>
          </div>
          <button type="button" class="close" (click)="toasts.dismiss(t.id)" aria-label="Dismiss notification">×</button>
        </div>
      }
    </div>
  `,
  styles: `
    .stack {
      position: fixed; top: 16px; right: 16px; z-index: 1000;
      display: flex; flex-direction: column; gap: 10px;
      width: min(380px, calc(100vw - 32px));
    }
    .toast {
      display: flex; align-items: stretch; overflow: hidden;
      background: var(--color-surface); border: 1px solid var(--color-border);
      border-radius: var(--radius); box-shadow: var(--shadow-lg);
      animation: slide 160ms ease-out;
    }
    .bar { width: 4px; flex-shrink: 0; }
    .success .bar { background: var(--color-success); }
    .error .bar { background: var(--color-danger); }
    .warning .bar { background: var(--color-warning); }
    .info .bar { background: var(--color-info); }
    .content { padding: 10px 12px; flex: 1; min-width: 0; }
    strong { font-size: 0.85rem; }
    p { font-size: 0.8rem; color: var(--color-text-muted); word-break: break-word; }
    .close { border: 0; background: transparent; font-size: 18px; color: var(--color-text-muted); cursor: pointer; padding: 0 12px; }
    .close:hover { color: var(--color-text); }
    @keyframes slide { from { transform: translateX(16px); opacity: 0; } to { transform: none; opacity: 1; } }
  `,
})
export class ToastContainerComponent {
  protected readonly toasts = inject(ToastService);
}
