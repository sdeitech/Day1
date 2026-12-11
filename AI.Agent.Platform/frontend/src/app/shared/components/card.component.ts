import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Surface container. Project actions with `<div card-actions>` and an optional footer with `<div card-footer>`.
 */
@Component({
  selector: 'app-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.flush]': 'flush()', '[class.interactive]': 'interactive()' },
  template: `
    @if (title() || subtitle()) {
      <header class="card-header">
        <div class="titles">
          @if (title()) { <h3>{{ title() }}</h3> }
          @if (subtitle()) { <p class="sub">{{ subtitle() }}</p> }
        </div>
        <div class="card-actions"><ng-content select="[card-actions]" /></div>
      </header>
    }
    <div class="card-body"><ng-content /></div>
    <ng-content select="[card-footer]" />
  `,
  styles: `
    :host {
      display: block;
      background: var(--color-surface);
      border: 1px solid var(--color-border);
      border-radius: var(--radius);
      box-shadow: var(--shadow-sm);
      min-width: 0;
    }
    :host(.interactive) { cursor: pointer; transition: box-shadow var(--transition), border-color var(--transition), transform var(--transition); }
    :host(.interactive:hover) { box-shadow: var(--shadow); border-color: var(--color-primary); transform: translateY(-1px); }
    .card-header {
      display: flex; justify-content: space-between; align-items: flex-start; gap: 12px;
      padding: 14px 16px 0;
    }
    .titles { min-width: 0; }
    .sub { color: var(--color-text-muted); font-size: 0.8rem; margin-top: 2px; }
    .card-actions { display: flex; gap: 8px; flex-shrink: 0; }
    .card-actions:empty { display: none; }
    .card-body { padding: 14px 16px 16px; }
    :host(.flush) .card-body { padding: 0; }
    :host(.flush) .card-header { padding-bottom: 12px; }
  `,
})
export class CardComponent {
  readonly title = input<string | null>(null);
  readonly subtitle = input<string | null>(null);
  readonly flush = input(false);
  readonly interactive = input(false);
}
