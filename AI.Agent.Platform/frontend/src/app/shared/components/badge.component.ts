import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Tone, statusTone } from '../../core/utils/format';

@Component({
  selector: 'app-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': '"tone-" + tone()' },
  template: `@if (dot()) {<span class="dot" aria-hidden="true"></span>}<ng-content />`,
  styles: `
    :host {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 2px 8px;
      border-radius: var(--radius-pill);
      font-size: 0.72rem; font-weight: 600; line-height: 1.5;
      white-space: nowrap; vertical-align: middle;
      border: 1px solid transparent;
    }
    .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    :host(.tone-neutral) { background: var(--color-surface-sunken); color: var(--color-text-muted); border-color: var(--color-border); }
    :host(.tone-info) { background: var(--color-info-soft); color: var(--color-info); border-color: #bae6fd; }
    :host(.tone-success) { background: var(--color-success-soft); color: var(--color-success); border-color: #a7f3d0; }
    :host(.tone-warning) { background: var(--color-warning-soft); color: var(--color-warning); border-color: #fde68a; }
    :host(.tone-danger) { background: var(--color-danger-soft); color: var(--color-danger); border-color: #fecaca; }
    :host(.tone-demo) { background: var(--color-demo-bg); color: var(--color-demo); border-color: #fdba74; letter-spacing: 0.04em; text-transform: uppercase; }
  `,
})
export class BadgeComponent {
  readonly tone = input<Tone>('neutral');
  readonly dot = input(false);
}

/** Badge whose tone is derived from a status string. */
@Component({
  selector: 'app-status-badge',
  imports: [BadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-badge [tone]="tone()" [dot]="true">{{ status() || '—' }}</app-badge>`,
})
export class StatusBadgeComponent {
  readonly status = input<string | null | undefined>('');
  readonly tone = computed(() => statusTone(this.status()));
}

/** Highly visible DEMO marker for synthetic data. */
@Component({
  selector: 'app-demo-badge',
  imports: [BadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-badge tone="demo" [attr.title]="tooltip()">{{ label() }}</app-badge>`,
})
export class DemoBadgeComponent {
  readonly label = input('Demo');
  readonly tooltip = input('Synthetic demo data – no real booking, order or payment');
}
