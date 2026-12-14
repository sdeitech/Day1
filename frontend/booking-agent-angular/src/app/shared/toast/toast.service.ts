import { Injectable, signal } from '@angular/core';

export type ToastKind = 'info' | 'success' | 'error';

export interface Toast {
  id: number;
  kind: ToastKind;
  title?: string;
  message: string;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private seq = 0;
  readonly toasts = signal<Toast[]>([]);

  info(message: string, title?: string): void {
    this.push('info', message, title);
  }
  success(message: string, title?: string): void {
    this.push('success', message, title);
  }
  error(message: string, title?: string): void {
    this.push('error', message, title, 8000);
  }

  dismiss(id: number): void {
    this.toasts.update((t) => t.filter((x) => x.id !== id));
  }

  private push(kind: ToastKind, message: string, title?: string, ttl = 5000): void {
    const id = ++this.seq;
    this.toasts.update((t) => [...t.slice(-3), { id, kind, message, title }]);
    setTimeout(() => this.dismiss(id), ttl);
  }
}
