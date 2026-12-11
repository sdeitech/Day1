import { Injectable, signal } from '@angular/core';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message: string;
}

/** Global notification service; rendered by `<app-toast-container>`. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private readonly _toasts = signal<Toast[]>([]);
  readonly toasts = this._toasts.asReadonly();

  show(kind: ToastKind, message: string, title?: string, durationMs = 5000): number {
    const id = this.nextId++;
    const toast: Toast = { id, kind, message, title: title ?? defaultTitle(kind) };
    this._toasts.update((list) => [...list.slice(-4), toast]);
    if (durationMs > 0) {
      setTimeout(() => this.dismiss(id), durationMs);
    }
    return id;
  }

  success(message: string, title?: string): number {
    return this.show('success', message, title);
  }

  error(message: string, title?: string): number {
    return this.show('error', message, title, 8000);
  }

  info(message: string, title?: string): number {
    return this.show('info', message, title);
  }

  warning(message: string, title?: string): number {
    return this.show('warning', message, title, 7000);
  }

  dismiss(id: number): void {
    this._toasts.update((list) => list.filter((t) => t.id !== id));
  }
}

function defaultTitle(kind: ToastKind): string {
  switch (kind) {
    case 'success':
      return 'Success';
    case 'error':
      return 'Error';
    case 'warning':
      return 'Warning';
    default:
      return 'Info';
  }
}
