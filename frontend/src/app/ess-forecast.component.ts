import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE, ApiService } from './api.service';
import { ChartBand, ChartDot, ChartMark, ChartSeries, LineChartComponent } from './line-chart.component';
import { EssResult } from './trends.models';

const EVENT_COLORS: Record<string, string> = { "Valentine's Day": '#ec4899', "Mother's Day": '#f59e0b', Diwali: '#ea580c' };

@Component({
  selector: 'app-ess-forecast',
  standalone: true,
  imports: [LineChartComponent],
  template: `
    <section class="card hero">
      <h2>ESS · Flower demand forecasting (life of the flower)</h2>
      <p class="muted">Flowers last only a few days. Every evening: predict <code>units_sold</code> for tomorrow, per flower, so the manager orders the right amount.</p>
    </section>

    @if (r(); as res) {
      <section class="card">
        <div class="row"><h3>1 · What the trend looks like</h3>
          <span class="ctl">
            <select (change)="flower.set($any($event.target).value)">@for (f of flowers; track f) { <option [value]="f" [selected]="f === flower()">{{ f }}</option> }</select>
            <select (change)="model.set($any($event.target).value)">
              <option value="gb" [selected]="model() === 'gb'">Forecast: Gradient boosting</option><option value="rf" [selected]="model() === 'rf'">Forecast: Random forest</option><option value="lr" [selected]="model() === 'lr'">Forecast: Linear regression</option></select>
          </span></div>
        <app-line-chart [labels]="histLabels()" [series]="histSeries()" [bands]="[testBand()]" [marks]="eventMarks()" [dots]="stockoutDots()" [height]="230" />
        <div class="evs">@for (e of eventNames(); track e) { <span><i [style.background]="color(e)"></i>{{ e }}</span> }<span><b></b>Stockout day (sales limited by stock)</span></div>
        <h4>Test period: forecast vs what really sold ({{ flower() }})</h4>
        <app-line-chart [labels]="testLabels()" [series]="testSeries()" [marks]="testEventMarks()" [dots]="testStockoutDots()" [height]="200" />
      </section>


      <section class="card">
        <h3>2 · Data gaps found and what was done</h3>
        <table>
          <thead><tr><th>Gap</th><th class="n">Found</th><th>Safe handling</th></tr></thead>
          <tbody>@for (g of res.gaps; track g.gap) { <tr><td>{{ g.gap }}</td><td class="n"><b>{{ g.found }}</b></td><td>{{ g.action }}</td></tr> }</tbody>
        </table>
        <p class="callout">{{ res.stockoutExample }}</p>
      </section>

      <section class="card">
        <h3>3 · Target and features</h3>
        <p>The target is <code>units_sold</code> for the day being predicted. Each row is one flower on one day. This is what we know on the <b>evening before</b>, when predicting
          <b>{{ res.example.flower }}</b> for <b>{{ res.example.targetDate }}</b>:</p>
        <table>
          <thead><tr><th>Feature</th><th class="n">Value</th><th>What it tells the model</th></tr></thead>
          <tbody>@for (f of res.example.rows; track f.feature) { <tr><td>{{ f.feature }}</td><td class="n"><b>{{ f.value }}</b></td><td>{{ f.meaning }}</td></tr> }</tbody>
        </table>
        <p class="warn">No leakage: that day's <code>units_wasted</code> and <code>stockout_flag</code> are known only after closing, so they are not features.</p>
        <div class="trio">
          <div><small>Baseline (same day last week)</small><b>{{ res.example.baseline }}</b></div>
          <div><small>Actual</small><b>{{ res.example.actual }}</b></div>
          <div><small>Gradient boosting</small><b>{{ res.example.forecasts['gb'] }}</b></div>
          <div><small>Random forest</small><b>{{ res.example.forecasts['rf'] }}</b></div>
        </div>
        <p class="muted">The baseline predicted {{ res.example.baseline }}; the shop sold {{ res.example.actual }}, so the baseline was wrong by {{ res.example.baseline - res.example.actual }} units.</p>
        <div class="split"><div class="bar"><span class="train" [style.flex]="res.split.trainRows">Train · {{ res.split.trainFrom }} → {{ res.split.trainTo }} · {{ res.split.trainRows }} rows</span><span class="test" [style.flex]="res.split.testRows">Test · {{ res.split.testFrom }} → {{ res.split.testTo }} · {{ res.split.testRows }}</span></div>
          </div>
      </section>

      <section class="card">
        <h3>4 · Baseline vs models (size of the error)</h3>
        <div>
          <table>
            <thead><tr><th>Model</th><th class="n">MAE (units)</th><th class="n">WAPE</th></tr></thead>
            <tbody>@for (m of res.models; track m.key) { <tr [class.best]="m.name === res.bestModel"><td>{{ m.name }}</td><td class="n"><b>{{ m.mae }}</b></td><td class="n"><b>{{ m.wape }}%</b></td></tr> }</tbody>
          </table>
          
        </div>
        <p class="callout">Best model ({{ res.bestModel }}) cut the average error by about <b>{{ res.bestImprovementPct }}%</b> vs the baseline. MAE = average units wrong; WAPE = total error as a share of total sales.</p>
        
      </section>

      <section class="card">
        <h3>5 · Tomorrow's forecast and order (the manager decides)</h3>
        <p class="muted">Forecast for {{ res.tomorrow[0].date }}. Enter current stock; the suggestion covers the forecast plus a buffer.</p>
        <label class="buf">Safety buffer <input type="number" [value]="buffer()" (input)="buffer.set(+$any($event.target).value)" min="0" max="50" step="5" /> %</label>
        <table>
          <thead><tr><th>Flower</th><th class="n">Same day last week</th><th class="n">Forecast ({{ modelName() }})</th><th class="n">Stock now</th><th class="n">Suggested order</th></tr></thead>
          <tbody>
            @for (t of res.tomorrow; track t.flower) {
              <tr><td><b>{{ t.flower }}</b></td><td class="n">{{ t.baseline }}</td><td class="n"><b>{{ pick(t) }}</b></td>
                <td class="n"><input type="number" min="0" [value]="stock()[t.flower]" (input)="setStock(t.flower, +$any($event.target).value)" /></td>
                <td class="n"><b class="ord">{{ order(t) }}</b></td></tr>
            }
          </tbody>
        </table>
      </section>

    } @else if (error()) { <section class="card"><div class="err">{{ error() }}</div></section> }
    @else { <section class="card"><p class="muted">Training the models on the synthetic file…</p></section> }
  `,
  styles: [`
    :host { display: block; }
    .card { background: #fff; border: 1px solid #e8eaf0; border-radius: 14px; padding: 14px 18px; margin-bottom: 14px; }
    .hero { border-left: 4px solid #ec4899; } h2 { margin: 0 0 6px; font-size: 18px; } h3 { margin: 0 0 8px; font-size: 15px; } h4 { margin: 12px 0 6px; font-size: 13px; }
    p { font-size: 13.5px; line-height: 1.5; margin: 6px 0; } .muted { color: #6b7280; font-size: 12.5px; } code { background: #eef0f6; padding: 1px 6px; border-radius: 5px; font-size: 12px; }
    .steps { margin: 6px 0; padding-left: 20px; font-size: 13px; color: #374151; }
    .callout { background: #eef2ff; border: 1px solid #c7d2fe; color: #312e81; padding: 8px 12px; border-radius: 10px; } .warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 7px 12px; border-radius: 10px; }
    .err { background: #fef2f2; color: #991b1b; padding: 8px 12px; border-radius: 10px; font-size: 13px; }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; } .ctl { display: flex; gap: 6px; }
    select, input[type=number] { border: 1px solid #d5d9e4; border-radius: 8px; padding: 7px 9px; font: inherit; } input[type=number] { width: 84px; text-align: right; }
    .evs { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: #4b5563; margin: 6px 2px 0; } .evs span { display: inline-flex; align-items: center; gap: 5px; } .evs i { width: 14px; height: 3px; display: inline-block; } .evs b { width: 9px; height: 9px; border-radius: 50%; background: #dc2626; display: inline-block; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; } th { text-align: left; font-size: 11.5px; color: #6b7280; padding: 6px 8px; border-bottom: 1px solid #e8eaf0; } td { padding: 7px 8px; border-bottom: 1px solid #f0f1f6; vertical-align: top; }
    .n { text-align: right; } .tag { font-size: 11px; padding: 2px 9px; border-radius: 99px; background: #eef0f4; color: #4b5563; } .tag.req { background: #fee2e2; color: #991b1b; font-weight: 600; }
    tr.best td { background: #ecfdf5; } .ord { color: #4338ca; font-size: 15px; }
    .trio { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 10px 0; } .trio div { background: #f7f8fc; border: 1px solid #e8eaf0; border-radius: 12px; padding: 8px 12px; } .trio small { display: block; color: #6b7280; font-size: 11.5px; } .trio b { font-size: 22px; }
    .split .bar { display: flex; height: 30px; border-radius: 8px; overflow: hidden; font-size: 11.5px; color: #fff; margin-top: 8px; } .split span { display: flex; align-items: center; padding: 0 10px; white-space: nowrap; overflow: hidden; }
    .train { background: #6366f1; } .test { background: #f59e0b; }
    .two { display: grid; grid-template-columns: 1.3fr 1fr; gap: 16px; align-items: start; } .learn { background: #f7f8fc; border-radius: 12px; padding: 10px 14px; font-size: 13px; line-height: 1.55; } .ex { color: #4b5563; }
    .buf { font-size: 13px; display: inline-flex; gap: 6px; align-items: center; margin: 4px 0 8px; } a { color: #4338ca; }
    @media (max-width: 900px) { .two { grid-template-columns: 1fr; } .trio { grid-template-columns: repeat(2, 1fr); } }
  `],
})
export class EssForecastComponent implements OnInit {
  private api = inject(ApiService);
  readonly flowers = ['Rose', 'Marigold', 'Jasmine', 'Lily', 'Gerbera'];
  readonly csv = `${API_BASE}/forecast/files/ess_flower_sales.csv`;

  r = signal<EssResult | null>(null);
  error = signal<string | null>(null);
  flower = signal('Rose');
  model = signal<'lr' | 'rf' | 'gb'>('gb');
  buffer = signal(10);
  stock = signal<Record<string, number>>({ Rose: 0, Marigold: 0, Jasmine: 0, Lily: 0, Gerbera: 0 });

  async ngOnInit(): Promise<void> {
    try { this.r.set(await firstValueFrom(this.api.getEss())); }
    catch { this.error.set('Could not reach the API. Is the backend running on port 5080 (restart it to get the Day 4 endpoints)?'); }
  }

  modelName = computed(() => ({ lr: 'linear regression', rf: 'random forest', gb: 'gradient boosting' })[this.model()]);
  color(e: string): string { return EVENT_COLORS[e] ?? '#6366f1'; }

  // ------------------------------------------------------------------ whole history
  private hist = computed(() => this.r()?.series.filter(p => p.f === this.flower()) ?? []);
  private testRows = computed(() => this.r()?.test.filter(t => t.f === this.flower()) ?? []);
  histLabels = computed(() => this.hist().map(p => p.d));
  histSeries = computed<ChartSeries[]>(() => [{ name: `${this.flower()}: units sold`, color: '#6366f1', values: this.hist().map(p => p.u), width: 1.6 }]);
  testBand = computed<ChartBand>(() => {
    const idx = this.hist().findIndex(p => p.d >= (this.r()?.split.testFrom ?? '9999'));
    return { from: Math.max(0, idx), to: Math.max(0, this.hist().length - 1), color: '#f59e0b', label: 'Test period' };
  });
  eventNames = computed(() => [...new Set((this.r()?.events ?? []).map(e => e.name))]);
  eventMarks = computed<ChartMark[]>(() => {
    const idx = new Map(this.hist().map((p, i) => [p.d, i]));
    return (this.r()?.events ?? []).flatMap(e => idx.has(e.date) ? [{ x: idx.get(e.date)!, color: this.color(e.name) }] : []);
  });
  stockoutDots = computed<(ChartDot & { label?: string })[]>(() => this.hist().flatMap((p, i) => p.s === 1 ? [{ x: i, y: p.u, color: '#dc2626', label: 'Stockout day', r: 2.6 }] : []));

  // ------------------------------------------------------------------ test period
  testLabels = computed(() => this.testRows().map(t => t.d));
  testSeries = computed<ChartSeries[]>(() => {
    const m = this.model();
    return [
      { name: 'Actual', color: '#111827', values: this.testRows().map(t => t.a), width: 2 },
      { name: 'Baseline (same day last week)', color: '#9ca3af', values: this.testRows().map(t => t.b), dashed: true },
      { name: `Forecast: ${this.modelName()}`, color: '#ec4899', values: this.testRows().map(t => t[m]), width: 2 },
    ];
  });
  testEventMarks = computed<ChartMark[]>(() => {
    const idx = new Map(this.testRows().map((t, i) => [t.d, i]));
    return (this.r()?.events ?? []).flatMap(e => idx.has(e.date) ? [{ x: idx.get(e.date)!, color: this.color(e.name) }] : []);
  });
  testStockoutDots = computed<(ChartDot & { label?: string })[]>(() => this.testRows().flatMap((t, i) => t.s === 1 ? [{ x: i, y: t.a, color: '#dc2626', label: 'Stockout day', r: 3 }] : []));

  // ------------------------------------------------------------------ order helper
  pick(t: { lr: number; rf: number; gb: number }): number { return t[this.model()]; }
  setStock(f: string, v: number): void { this.stock.update(s => ({ ...s, [f]: v })); }
  order(t: { flower: string; lr: number; rf: number; gb: number }): number {
    return Math.max(0, Math.ceil(this.pick(t) * (1 + this.buffer() / 100) - this.stock()[t.flower]));
  }
}
