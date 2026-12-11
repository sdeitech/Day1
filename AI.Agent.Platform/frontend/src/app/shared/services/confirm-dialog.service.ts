import { Injectable, signal } from '@angular/core';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
}

interface PendingConfirm extends Required<ConfirmOptions> {
  resolve: (result: boolean) => void;
}

/** Promise based confirm dialog; rendered by `<app-confirm-dialog>` in the app root. */
@Injectable({ providedIn: 'root' })
export class ConfirmDialogService {
  private readonly _pending = signal<PendingConfirm | null>(null);
  readonly pending = this._pending.asReadonly();

  confirm(options: ConfirmOptions): Promise<boolean> {
    this._pending()?.resolve(false);
    return new Promise<boolean>((resolve) => {
      this._pending.set({
        confirmText: 'Confirm',
        cancelText: 'Cancel',
        danger: false,
        ...options,
        resolve,
      });
    });
  }

  close(result: boolean): void {
    const p = this._pending();
    this._pending.set(null);
    p?.resolve(result);
  }
}
