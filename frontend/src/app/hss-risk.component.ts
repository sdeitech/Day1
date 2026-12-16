import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE, ApiService } from './api.service';
import { ChartDot, ChartLine, ChartMark, ChartSeries, LineChartComponent } from './line-chart.component';
import { HssResult, PatientSeries } from './trends.models';

interface Matrix { key: string; name: string; description: string; thr: number | null; tp: number; fp: number; fn: number; tn: number; recall: number; precision: number; accuracy: number; }

@Component({
  selector: 'app-hss-risk',
  standalone: true,
  imports: [LineChartComponent],
  template: `
    <section class="card hero">
      <h2>HSS · Risk level of the patient</h2>
      <p class="muted">Every evening: use today's readings to predict <code>risk_next_day</code>, so a clinician can review the flagged patients first. <b>A flag is a request for review, never a diagnosis.</b></p>
    </section>

    <section class="card">
      <h3>1 · Critical threshold (the target)</h3>
      <p class="muted"><code>risk_next_day</code> = <b>1</b> if any reading tomorrow has SpO2 <b>below</b> the SpO2 limit, or systolic BP <b>at or above</b> the BP limit; otherwise <b>0</b>.
        Training rule only - in real use clinicians set the limits. Changing them re-labels every day and re-trains the models.</p>
      <div class="thr">
        <label>SpO2 limit (%) <input type="number" [value]="spo2Input()" (input)="spo2Input.set(+$any($event.target).value)" min="70" max="99" step="1" /></label>
        <label>Systolic BP limit (mmHg) <input type="number" [value]="sbpInput()" (input)="sbpInput.set(+$any($event.target).value)" min="120" max="220" step="5" /></label>
        <button class="primary" (click)="apply()" [disabled]="loading()">{{ loading() ? 'Training…' : 'Apply & retrain' }}</button>
        @if (r(); as res) { <span class="muted">Active: SpO2 &lt; {{ res.spo2Limit }} or SBP ≥ {{ res.sbpLimit }} · risk days: {{ res.overview.riskDayRatePct }}% of patient-days</span> }
      </div>
      @if (error()) { <div class="err">{{ error() }}</div> }
    </section>

    @if (r(); as res) {
      <section class="card">
        <div class="row"><h3>2 · What the trend looks like</h3>
          <span class="ctl">
            <select [value]="patient()" (change)="setPatient($any($event.target).value)">@for (p of series()?.patients ?? []; track p) { <option [value]="p" [selected]="p === patient()">{{ p }}</option> }</select>
            <button class="seg" [class.on]="range() === 'full'" (click)="range.set('full')">Whole period</button>
            <button class="seg" [class.on]="range() === 'oct'" (click)="range.set('oct'); patient.set('P003'); load()">1–12 Oct (P003)</button>
          </span></div>
        <p class="muted">Red dots = a limit was crossed. {{ patient() === 'P003' && range() === 'oct' ? 'No reading before 11 October crossed the limit - the warning was in the direction.' : '' }}</p>
        <div class="charts">
          <app-line-chart [labels]="labels()" [series]="spo2Series()" [lines]="[{ y: res.spo2Limit, label: 'SpO2 limit', color: '#dc2626' }]" [dots]="spo2Dots()" [marks]="deviceMarks()" [height]="170" />
          <app-line-chart [labels]="labels()" [series]="sbpSeries()" [lines]="[{ y: res.sbpLimit, label: 'BP limit', color: '#dc2626' }]" [dots]="sbpDots()" [marks]="deviceMarks()" [height]="170" />
          <app-line-chart [labels]="labels()" [series]="hrSeries()" [marks]="deviceMarks()" [height]="150" />
        </div>
        @if (deviceMarks().length) { <p class="muted">Purple dashed line = device replaced: a jump there may come from the device, not the patient.</p> }
      </section>


      <section class="card">
        <h3>3 · Data gaps found and what was done</h3>
        <table>
          <thead><tr><th>Gap</th><th class="n">Found</th><th>Safe handling</th></tr></thead>
          <tbody>@for (g of res.gaps; track g.gap) { <tr><td>{{ g.gap }}</td><td class="n"><b>{{ g.found }}</b></td><td>{{ g.action }}</td></tr> }</tbody>
        </table>
      </section>

      <section class="card">
        <h3>4 · Features: what we know on the evening of {{ res.example.date }} ({{ res.example.patient }})</h3>
        <table>
          <thead><tr><th>Feature</th><th class="n">Today</th><th class="n">Average of previous 7 days</th><th class="n">Change</th></tr></thead>
          <tbody>
            @for (f of res.example.rows; track f.feature) { <tr><td>{{ f.feature }}</td><td class="n">{{ f.today }}</td><td class="n">{{ f.avg7 }}</td><td class="n"><b [class.up]="f.change > 0" [class.down]="f.change < 0">{{ f.change > 0 ? '+' : '' }}{{ f.change }}</b></td></tr> }
            <tr><td>Risk status today</td><td class="n">{{ res.example.riskToday }}</td><td></td><td></td></tr>
          </tbody>
        </table>
        <p class="muted">The <b>change</b> column compares the patient with their own normal. Features use the past only.</p>
      </section>


      <section class="card">
        <h3>5 · Baseline vs models (counted on the test period)</h3>
        <p class="callout">{{ res.example.patient }} on {{ res.example.date }}: baseline predicts <b>{{ res.example.baselinePrediction }}</b>, actual next day <b>{{ res.example.actual }}</b>, logistic regression <b>{{ (res.example.modelProbability * 100).toFixed(0) }}%</b>. {{ res.example.note }}</p>
        <div class="split"><div class="bar"><span class="train" [style.flex]="res.split.trainRows">Train · {{ res.split.trainFrom }} → {{ res.split.trainTo }}</span><span class="test" [style.flex]="res.split.testRows">Test · {{ res.split.testFrom }} → {{ res.split.testTo }}</span></div></div>
        <p class="muted">Only <b>{{ res.testRiskDays }}</b> of {{ res.split.testRows }} test days were risk days: always saying "no risk" already scores <b>{{ res.alwaysNoRiskAccuracy }}%</b> accuracy yet catches nobody.</p>
        <div class="mats">
          @for (m of matrices(); track m.key) {
            <div class="mat">
              <h4>{{ m.name }}</h4>
              @if (m.thr !== null) {
                <label class="slider">Flag when probability ≥ <b>{{ m.thr.toFixed(2) }}</b>
                  <input type="range" min="0.05" max="0.95" step="0.05" [value]="m.thr" (input)="setThr(m.key, +$any($event.target).value)" /></label>
              }
              <table class="cm"><tr><th></th><th>Risk happened</th><th>No risk happened</th></tr>
                <tr><th>Flagged</th><td class="tp">{{ m.tp }}<small>correct (TP)</small></td><td class="fp">{{ m.fp }}<small>false alarms (FP)</small></td></tr>
                <tr><th>Not flagged</th><td class="fn">{{ m.fn }}<small>missed (FN)</small></td><td class="tn">{{ m.tn }}<small>correct (TN)</small></td></tr></table>
              <ul class="meas">
                <li><span>Recall <small>real risk days caught</small></span><b>{{ m.recall }}%</b></li>
                <li><span>Precision <small>flags that were right</small></span><b>{{ m.precision }}%</b></li>
                <li><span>Accuracy <small>all predictions right</small></span><b>{{ m.accuracy }}%</b></li>
              </ul>
            </div>
          }
        </div>
        @if (story(); as s) { <p class="callout">{{ s }}</p> }
        
      </section>

      <section class="card">
        <h3>6 · Review list for the evening of {{ res.reviewDate }}</h3>
        <p class="muted">Logistic-regression probability at or above the threshold above.</p>
        <table>
          <thead><tr><th>Patient</th><th class="n">Probability</th><th class="n">HR</th><th class="n">SBP</th><th class="n">SpO2</th><th>Why flagged</th></tr></thead>
          <tbody>
            @for (x of flagged(); track x.patient) { <tr><td><b>{{ x.patient }}</b></td><td class="n">{{ (x.probability * 100).toFixed(0) }}%</td><td class="n">{{ x.hrToday }}</td><td class="n">{{ x.sbpToday }}</td><td class="n">{{ x.spo2Today }}</td><td>{{ x.reasons.join('; ') }}</td></tr> }
            @if (!flagged().length) { <tr><td colspan="6" class="muted">No patient above the threshold.</td></tr> }
          </tbody>
        </table>
      </section>
    } @else if (loading()) { <section class="card"><p class="muted">Training the models on the synthetic file…</p></section> }
  `,
  styles: [`
    :host { display: block; }
    .card { background: #fff; border: 1px solid #e8eaf0; border-radius: 14px; padding: 14px 18px; margin-bottom: 14px; }
    .hero { border-left: 4px solid #6366f1; } h2 { margin: 0 0 6px; font-size: 18px; } h3 { margin: 0 0 8px; font-size: 15px; } h4 { margin: 12px 0 6px; font-size: 13px; }
    p { font-size: 13.5px; line-height: 1.5; margin: 6px 0; } .muted { color: #6b7280; font-size: 12.5px; } code { background: #eef0f6; padding: 1px 6px; border-radius: 5px; font-size: 12px; }
    .steps { margin: 6px 0; padding-left: 20px; font-size: 13px; color: #374151; } .warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 7px 12px; border-radius: 10px; }
    .callout { background: #eef2ff; border: 1px solid #c7d2fe; color: #312e81; padding: 8px 12px; border-radius: 10px; }
    .thr { display: flex; gap: 14px; align-items: flex-end; flex-wrap: wrap; } .thr label { display: grid; gap: 3px; font-size: 12px; color: #4b5563; }
    input[type=number], select { border: 1px solid #d5d9e4; border-radius: 8px; padding: 7px 9px; font: inherit; width: 120px; } select { width: auto; }
    button { font: inherit; cursor: pointer; } .primary { border: 0; background: #4f46e5; color: #fff; border-radius: 10px; padding: 8px 16px; font-weight: 600; } .primary:disabled { background: #a5b4fc; }
    .err { margin-top: 8px; background: #fef2f2; color: #991b1b; padding: 8px 12px; border-radius: 10px; font-size: 13px; }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; } .ctl { display: flex; gap: 6px; align-items: center; }
    .seg { border: 1px solid #d5d9e4; background: #fff; border-radius: 8px; padding: 6px 11px; font-size: 12.5px; } .seg.on { background: #4f46e5; color: #fff; border-color: #4f46e5; }
    .charts { display: grid; gap: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; } th { text-align: left; font-size: 11.5px; color: #6b7280; padding: 6px 8px; border-bottom: 1px solid #e8eaf0; } td { padding: 7px 8px; border-bottom: 1px solid #f0f1f6; vertical-align: top; }
    .n { text-align: right; } .tag { font-size: 11px; padding: 2px 9px; border-radius: 99px; background: #eef0f4; color: #4b5563; } .tag.req { background: #fee2e2; color: #991b1b; font-weight: 600; }
    .up { color: #b91c1c; } .down { color: #1d4ed8; }
    .split .bar { display: flex; height: 30px; border-radius: 8px; overflow: hidden; font-size: 11.5px; color: #fff; margin-top: 8px; } .split span { display: flex; align-items: center; padding: 0 10px; white-space: nowrap; overflow: hidden; }
    .train { background: #6366f1; } .test { background: #f59e0b; }
    .mats { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; } .mat { border: 1px solid #e8eaf0; border-radius: 12px; padding: 10px 12px; }
    .slider { display: block; font-size: 11.5px; color: #4b5563; margin: 4px 0 8px; } .slider input { width: 100%; }
    .cm th { font-size: 10.5px; } .cm td { text-align: center; font-size: 20px; font-weight: 700; border: 1px solid #fff; border-radius: 8px; } .cm small { display: block; font-size: 10px; font-weight: 400; color: #4b5563; }
    .tp { background: #dcfce7; } .tn { background: #f0fdf4; } .fp { background: #fef3c7; } .fn { background: #fee2e2; }
    .meas { list-style: none; margin: 8px 0 0; padding: 0; font-size: 12.5px; } .meas li { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px dashed #eef0f6; } .meas small { color: #9ca3af; margin-left: 4px; }
    .weights { display: grid; gap: 4px; font-size: 12px; } .weights div { display: grid; grid-template-columns: 130px 1fr 50px; gap: 8px; align-items: center; } .weights i { height: 8px; background: #ef4444; border-radius: 4px; display: block; } .weights i.neg { background: #3b82f6; }
    a { color: #4338ca; }
  `],
})
export class HssRiskComponent implements OnInit {
  private api = inject(ApiService);
  readonly Math = Math;
  readonly csv = `${API_BASE}/forecast/files/hss_patient_readings.csv`;

  r = signal<HssResult | null>(null);
  series = signal<PatientSeries | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);
  spo2Input = signal(92);
  sbpInput = signal(160);
  patient = signal('P003');
  range = signal<'full' | 'oct'>('oct');
  private thr = signal<Record<string, number>>({});

  async ngOnInit(): Promise<void> { await this.apply(); }

  async apply(): Promise<void> {
    this.loading.set(true); this.error.set(null);
    try {
      const res = await firstValueFrom(this.api.getHss(this.spo2Input(), this.sbpInput()));
      this.r.set(res);
      this.thr.set(Object.fromEntries(res.models.filter(m => m.key !== 'baseline').map(m => [m.key, m.defaultThreshold])));
      await this.load();
    } catch (e: unknown) {
      this.error.set((e as { error?: { error?: string } })?.error?.error ?? 'Could not reach the API. Is the backend running on port 5080 (restart it to get the Day 4 endpoints)?');
    }
    this.loading.set(false);
  }

  async load(): Promise<void> {
    const res = this.r(); if (!res) return;
    this.series.set(await firstValueFrom(this.api.getHssSeries(this.patient(), res.spo2Limit, res.sbpLimit)));
  }

  setPatient(p: string): void { this.patient.set(p); this.load(); }
  setThr(key: string, v: number): void { this.thr.update(t => ({ ...t, [key]: v })); }

  // ------------------------------------------------------------------ chart data
  private days = computed(() => {
    const s = this.series(); if (!s) return [];
    return this.range() === 'oct' ? s.days.filter(d => d.date >= '2026-10-01' && d.date <= '2026-10-12') : s.days;
  });
  labels = computed(() => this.days().map(d => d.date));
  spo2Series = computed<ChartSeries[]>(() => [{ name: 'SpO2 (%)', color: '#2563eb', values: this.days().map(d => d.spo2) }]);
  sbpSeries = computed<ChartSeries[]>(() => [{ name: 'Systolic BP (mmHg)', color: '#d97706', values: this.days().map(d => d.sbp) }]);
  hrSeries = computed<ChartSeries[]>(() => [{ name: 'Heart rate (bpm)', color: '#059669', values: this.days().map(d => d.hr) }]);
  spo2Dots = computed<(ChartDot & { label?: string })[]>(() => this.days().flatMap((d, i) => d.risk && d.spo2 !== null ? [{ x: i, y: d.spo2, color: '#dc2626', label: 'Risk day' }] : []));
  sbpDots = computed<(ChartDot & { label?: string })[]>(() => this.days().flatMap((d, i) => d.risk && d.sbp !== null ? [{ x: i, y: d.sbp, color: '#dc2626', label: 'Risk day' }] : []));
  deviceMarks = computed<ChartMark[]>(() => this.days().flatMap((d, i, a) => i > 0 && d.device !== a[i - 1].device ? [{ x: i, color: '#7c3aed' }] : []));

  // ------------------------------------------------------------------ results
  matrices = computed<Matrix[]>(() => {
    const res = this.r(); if (!res) return [];
    return res.models.map((m, mi) => {
      const thr = mi === 0 ? null : (this.thr()[m.key] ?? m.defaultThreshold);
      let tp = 0, fp = 0, fn = 0, tn = 0;
      for (const t of res.test) {
        const pred = thr === null ? t.b : t.pr[mi - 1] >= thr ? 1 : 0;
        if (t.y === 1 && pred === 1) tp++; else if (t.y === 0 && pred === 1) fp++; else if (t.y === 1) fn++; else tn++;
      }
      const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((100 * a) / b));
      return { key: m.key, name: m.name, description: m.description, thr, tp, fp, fn, tn, recall: pct(tp, tp + fn), precision: pct(tp, tp + fp), accuracy: pct(tp + tn, tp + fp + fn + tn) };
    });
  });

  story = computed(() => {
    const [b, lr] = this.matrices(); if (!b || !lr) return '';
    return `The model is not simply "better". Compared with the baseline, logistic regression missed ${lr.fn} risk days instead of ${b.fn}, but raised ${lr.fp} false alarms instead of ${b.fp}. ` +
      `Too many false alarms tire staff, so the clinicians should decide which balance is safe - move the slider to see the trade-off.`;
  });

  flagged = computed(() => {
    const res = this.r(); const t = this.thr()['lr'] ?? 0.5;
    return res ? res.review.filter(x => x.probability >= t) : [];
  });
}
