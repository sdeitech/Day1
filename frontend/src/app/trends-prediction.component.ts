import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ForecastService, EssResult, HssResult } from './forecast.service';

const W = 640, H = 210, PL = 38, PR = 10, PT = 12, PB = 26;

interface Axis { min: number; max: number; ticks: number[]; }

/** 16 Dec assignment: trends and prediction. HSS = tomorrow-risk flags, ESS = flower demand forecast. */
@Component({
  selector: 'app-trends-prediction',
  standalone: true,
  template: `
    <div class="wrap">
      <section class="hero">
        <div class="kicker">Assignment - 16 Dec 2026</div>
        <h1>Trends and prediction: HSS and ESS use cases</h1>
        <p>Past records show patterns, and those patterns help us prepare for tomorrow. HSS uses patient readings to flag health risk,
          ESS uses sales history to forecast flower demand. Both datasets are synthetic - no real patients or sales.</p>
        <div class="seg">
          <button [class.on]="mode() === 'hss'" (click)="mode.set('hss')">HSS - remote patient monitoring</button>
          <button [class.on]="mode() === 'ess'" (click)="mode.set('ess')">ESS - flower demand forecasting</button>
        </div>
      </section>

      @if (error()) { <div class="banner">{{ error() }}</div> }

      <details class="card ideas">
        <summary>The idea behind both use cases</summary>
        <p>One number on its own says little. An SpO2 of 93 could be normal for one patient and a warning for another; the direction tells us more than the reading.
          Selling 90 roses on a Saturday means little until we know what a usual Saturday looks like.</p>
        <table class="t">
          <thead><tr><th>Part</th><th>Meaning</th><th>HSS example</th><th>ESS example</th></tr></thead>
          <tbody>
            <tr><td>Trend</td><td>Slow movement up or down</td><td>Heart rate rising over a week</td><td>Sales growing through the year</td></tr>
            <tr><td>Seasonality</td><td>A pattern that repeats</td><td>Heart rate higher in the afternoon</td><td>More flowers sold at weekends</td></tr>
            <tr><td>Event</td><td>A one-time or yearly jump</td><td>An illness lasting several days</td><td>Valentine's Day, Diwali</td></tr>
            <tr><td>Noise</td><td>Random variation with no meaning</td><td>Small differences between two readings</td><td>A few more or fewer customers</td></tr>
          </tbody>
        </table>
        <p class="hint">A good model learns the first three and ignores the fourth. Feature = an input the model uses; target = the answer we predict;
          baseline = a simple rule to beat; training data = older data; test data = newer data kept aside; data leakage = using information that would not be known at prediction time.</p>
      </details>

      @if (mode() === 'hss') {
        @if (hss(); as r) {
          <section class="card">
            <h2>Use case 1: HSS, remote patient monitoring</h2>
            <p class="lead">Every evening the system predicts which patients may cross a risk threshold tomorrow, so a clinician can review them first.
              Target <code>{{ r.summary.target }}</code>. These limits are a training rule only; in real use clinicians set them.</p>
            <div class="stats">
              <div><b>{{ r.summary.patients }}</b><span>patients</span></div>
              <div><b>{{ r.summary.rawRows }}</b><span>raw readings</span></div>
              <div><b>{{ r.summary.trainRows }}</b><span>training patient-days ({{ r.summary.trainRisk }} risk)</span></div>
              <div><b>{{ r.summary.testRows }}</b><span>test patient-days ({{ r.summary.testRisk }} risk)</span></div>
            </div>
            <div class="src">
              <div><b>Data source:</b> {{ r.summary.source }}
                @if (r.summary.source !== demoName) { <button class="lnk" (click)="reset('hss')">Reset to demo data</button> }</div>
              <div class="acts">
                <a class="btn" [href]="sample('hss')" download>Download sample CSV</a>
                <label class="btn pri">Use my own CSV<input type="file" accept=".csv,text/csv" hidden (change)="upload('hss', $event)" /></label>
              </div>
              <div class="hint">Columns: patient_id, timestamp, heart_rate, systolic_bp, spo2 (optional device_id). Needs 14+ days.</div>
              @if (uploadMsg()) { <div class="err">{{ uploadMsg() }}</div> }
              @for (w of r.summary.warnings; track w) { <div class="warn">{{ w }}</div> }
            </div>
          </section>

          <section class="card">
            <div class="head">
              <h3>What the trend looks like</h3>
              <div class="ctl">
                <label>Patient
                  <select (change)="pickPatient($any($event.target).value)">
                    @for (p of r.patients; track p) { <option [value]="p" [selected]="p === r.patientId">{{ p }}</option> }
                  </select>
                </label>
                <label>Signal
                  <select (change)="metric.set($any($event.target).value)">
                    <option value="spo2" [selected]="metric() === 'spo2'">SpO2 (%)</option>
                    <option value="sbp" [selected]="metric() === 'sbp'">Systolic BP (mmHg)</option>
                  </select>
                </label>
              </div>
            </div>
            <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart" role="img" aria-label="Daily average of the selected signal for the selected patient">
              @for (t of hssAxis().ticks; track t) {
                <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="yy(t, hssAxis())" [attr.y2]="yy(t, hssAxis())" class="grid" />
                <text [attr.x]="PL - 6" [attr.y]="yy(t, hssAxis()) + 4" class="ax" text-anchor="end">{{ t }}</text>
              }
              <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="yy(limit(), hssAxis())" [attr.y2]="yy(limit(), hssAxis())" class="limit" />
              <text [attr.x]="PL + 4" [attr.y]="yy(limit(), hssAxis()) + (metric() === 'spo2' ? 13 : -4)" class="lim">Training threshold: {{ metric() === 'spo2' ? 'below 92%' : '160 or more' }}</text>
              <path [attr.d]="hssPath()" class="ln" />
              @for (p of hssPoints(); track p.date) {
                <circle [attr.cx]="p.x" [attr.cy]="p.y" r="2.6" [class.bad]="p.bad" class="dot"><title>{{ p.date }}: {{ p.v }}</title></circle>
              }
              <text [attr.x]="PL" [attr.y]="H - 6" class="ax">{{ r.series[0].date }}</text>
              <text [attr.x]="W - PR" [attr.y]="H - 6" class="ax" text-anchor="end">{{ r.series[r.series.length - 1].date }}</text>
            </svg>
            <p class="hint">Daily average for {{ r.patientId }}. Red dots are days on the wrong side of the limit. The warning is usually in the direction of the trend, not in any one value.
              Try P003: it drifts down for days before crossing 92%.</p>
          </section>

          <section class="card">
            <div class="head">
              <h3>Baseline vs model on the test dates ({{ r.summary.test }})</h3>
              <label class="ctl">Flag when probability is at least <b>{{ r.threshold }}</b>
                <input type="range" min="0.1" max="0.9" step="0.05" [value]="r.threshold" (change)="pickThreshold(+$any($event.target).value)" />
              </label>
            </div>
            <div class="two">
              <div>
                <h4>Baseline: same status as today</h4>
                <table class="cm"><thead><tr><th></th><th>Risk happened</th><th>No risk</th></tr></thead>
                  <tbody><tr><th>Flagged</th><td class="ok">{{ r.baseline.tp }} correct (TP)</td><td class="bad">{{ r.baseline.fp }} false alarms (FP)</td></tr>
                  <tr><th>Not flagged</th><td class="bad">{{ r.baseline.fn }} missed (FN)</td><td class="ok">{{ r.baseline.tn }} correct (TN)</td></tr></tbody></table>
              </div>
              <div>
                <h4>Model: logistic regression</h4>
                <table class="cm"><thead><tr><th></th><th>Risk happened</th><th>No risk</th></tr></thead>
                  <tbody><tr><th>Flagged</th><td class="ok">{{ r.model.tp }} correct (TP)</td><td class="bad">{{ r.model.fp }} false alarms (FP)</td></tr>
                  <tr><th>Not flagged</th><td class="bad">{{ r.model.fn }} missed (FN)</td><td class="ok">{{ r.model.tn }} correct (TN)</td></tr></tbody></table>
              </div>
            </div>
            <table class="t">
              <thead><tr><th>Measure</th><th>Question it answers</th><th>Model</th><th>Baseline</th></tr></thead>
              <tbody>
                <tr><td>Recall</td><td>Of all real risk days, how many did we catch?</td><td><b>{{ r.modelMetrics.recall }}%</b></td><td>{{ r.baselineMetrics.recall }}%</td></tr>
                <tr><td>Precision</td><td>Of all flags, how many were right?</td><td><b>{{ r.modelMetrics.precision }}%</b></td><td>{{ r.baselineMetrics.precision }}%</td></tr>
                <tr><td>Accuracy</td><td>Of all predictions, how many were right?</td><td><b>{{ r.modelMetrics.accuracy }}%</b></td><td>{{ r.baselineMetrics.accuracy }}%</td></tr>
              </tbody>
            </table>
            <div class="note"><b>How to read the result.</b> {{ r.conclusion }}</div>
          </section>

          <section class="card">
            <h3>Flagged for clinician review tomorrow <small>(readings up to {{ r.flagDate }})</small></h3>
            @if (r.flagged.length === 0) {
              <p class="hint">No patient reaches the current threshold. Lower the threshold above to see more flags.</p>
            } @else {
              <table class="t">
                <thead><tr><th>Patient</th><th>Probability</th><th>HR</th><th>Systolic BP</th><th>SpO2</th><th>Why</th></tr></thead>
                <tbody>@for (f of r.flagged; track f.patientId) {
                  <tr><td><b>{{ f.patientId }}</b></td><td>{{ f.probability }}</td><td>{{ f.hr }}</td><td>{{ f.sbp }}</td><td>{{ f.spo2 }}</td><td>{{ f.reason }}</td></tr>
                }</tbody>
              </table>
            }
            <div class="warn">{{ r.disclaimer }}</div>
          </section>

          <div class="two">
            <section class="card">
              <h3>Features: one row = one patient on one day</h3>
              @if (r.example; as e) {
                <p class="hint">{{ e.patientId }} on the evening of {{ e.date }}:</p>
                <table class="t">
                  <thead><tr><th>Feature</th><th>Today</th><th>Average of previous 7 days</th><th>Change</th></tr></thead>
                  <tbody>
                    <tr><td>Heart rate (bpm)</td><td>{{ e.today[0] }}</td><td>{{ e.avg7[0] }}</td><td>{{ e.change[0] }}</td></tr>
                    <tr><td>Systolic BP (mmHg)</td><td>{{ e.today[1] }}</td><td>{{ e.avg7[1] }}</td><td>{{ e.change[1] }}</td></tr>
                    <tr><td>SpO2 (%)</td><td>{{ e.today[2] }}</td><td>{{ e.avg7[2] }}</td><td>{{ e.change[2] }}</td></tr>
                    <tr><td>Risk status today</td><td>{{ e.riskToday }}</td><td></td><td></td></tr>
                  </tbody>
                </table>
                <p class="hint">The change column compares the patient with their own normal, not with other people. Tomorrow's actual risk: {{ e.riskTomorrow }}.
                  {{ e.baselineHit ? 'The baseline copies today, so it predicts risk here.' : 'The baseline predicts no risk because no limit was crossed today, so it misses the first risk day.' }}</p>
              }
              <h4>Learned weights (standardised features)</h4>
              <div class="bars">@for (w of r.weights; track w.feature) {
                <div class="bar"><span>{{ w.feature }}</span><i [style.width.%]="barW(w.weight, 1.5)" [class.neg]="w.weight < 0"></i><b>{{ w.weight }}</b></div>
              }</div>
            </section>
            <section class="card">
              <h3>Data gaps found and handled</h3>
              <table class="t sm">
                <thead><tr><th>Gap</th><th>Count</th><th>Safe handling</th></tr></thead>
                <tbody>@for (g of r.gaps; track g.gap) { <tr><td>{{ g.gap }}<small>{{ g.whyItMatters }}</small></td><td><b>{{ g.count }}</b></td><td>{{ g.safeHandling }}</td></tr> }</tbody>
              </table>
              <h4>Split by time, never by shuffling</h4>
              <p class="hint">Train on {{ r.summary.train }}, test on {{ r.summary.test }}. A random split would mix future days into training, so the score would look good in class and fail in real use.</p>
            </section>
          </div>
        } @else if (!error()) { <p class="hint">Training the models...</p> }
      }

      @if (mode() === 'ess') {
        @if (ess(); as r) {
          <section class="card">
            <h2>Use case 2: ESS, flower demand forecasting</h2>
            <p class="lead">Every evening the system predicts how many of each flower will sell tomorrow, so the manager can order the right amount.
              Flowers last only a few days: order too many and they are thrown away, order too few and customers leave without buying.
              Target <code>{{ r.summary.target }}</code>.</p>
            <div class="stats">
              <div><b>{{ r.summary.flowers }}</b><span>flowers</span></div>
              <div><b>{{ r.summary.rawRows }}</b><span>raw rows</span></div>
              <div><b>{{ r.summary.trainRows }}</b><span>training rows</span></div>
              <div><b>{{ r.summary.testRows }}</b><span>test rows ({{ r.summary.stockoutDays }} stockout days in all data)</span></div>
            </div>
            <div class="src">
              <div><b>Data source:</b> {{ r.summary.source }}
                @if (r.summary.source !== demoName) { <button class="lnk" (click)="reset('ess')">Reset to demo data</button> }</div>
              <div class="acts">
                <a class="btn" [href]="sample('ess')" download>Download sample CSV</a>
                <label class="btn pri">Use my own CSV<input type="file" accept=".csv,text/csv" hidden (change)="upload('ess', $event)" /></label>
              </div>
              <div class="hint">Columns: date, flower, units_sold (optional opening_stock, stockout_flag, promotion, price, units_wasted). Needs 60+ days.</div>
              @if (uploadMsg()) { <div class="err">{{ uploadMsg() }}</div> }
              @for (w of r.summary.warnings; track w) { <div class="warn">{{ w }}</div> }
            </div>
          </section>

          <section class="card">
            <div class="head">
              <h3>What the trend looks like</h3>
              <label class="ctl">Flower
                <select (change)="pickFlower($any($event.target).value)">
                  @for (f of r.flowers; track f) { <option [value]="f" [selected]="f === r.flower">{{ f }}</option> }
                </select>
              </label>
            </div>
            <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart" role="img" aria-label="Average units sold per weekday">
              @for (t of dowAxis().ticks; track t) {
                <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="yy(t, dowAxis())" [attr.y2]="yy(t, dowAxis())" class="grid" />
                <text [attr.x]="PL - 6" [attr.y]="yy(t, dowAxis()) + 4" class="ax" text-anchor="end">{{ t }}</text>
              }
              @for (d of r.dowAverages; track d.day; let i = $index) {
                <rect [attr.x]="PL + 14 + i * 80" [attr.y]="yy(d.avg, dowAxis())" width="48" [attr.height]="yy(dowAxis().min, dowAxis()) - yy(d.avg, dowAxis())" [class.peak]="i >= 5" class="bar-r" />
                <text [attr.x]="PL + 38 + i * 80" [attr.y]="yy(d.avg, dowAxis()) - 4" class="ax" text-anchor="middle">{{ d.avg }}</text>
                <text [attr.x]="PL + 38 + i * 80" [attr.y]="H - 8" class="ax" text-anchor="middle">{{ d.day }}</text>
              }
            </svg>
            <p class="hint">Average {{ r.flower.toLowerCase() }}s sold per weekday. Weekends are the peak. The data also has yearly jumps: roses before Valentine's Day (8-14 Feb) and marigolds before Diwali.</p>
          </section>

          <section class="card">
            <h3>Forecast vs actual on the test dates ({{ r.summary.test }})</h3>
            <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart" role="img" aria-label="Actual units, model forecast and baseline for the test period">
              @for (t of seriesAxis().ticks; track t) {
                <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="yy(t, seriesAxis())" [attr.y2]="yy(t, seriesAxis())" class="grid" />
                <text [attr.x]="PL - 6" [attr.y]="yy(t, seriesAxis()) + 4" class="ax" text-anchor="end">{{ t }}</text>
              }
              <path [attr.d]="seriesPath('baseline')" class="ln base" />
              <path [attr.d]="seriesPath('actual')" class="ln act" />
              <path [attr.d]="seriesPath('forecast')" class="ln fc" />
              <text [attr.x]="PL" [attr.y]="H - 6" class="ax">{{ r.series[0].date }}</text>
              <text [attr.x]="W - PR" [attr.y]="H - 6" class="ax" text-anchor="end">{{ r.series[r.series.length - 1].date }}</text>
            </svg>
            <div class="legend"><span class="k act"></span>Actual <span class="k fc"></span>Model <span class="k base"></span>Baseline (same day last week)</div>
          </section>

          <section class="card">
            <h3>Baseline vs model: size of the error</h3>
            <table class="t">
              <thead><tr><th>Flower</th><th>Baseline MAE</th><th>Model MAE</th><th>Baseline WAPE</th><th>Model WAPE</th><th>Error cut</th></tr></thead>
              <tbody>
                <tr class="total"><td><b>All flowers</b></td><td>{{ r.baseline.mae }}</td><td><b>{{ r.model.mae }}</b></td><td>{{ r.baseline.wape }}%</td><td><b>{{ r.model.wape }}%</b></td><td><b>{{ r.improvementPct }}%</b></td></tr>
                @for (f of r.perFlower; track f.flower) {
                  <tr><td>{{ f.flower }}</td><td>{{ f.baseline.mae }}</td><td>{{ f.model.mae }}</td><td>{{ f.baseline.wape }}%</td><td>{{ f.model.wape }}%</td><td>{{ f.improvementPct }}%</td></tr>
                }
              </tbody>
            </table>
            <p class="hint">MAE = average units we were wrong by. WAPE = total error as a share of total sales (a small example: errors 5, 6, 4 on sales 150 = MAE 5, WAPE 10%).</p>
            <div class="note"><b>How to read the result.</b> {{ r.conclusion }}</div>
          </section>

          <section class="card">
            <h3>Tomorrow's forecast <small>(from history up to {{ r.summary.end }})</small></h3>
            <table class="t">
              <thead><tr><th>Flower</th><th>Date</th><th>Model forecast</th><th>Same day last week</th><th>Avg of last 7 days</th><th>Note</th></tr></thead>
              <tbody>@for (t of r.tomorrow; track t.flower) {
                <tr><td><b>{{ t.flower }}</b></td><td>{{ t.date }}</td><td><b>{{ t.forecast || '-' }}</b></td><td>{{ t.baseline || '-' }}</td><td>{{ t.last7Avg || '-' }}</td><td>{{ t.note }}</td></tr>
              }</tbody>
            </table>
            <p class="hint">The manager compares the forecast with current stock and decides the order.</p>
          </section>

          <div class="two">
            <section class="card">
              <h3>Features: one row = one flower on one day</h3>
              <p class="hint">{{ r.exampleTitle }}:</p>
              <table class="t sm">
                <thead><tr><th>Feature</th><th>Value</th><th>What it tells the model</th></tr></thead>
                <tbody>@for (e of r.example; track e.name) { <tr><td>{{ e.name }}</td><td>{{ e.value ?? '-' }}</td><td>{{ e.meaning }}</td></tr> }</tbody>
              </table>
              <p class="hint">Do not use Saturday's units wasted or stockout flag to predict Saturday's sales: they are known only after the shop closes.</p>
              @if (r.stockout; as s) { <div class="warn"><b>Stockout example.</b> {{ s.note }}</div> }
            </section>
            <section class="card">
              <h3>Data gaps found and handled</h3>
              <table class="t sm">
                <thead><tr><th>Gap</th><th>Count</th><th>Safe handling</th></tr></thead>
                <tbody>@for (g of r.gaps; track g.gap) { <tr><td>{{ g.gap }}<small>{{ g.whyItMatters }}</small></td><td><b>{{ g.count }}</b></td><td>{{ g.safeHandling }}</td></tr> }</tbody>
              </table>
              <h4>Split by time</h4>
              <p class="hint">Train on {{ r.summary.train }}, test on {{ r.summary.test }}. Ridge regression per flower; the baseline needs no learning.</p>
            </section>
          </div>
        } @else if (!error()) { <p class="hint">Training the models...</p> }
      }

      <section class="card steps">
        <h3>How both use cases are built: seven steps</h3>
        <ol>
          <li><b>Clean the data.</b> Remove duplicate rows, fix spellings, treat impossible values as missing.</li>
          <li><b>Write down every gap.</b> What was wrong, how many rows were affected and what was done (tables above).</li>
          <li><b>Create features from the past only.</b> For each row ask: would I know this at the time of prediction?</li>
          <li><b>Split by date.</b> Train on older data and test on newer data.</li>
          <li><b>Score the baseline.</b> This is the number to beat.</li>
          <li><b>Train the model and score it</b> on the same test dates.</li>
          <li><b>Compare and conclude.</b> Which is better, by how much, and what is still unresolved.</li>
        </ol>
        <p class="hint">Common leakage mistakes avoided here: shuffling before splitting (split by date instead); including the predicted day in a moving average (averages end the day before);
          using the predicted day's stockout flag; filling gaps with the whole-file average.</p>
      </section>
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; }
    .wrap { max-width: 1100px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; padding-bottom: 28px; }
    .hero { background: linear-gradient(135deg, #0f172a, #1e3a8a); color: #fff; border-radius: 16px; padding: 20px 24px; }
    .kicker { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; opacity: .75; }
    h1 { margin: 4px 0 8px; font-size: 22px; } .hero p { margin: 0 0 14px; font-size: 13.5px; line-height: 1.55; opacity: .9; max-width: 820px; }
    .seg { display: flex; gap: 8px; flex-wrap: wrap; }
    .seg button { border: 1px solid rgba(255,255,255,.35); background: transparent; color: #fff; padding: 8px 16px; border-radius: 99px; cursor: pointer; font: inherit; font-size: 13px; }
    .seg button.on { background: #fff; color: #0f172a; font-weight: 700; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 14px; font-size: 13px; border: 1px solid #fecaca; border-radius: 10px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; min-width: 0; }
    h2 { margin: 0 0 6px; font-size: 18px; } h3 { margin: 0 0 8px; font-size: 14.5px; } h3 small { font-weight: 400; color: var(--muted); } h4 { margin: 12px 0 6px; font-size: 13px; }
    .lead { margin: 0 0 10px; font-size: 13.5px; line-height: 1.55; color: #334155; }
    .hint { color: var(--muted); font-size: 12.5px; line-height: 1.5; margin: 8px 0 0; }
    code { background: #f1f5f9; padding: 1px 6px; border-radius: 5px; font-size: 12px; color: #334155; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .stats div { background: #f8fafc; border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; display: flex; flex-direction: column; }
    .stats b { font-size: 20px; } .stats span { font-size: 11.5px; color: var(--muted); }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 6px; } .head h3 { margin: 0; }
    .ctl { display: flex; gap: 12px; align-items: center; font-size: 12.5px; color: #475569; }
    .ctl label { display: flex; gap: 6px; align-items: center; }
    select { padding: 5px 8px; border: 1px solid var(--line); border-radius: 8px; font: inherit; background: #fff; }
    .chart { width: 100%; height: auto; display: block; }
    .grid { stroke: #e2e8f0; stroke-width: 1; } .ax { font-size: 10.5px; fill: #64748b; }
    .limit { stroke: #ef4444; stroke-width: 1.2; stroke-dasharray: 5 4; } .lim { font-size: 10.5px; fill: #b91c1c; }
    .ln { fill: none; stroke: #2563eb; stroke-width: 2; }
    .ln.act { stroke: #0f172a; } .ln.fc { stroke: #2563eb; } .ln.base { stroke: #f59e0b; stroke-dasharray: 4 3; stroke-width: 1.6; }
    .dot { fill: #2563eb; } .dot.bad { fill: #dc2626; }
    .bar-r { fill: #c4c4b8; } .bar-r.peak { fill: #2563eb; }
    .legend { display: flex; gap: 8px; align-items: center; font-size: 12px; color: #475569; flex-wrap: wrap; }
    .k { width: 18px; height: 3px; border-radius: 2px; display: inline-block; margin-left: 8px; } .k.act { background: #0f172a; } .k.fc { background: #2563eb; } .k.base { background: #f59e0b; }
    table.t { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
    .t th, .t td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
    .t th { background: #f8fafc; font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
    .t td small { display: block; color: var(--muted); font-size: 11.5px; }
    .t.sm { font-size: 12.5px; } .t tr.total td { background: #eff6ff; }
    table.cm { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    .cm th, .cm td { border: 1px solid var(--line); padding: 7px 8px; text-align: center; } .cm th { background: #f8fafc; font-weight: 600; }
    .cm td.ok { background: #f0fdf4; color: #166534; } .cm td.bad { background: #fef2f2; color: #991b1b; }
    .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
    .note { margin-top: 10px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 9px; padding: 9px 12px; font-size: 13px; line-height: 1.5; }
    .warn { margin-top: 10px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 9px; padding: 9px 12px; font-size: 12.5px; line-height: 1.5; }
    .bars { display: flex; flex-direction: column; gap: 4px; }
    .bar { display: grid; grid-template-columns: 150px 1fr 40px; gap: 8px; align-items: center; font-size: 12px; }
    .bar i { height: 8px; background: #2563eb; border-radius: 4px; display: block; } .bar i.neg { background: #f59e0b; } .bar b { text-align: right; }
    .ideas summary { cursor: pointer; font-weight: 600; font-size: 14px; }
    .src { margin-top: 12px; border-top: 1px dashed var(--line); padding-top: 10px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
    .acts { display: flex; gap: 8px; flex-wrap: wrap; }
    .btn { border: 1px solid var(--line); background: #fff; border-radius: 8px; padding: 6px 12px; font-size: 12.5px; cursor: pointer; color: #0f172a; text-decoration: none; }
    .btn:hover { background: #f1f5f9; } .btn.pri { background: var(--brand); border-color: var(--brand); color: #fff; } .btn.pri:hover { background: var(--brand-dark); }
    .lnk { border: 0; background: none; color: var(--brand-dark); cursor: pointer; text-decoration: underline; font-size: 12.5px; padding: 0 0 0 8px; }
    .err { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; border-radius: 8px; padding: 7px 11px; font-size: 12.5px; }
    .steps ol { margin: 4px 0 0; padding-left: 20px; font-size: 13px; line-height: 1.7; }
    @media (max-width: 900px) { .two { grid-template-columns: 1fr; } }
  `]
})
export class TrendsPredictionComponent implements OnInit {
  private api = inject(ForecastService);
  readonly W = W; readonly H = H; readonly PL = PL; readonly PR = PR;

  readonly mode = signal<'hss' | 'ess'>('hss');
  readonly hss = signal<HssResult | null>(null);
  readonly ess = signal<EssResult | null>(null);
  readonly error = signal('');
  readonly uploadMsg = signal('');
  readonly demoName = 'Built-in synthetic demo data';
  readonly metric = signal<'spo2' | 'sbp'>('spo2');
  private threshold = 0.5; private patient = 'P003'; private flower = 'Rose';

  readonly limit = computed(() => (this.metric() === 'spo2' ? 92 : 160));

  readonly hssValues = computed(() => (this.hss()?.series ?? []).map(p => (this.metric() === 'spo2' ? p.spo2 : p.sbp)));
  readonly hssAxis = computed<Axis>(() => {
    const v = this.hssValues().filter((x): x is number => x !== null);
    const lim = this.limit();
    return this.axis(Math.min(...v, lim) - 1, Math.max(...v, lim) + 1);
  });
  readonly hssPath = computed(() => this.path(this.hssValues(), this.hssAxis()));
  readonly hssPoints = computed(() => {
    const ax = this.hssAxis(); const s = this.hss()?.series ?? []; const spo2 = this.metric() === 'spo2';
    return s.map((p, i) => ({ p, v: spo2 ? p.spo2 : p.sbp, i })).filter(t => t.v !== null)
      .map(t => ({ date: t.p.date, v: t.v as number, x: this.xx(t.i, s.length), y: this.yy(t.v as number, ax), bad: spo2 ? (t.v as number) < 92 : (t.v as number) >= 160 }));
  });

  readonly dowAxis = computed<Axis>(() => this.axis(0, Math.max(...(this.ess()?.dowAverages ?? [{ avg: 100 }]).map(d => d.avg)) * 1.12));
  readonly seriesAxis = computed<Axis>(() => {
    const s = this.ess()?.series ?? [];
    const v = s.flatMap(p => [p.actual, p.forecast, p.baseline]);
    return this.axis(Math.max(0, Math.min(...v, 1000) - 5), Math.max(...v, 1) + 5);
  });

  ngOnInit(): void { this.loadHss(); this.loadEss(); }

  private fail(): void { this.error.set('Cannot reach the API at http://localhost:5080 - restart the backend so it includes the forecasting endpoints.'); }
  private loadHss(): void { this.api.hss(this.threshold, this.patient).subscribe({ next: r => { this.error.set(''); this.hss.set(r); }, error: () => this.fail() }); }
  private loadEss(): void { this.api.ess(this.flower).subscribe({ next: r => { this.error.set(''); this.ess.set(r); }, error: () => this.fail() }); }

  sample(kind: 'hss' | 'ess'): string { return this.api.sampleUrl(kind); }

  upload(kind: 'hss' | 'ess', ev: Event): void {
    const input = ev.target as HTMLInputElement; const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.uploadMsg.set('');
    this.api.upload(kind, file).subscribe({
      next: () => { kind === 'hss' ? this.loadHss() : this.loadEss(); },
      error: e => this.uploadMsg.set(e.status === 0 ? 'Cannot reach the API.' : (e.error?.error ?? 'Upload failed.'))
    });
  }

  reset(kind: 'hss' | 'ess'): void {
    this.uploadMsg.set('');
    this.api.reset(kind).subscribe({ next: () => { kind === 'hss' ? this.loadHss() : this.loadEss(); }, error: () => this.fail() });
  }

  pickPatient(p: string): void { this.patient = p; this.loadHss(); }
  pickThreshold(t: number): void { this.threshold = t; this.loadHss(); }
  pickFlower(f: string): void { this.flower = f; this.loadEss(); }

  barW(w: number, max: number): number { return Math.min(100, (Math.abs(w) / max) * 100); }

  // ---- tiny SVG chart helpers
  xx(i: number, n: number): number { return PL + (n <= 1 ? 0 : (i / (n - 1)) * (W - PL - PR)); }
  yy(v: number, a: Axis): number { return PT + (1 - (v - a.min) / (a.max - a.min || 1)) * (H - PT - PB); }
  private axis(min: number, max: number): Axis {
    const span = max - min; const step = span > 80 ? 20 : span > 30 ? 10 : span > 12 ? 5 : 2;
    const lo = Math.floor(min / step) * step; const hi = Math.ceil(max / step) * step;
    const ticks: number[] = []; for (let t = lo; t <= hi; t += step) ticks.push(t);
    return { min: lo, max: hi, ticks };
  }
  private path(vals: (number | null)[], a: Axis): string {
    let d = ''; let pen = false;
    vals.forEach((v, i) => { if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${this.xx(i, vals.length).toFixed(1)} ${this.yy(v, a).toFixed(1)} `; pen = true; });
    return d;
  }
  seriesPath(key: 'actual' | 'forecast' | 'baseline'): string {
    const s = this.ess()?.series ?? [];
    return this.path(s.map(p => p[key]), this.seriesAxis());
  }
}
