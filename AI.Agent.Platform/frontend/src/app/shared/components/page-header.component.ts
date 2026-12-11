import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

export interface Breadcrumb {
  label: string;
  link?: string | unknown[];
}

@Component({
  selector: 'app-page-header',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (breadcrumbs().length) {
      <nav class="crumbs" aria-label="Breadcrumb">
        @for (c of breadcrumbs(); track $index; let last = $last) {
          @if (c.link && !last) {
            <a [routerLink]="c.link">{{ c.label }}</a><span aria-hidden="true">/</span>
          } @else {
            <span [attr.aria-current]="last ? 'page' : null">{{ c.label }}</span>
          }
        }
      </nav>
    }
    <div class="row-main">
      <div class="titles">
        <h1>{{ title() }}</h1>
        @if (subtitle()) { <p>{{ subtitle() }}</p> }
      </div>
      <div class="actions"><ng-content /></div>
    </div>
  `,
  styles: `
    :host { display: block; margin-bottom: var(--space-5); }
    .crumbs { display: flex; gap: 6px; font-size: 0.8rem; color: var(--color-text-muted); margin-bottom: 6px; flex-wrap: wrap; }
    .row-main { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
    .titles { min-width: 0; }
    p { color: var(--color-text-muted); margin-top: 4px; }
    .actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .actions:empty { display: none; }
  `,
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  readonly subtitle = input<string | null>(null);
  readonly breadcrumbs = input<Breadcrumb[]>([]);
}
