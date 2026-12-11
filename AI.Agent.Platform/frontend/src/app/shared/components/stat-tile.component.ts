import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Tone } from '../../core/utils/format';

@Component({
  selector: 'app-stat-tile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': '"tone-" + tone()' },
  template: `
    <span class="label">{{ label() }}</span>
    <span class="value">{{ value() }}</span>
    @if (hint()) { <span class="hint">{{ hint() }}</span> }
  `,
  styles: `
    :host {
      display: flex; flex-direction: column; gap: 4px; padding: 16px;
      background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius);
      box-shadow: var(--shadow-sm); border-top: 3px solid var(--color-primary);
    }
    :host(.tone-success) { border-top-color: var(--color-success); }
    :host(.tone-danger) { border-top-color: var(--color-danger); }
    :host(.tone-warning) { border-top-color: #f59e0b; }
    :host(.tone-info) { border-top-color: var(--color-info); }
    :host(.tone-neutral) { border-top-color: var(--color-border-strong); }
    .label { font-size: 0.75rem; color: var(--color-text-muted); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; }
    .value { font-size: 1.6rem; font-weight: 700; line-height: 1.2; }
    .hint { font-size: 0.75rem; color: var(--color-text-muted); }
  `,
})
export class StatTileComponent {
  readonly label = input.required<string>();
  readonly value = input.required<string | number>();
  readonly hint = input<string | null>(null);
  readonly tone = input<Tone>('info');
}
