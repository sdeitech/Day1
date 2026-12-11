import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface BarDatum {
  label: string;
  value: number;
}

/** Minimal dependency-free bar chart built with CSS (labels stay readable at any width). */
@Component({
  selector: 'app-bar-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (data().length) {
      <div class="chart" role="img" [attr.aria-label]="ariaLabel()">
        <div class="y-axis" aria-hidden="true">
          @for (t of ticks(); track $index) {
            <span>{{ t }}</span>
          }
        </div>
        <div class="plot">
          <div class="grid" aria-hidden="true">
            @for (t of ticks(); track $index) {
              <span></span>
            }
          </div>
          <div class="bars">
            @for (b of bars(); track b.label) {
              <div class="col" [attr.title]="b.label + ': ' + b.display">
                <div class="track"><div class="bar" [style.height.%]="b.pct" [style.background]="color()"></div></div>
                <span class="x" [class.hidden]="!b.showLabel">{{ b.short }}</span>
              </div>
            }
          </div>
        </div>
      </div>
      <table class="sr-only">
        <caption>{{ ariaLabel() }}</caption>
        <tbody>
          @for (b of bars(); track b.label) {
            <tr><th scope="row">{{ b.label }}</th><td>{{ b.display }}</td></tr>
          }
        </tbody>
      </table>
    } @else {
      <p class="muted small empty">No data for this period.</p>
    }
  `,
  styles: `
    :host { display: block; }
    .chart { display: grid; grid-template-columns: auto 1fr; gap: 8px; height: 220px; }
    .y-axis {
      display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end;
      font-size: 0.68rem; color: var(--color-text-muted); padding-bottom: 20px;
    }
    .y-axis span { line-height: 1; transform: translateY(-50%); }
    .y-axis span:first-child { transform: none; }
    .y-axis span:last-child { transform: translateY(0); }
    .plot { position: relative; min-width: 0; }
    .grid {
      position: absolute; inset: 0 0 20px 0; display: flex; flex-direction: column; justify-content: space-between; pointer-events: none;
    }
    .grid span { border-top: 1px solid var(--color-border); }
    .bars { position: absolute; inset: 0; display: flex; align-items: stretch; gap: 3px; }
    .col { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: flex-end; }
    .track { flex: 1; position: relative; }
    .bar {
      position: absolute; bottom: 0; left: 12%; right: 12%;
      border-radius: 3px 3px 0 0; min-height: 1px;
      transition: opacity var(--transition), height 300ms ease;
    }
    .col:hover .bar { opacity: 0.75; }
    .x {
      height: 20px; line-height: 20px; font-size: 0.65rem; color: var(--color-text-muted);
      text-align: center; white-space: nowrap; overflow: visible;
    }
    .x.hidden { visibility: hidden; }
    .empty { padding: 32px 0; text-align: center; }
  `,
})
export class BarChartComponent {
  readonly data = input.required<BarDatum[]>();
  readonly color = input('var(--color-primary)');
  readonly ariaLabel = input('Bar chart');
  readonly format = input<(v: number) => string>((v) => compact(v));

  private readonly max = computed(() => Math.max(0, ...this.data().map((d) => d.value)) || 1);

  /** Y-axis labels from top (max) to bottom (0). */
  protected readonly ticks = computed(() => [1, 0.75, 0.5, 0.25, 0].map((f) => this.format()(this.max() * f)));

  protected readonly bars = computed(() => {
    const data = this.data();
    const every = Math.ceil(data.length / 8);
    return data.map((d, i) => ({
      label: d.label,
      // "2026-12-11" → "12-11"
      short: /^\d{4}-\d{2}-\d{2}/.test(d.label) ? d.label.slice(5, 10) : d.label,
      display: this.format()(d.value),
      pct: Math.max(0, (d.value / this.max()) * 100),
      showLabel: i % every === 0,
    }));
  });
}

function compact(v: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}
