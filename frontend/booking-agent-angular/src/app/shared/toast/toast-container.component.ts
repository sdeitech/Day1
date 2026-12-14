import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from './toast.service';

@Component({
  selector: 'app-toast-container',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="toasts" role="region" aria-label="Notifications" aria-live="polite">
      @for (t of toasts.toasts(); track t.id) {
        <div class="toast" [class]="'toast ' + t.kind" [attr.role]="t.kind === 'error' ? 'alert' : 'status'">
          <div class="body">
            @if (t.title) {
              <strong>{{ t.title }}</strong>
            }
            <span>{{ t.message }}</span>
          </div>
          <button type="button" class="icon-btn" aria-label="Dismiss notification" (click)="toasts.dismiss(t.id)">&times;</button>
        </div>
      }
    </div>
  `,
  styles: `
    .toasts { position: fixed; z-index: 1000; right: 12px; bottom: 12px; left: 12px; display: flex; flex-direction: column; gap: 8px; align-items: flex-end; pointer-events: none; }
    .toast { pointer-events: auto; display: flex; gap: 8px; align-items: flex-start; max-width: 420px; width: 100%; padding: 10px 12px; border-radius: 8px; background: var(--surface-2); color: var(--text); border: 1px solid var(--border); border-left: 5px solid var(--primary); box-shadow: 0 4px 16px rgb(0 0 0 / 25%); }
    .toast.success { border-left-color: var(--success); }
    .toast.error { border-left-color: var(--danger); }
    .body { display: flex; flex-direction: column; flex: 1; }
    .icon-btn { background: none; border: 0; color: inherit; font-size: 1.3rem; line-height: 1; cursor: pointer; padding: 0 4px; min-width: 32px; min-height: 32px; }
  `,
})
export class ToastContainerComponent {
  protected readonly toasts = inject(ToastService);
}
