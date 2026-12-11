import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ConfirmDialogService } from '../services/confirm-dialog.service';
import { ButtonComponent } from './button.component';
import { ModalComponent } from './modal.component';

/** Host for `ConfirmDialogService.confirm()`; placed once in the app root. */
@Component({
  selector: 'app-confirm-dialog',
  imports: [ModalComponent, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (service.pending(); as p) {
      <app-modal [title]="p.title" width="440px" (closed)="service.close(false)">
        <p class="msg">{{ p.message }}</p>
        <div modal-footer>
          <button appButton variant="secondary" (click)="service.close(false)">{{ p.cancelText }}</button>
          <button appButton [variant]="p.danger ? 'danger' : 'primary'" (click)="service.close(true)">{{ p.confirmText }}</button>
        </div>
      </app-modal>
    }
  `,
  styles: `.msg { color: var(--color-text-muted); white-space: pre-line; }`,
})
export class ConfirmDialogComponent {
  protected readonly service = inject(ConfirmDialogService);
}
