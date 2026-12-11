import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { SpinnerComponent } from './spinner.component';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

/** Styled button: `<button appButton variant="primary" [loading]="saving()">Save</button>`. */
@Component({
  selector: 'button[appButton], a[appButton]',
  imports: [SpinnerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'app-btn',
    '[class]': '"app-btn btn-" + variant() + " btn-" + size()',
    '[class.btn-block]': 'block()',
    '[class.btn-icon]': 'icon()',
    '[class.is-loading]': 'loading()',
    '[attr.aria-busy]': 'loading() || null',
  },
  template: `
    @if (loading()) {
      <app-spinner size="sm" [inverse]="variant() === 'primary' || variant() === 'danger' || variant() === 'success'" />
    }
    <ng-content />
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      font: inherit;
      font-weight: 500;
      line-height: 1.2;
      border-radius: var(--radius-sm);
      border: 1px solid transparent;
      cursor: pointer;
      white-space: nowrap;
      text-decoration: none !important;
      transition: background var(--transition), border-color var(--transition), color var(--transition), box-shadow var(--transition);
      user-select: none;
    }
    :host(.btn-sm) { padding: 4px 10px; font-size: 0.8rem; }
    :host(.btn-md) { padding: 8px 14px; font-size: 0.875rem; }
    :host(.btn-lg) { padding: 11px 18px; font-size: 0.95rem; }
    :host(.btn-block) { width: 100%; }
    :host(.btn-icon.btn-sm) { padding: 4px; }
    :host(.btn-icon.btn-md) { padding: 7px; }
    :host(.btn-primary) { background: var(--color-primary); color: var(--color-primary-text); }
    :host(.btn-primary:hover:not(:disabled)) { background: var(--color-primary-hover); }
    :host(.btn-secondary) { background: var(--color-surface); color: var(--color-text); border-color: var(--color-border-strong); }
    :host(.btn-secondary:hover:not(:disabled)) { background: var(--color-surface-sunken); }
    :host(.btn-ghost) { background: transparent; color: var(--color-text-muted); }
    :host(.btn-ghost:hover:not(:disabled)) { background: var(--color-surface-sunken); color: var(--color-text); }
    :host(.btn-danger) { background: var(--color-danger); color: #fff; }
    :host(.btn-danger:hover:not(:disabled)) { background: var(--color-danger-hover); }
    :host(.btn-success) { background: var(--color-success); color: #fff; }
    :host(.btn-success:hover:not(:disabled)) { filter: brightness(0.93); }
    :host(.btn-link) { background: transparent; color: var(--color-primary); padding-left: 0; padding-right: 0; }
    :host(.btn-link:hover:not(:disabled)) { text-decoration: underline !important; }
    :host(:disabled), :host([aria-disabled='true']) { opacity: 0.55; cursor: not-allowed; }
    :host(.is-loading) { cursor: progress; }
  `,
})
export class ButtonComponent {
  readonly variant = input<ButtonVariant>('secondary');
  readonly size = input<ButtonSize>('md');
  readonly block = input(false);
  readonly icon = input(false);
  readonly loading = input(false);
}
