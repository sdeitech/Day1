import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="icon" aria-hidden="true">{{ icon() }}</div>
    <h3>{{ title() }}</h3>
    @if (message()) { <p>{{ message() }}</p> }
    <div class="actions"><ng-content /></div>
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
      gap: 8px; padding: 40px 16px; color: var(--color-text-muted);
    }
    .icon {
      width: 48px; height: 48px; border-radius: 50%;
      display: grid; place-items: center;
      background: var(--color-surface-sunken); font-size: 22px;
    }
    h3 { color: var(--color-text); font-size: 0.95rem; }
    p { max-width: 420px; font-size: 0.85rem; }
    .actions { margin-top: 8px; display: flex; gap: 8px; }
    .actions:empty { display: none; }
  `,
})
export class EmptyStateComponent {
  readonly title = input('Nothing here yet');
  readonly message = input<string | null>(null);
  readonly icon = input('○');
}
