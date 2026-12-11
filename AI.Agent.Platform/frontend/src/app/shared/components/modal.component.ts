import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, input, output } from '@angular/core';

let nextId = 0;

/**
 * Accessible modal dialog shell. Render it conditionally (`@if (open) { <app-modal …> }`).
 * Project footer buttons with `<div modal-footer>`.
 */
@Component({
  selector: 'app-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="backdrop" (click)="closed.emit()" aria-hidden="true"></div>
    <section class="dialog" role="dialog" aria-modal="true" [attr.aria-labelledby]="titleId" [style.max-width]="width()" tabindex="-1">
      <header>
        <h2 [id]="titleId">{{ title() }}</h2>
        <button type="button" class="close" (click)="closed.emit()" aria-label="Close dialog">×</button>
      </header>
      <div class="body"><ng-content /></div>
      <footer><ng-content select="[modal-footer]" /></footer>
    </section>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 900; display: grid; place-items: center; padding: 16px; }
    .backdrop { position: absolute; inset: 0; background: rgba(15, 23, 42, 0.45); animation: fade 120ms ease-out; }
    .dialog {
      position: relative; width: 100%; max-height: calc(100vh - 32px); overflow: auto;
      background: var(--color-surface); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg);
      animation: pop 140ms ease-out;
    }
    header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px 0; }
    h2 { font-size: 1.05rem; }
    .close { border: 0; background: transparent; font-size: 22px; line-height: 1; cursor: pointer; color: var(--color-text-muted); }
    .body { padding: 16px 20px; }
    footer { display: flex; justify-content: flex-end; gap: 8px; padding: 0 20px 16px; }
    footer:empty { display: none; }
    @keyframes fade { from { opacity: 0; } }
    @keyframes pop { from { transform: scale(0.97); opacity: 0; } }
  `,
})
export class ModalComponent {
  readonly title = input.required<string>();
  readonly width = input('480px');
  readonly closed = output<void>();
  protected readonly titleId = `modal-title-${++nextId}`;

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => {
      const focusable = host.nativeElement.querySelector<HTMLElement>(
        '.body input, .body textarea, .body select, footer button, .dialog',
      );
      focusable?.focus();
    });
  }
}
