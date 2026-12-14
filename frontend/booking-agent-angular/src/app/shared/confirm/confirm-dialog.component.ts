import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, viewChild } from '@angular/core';
import { ConfirmService } from './confirm.service';

/** Global confirm dialog host (native <dialog>: focus trap + Escape handled by the browser). */
@Component({
  selector: 'app-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dlg class="dialog" aria-labelledby="confirm-title" aria-describedby="confirm-msg" (cancel)="onCancel($event)">
      @if (svc.current(); as c) {
        <h2 id="confirm-title">{{ c.title }}</h2>
        <p id="confirm-msg">{{ c.message }}</p>
        <div class="actions">
          <button type="button" class="btn" (click)="svc.close(false)">{{ c.cancelText ?? 'Keep it' }}</button>
          <button type="button" class="btn" [class.danger]="c.danger" [class.primary]="!c.danger" (click)="svc.close(true)">
            {{ c.confirmText ?? 'Confirm' }}
          </button>
        </div>
      }
    </dialog>
  `,
  styles: `
    .dialog { border: 1px solid var(--border); border-radius: 12px; background: var(--surface); color: var(--text); padding: 20px; max-width: min(440px, 92vw); }
    .dialog::backdrop { background: rgb(0 0 0 / 55%); }
    h2 { margin: 0 0 8px; font-size: 1.15rem; }
    p { margin: 0 0 16px; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
  `,
})
export class ConfirmDialogComponent {
  protected readonly svc = inject(ConfirmService);
  private readonly dlg = viewChild.required<ElementRef<HTMLDialogElement>>('dlg');

  constructor() {
    effect(() => {
      const open = this.svc.current() !== null;
      const el = this.dlg().nativeElement;
      if (open && !el.open) el.showModal();
      if (!open && el.open) el.close();
    });
  }

  protected onCancel(ev: Event): void {
    ev.preventDefault();
    this.svc.close(false);
  }
}
