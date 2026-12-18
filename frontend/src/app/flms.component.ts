import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { ChartLine, ChartMark, ChartSeries, LineChartComponent } from './line-chart.component';
import { ActionRow, AskResult, BacktestResult, FlmsUser, PortfolioRow, ProjectDetail, RunResult, SafetyInfo, WeeklySummary } from './flms.models';

type View = 'compare' | 'summary' | 'ask' | 'accuracy' | 'safety';
interface Msg { q: string; res?: AskResult; error?: string; pending: boolean; }

const MAP: [string, string, string][] = [
  ['1 · Find out early that a project is over budget', 'AI final cost vs approved budget, forecast every night', 'Forecast comparison'],
  ['2 · A realistic finish date', 'AI finish date vs the planned one', 'Forecast comparison'],
  ['3 · Forecasts in minutes, not hours', 'Run the nightly forecast for the whole portfolio', 'Run button (shows milliseconds)'],
  ['4 · Same logic everywhere, assumptions written out', 'Assumptions list under each forecast', 'Forecast comparison → project'],
  ['5 · Risks turned into days and dollars', 'Probability × impact for every risk', 'Forecast comparison → project'],
  ['6 · Corrective actions the PM can accept, edit or reject', 'Suggested actions with expected saving', 'Forecast comparison → project'],
  ['7 · Weekly red / amber summary for BU heads', 'Red / amber / green per business unit', 'Weekly summary'],
  ['8 · Ask "Why is Project X late?"', 'Chat answered from that project\'s data, with sources', 'Ask the agent'],
  ['9 · AI numbers never mixed with approved numbers', 'Separate tables; approved-data fingerprint unchanged after a run', 'Data safety'],
  ['10 · Each client organisation only sees its own data', 'One database per tenant; switch identity to check', 'Data safety'],
];

@Component({
  selector: 'app-flms',
  standalone: true,
  imports: [LineChartComponent],
  template: `
    <div class="wrap">
      <header class="top">
        <div>
          <h1>FLMS · Project forecasting agent</h1>
          <p class="sub">Compare what the <b>PM forecasts</b> with what the <b>AI forecasts</b> for the <b>finish date</b> and the <b>final cost</b> of every project. Data date: <b>{{ date(asOf()) }}</b>.</p>
        </div>
        <div class="who">
          <label>Signed in as
            <select (change)="setUser($any($event.target).value)">
              @for (u of users(); track u.id) { <option [value]="u.id" [selected]="u.id === userId()">{{ u.name }} · {{ u.role }} · {{ u.tenantName }}</option> }
            </select></label>
          @if (user(); as u) { <small>{{ u.scope }}</small> <span class="db">🗄 {{ u.dbFile }}</span> }
        </div>
      </header>

      <details class="map">
        <summary>📋 The 10 problems → where to see the solution in this demo</summary>
        <table><thead><tr><th>Problem → solution</th><th>What you will see</th><th>Where</th></tr></thead>
          <tbody>@for (m of map; track m[0]) { <tr><td>{{ m[0] }}</td><td>{{ m[1] }}</td><td><b>{{ m[2] }}</b></td></tr> }</tbody></table>
      </details>

      <div class="bar">
        <nav>
          <button [class.on]="view() === 'compare'" (click)="view.set('compare')">⚖ Forecast comparison</button>
          <button [class.on]="view() === 'summary'" (click)="setView('summary')">🚦 Weekly summary</button>
          <button [class.on]="view() === 'ask'" (click)="view.set('ask')">💬 Ask the agent</button>
          <button [class.on]="view() === 'accuracy'" (click)="setView('accuracy')">🎯 Forecast accuracy</button>
          <button [class.on]="view() === 'safety'" (click)="setView('safety')">🔒 Data safety</button>
        </nav>
        <button class="primary" (click)="run()" [disabled]="running()">{{ running() ? 'Running…' : '🌙 Run nightly forecast now' }}</button>
      </div>

      @if (runInfo(); as r) {
        <div class="run" [class.bad]="!r.approvedUnchanged">
          Nightly run for <b>{{ r.tenant }}</b>: <b>{{ r.projects }}</b> projects forecast in <b>{{ r.milliseconds }} ms</b> · {{ r.aiForecastsWritten }} AI forecasts and {{ r.actionsWritten }} suggested actions written ·
          approved data <b>{{ r.approvedUnchanged ? 'unchanged ✓' : 'CHANGED ✗' }}</b> <code>{{ r.approvedBefore }} → {{ r.approvedAfter }}</code>
        </div>
      }
      @if (error()) { <div class="err">{{ error() }}</div> }

      <!-- ==================================================== COMPARE -->
      @if (view() === 'compare') {
        <section class="card">
          <h3>Plan vs PM forecast vs AI forecast</h3>
          <p class="muted">Approved plan = what was approved. PM forecast = the manual number from the PM's spreadsheet. AI forecast = the agent's number (risk-adjusted). Click a project.</p>
          <div class="scroll">
          <table class="big">
            <thead>
              <tr><th rowspan="2">Project</th><th rowspan="2">Status</th><th rowspan="2" class="n">Done</th><th colspan="2" class="g1">Approved</th><th colspan="2" class="g2">PM forecast (manual)</th><th colspan="2" class="g3">AI forecast</th><th colspan="2">AI vs approved</th><th colspan="2">AI vs PM</th></tr>
              <tr><th class="g1">Finish</th><th class="n g1">Budget</th><th class="g2">Finish</th><th class="n g2">Final cost</th><th class="g3">Finish</th><th class="n g3">Final cost</th><th class="n">Days</th><th class="n">Cost</th><th class="n">Days</th><th class="n">Cost</th></tr>
            </thead>
            <tbody>
              @for (r of rows(); track r.code) {
                <tr [class.sel]="selected() === r.code" (click)="select(r.code)">
                  <td><b>{{ r.name }}</b><small>{{ r.code }} · {{ r.bu }} · {{ r.pm }}</small></td>
                  <td><span class="rag" [class]="r.rag">{{ r.rag }}</span></td><td class="n">{{ r.percentComplete }}%</td>
                  <td class="g1">{{ date(r.plannedEnd) }}</td><td class="n g1">{{ money(r.budget) }}</td>
                  <td class="g2">{{ date(r.pmEnd) }}</td><td class="n g2">{{ money(r.pmCost) }}</td>
                  <td class="g3"><b>{{ date(r.aiEnd) }}</b></td><td class="n g3"><b>{{ money(r.aiCost) }}</b></td>
                  <td class="n" [class.bad]="r.aiDelayDays > 7">{{ sd(r.aiDelayDays) }}</td><td class="n" [class.bad]="r.aiOverPct > 3">{{ sm(r.aiOver) }} <small>{{ r.aiOverPct > 0 ? '+' : '' }}{{ r.aiOverPct }}%</small></td>
                  <td class="n gap" [class.bad]="r.gapEndDays > 7">{{ sd(r.gapEndDays) }}</td><td class="n gap" [class.bad]="r.gapCost > r.budget * 0.03">{{ sm(r.gapCost) }}</td>
                </tr>
              }
              @if (!rows().length) { <tr><td colspan="13" class="muted">No projects in your scope.</td></tr> }
            </tbody>
          </table>
          </div>
        </section>

        @if (detail(); as d) {
          <section class="card">
            <div class="row"><h3>{{ d.row.name }} <small class="code">{{ d.row.code }} · {{ d.row.bu }} · PM {{ d.row.pm }}</small></h3><span class="rag big" [class]="d.row.rag">{{ d.row.rag }}</span></div>
            <div class="trio">
              <div class="t1"><small>Approved plan</small><b>{{ date(d.row.plannedEnd) }}</b><b>{{ moneyFull(d.row.budget) }}</b><span class="muted">budget · {{ date(d.row.plannedStart) }} start</span></div>
              <div class="t2"><small>PM forecast (manual)</small><b>{{ date(d.row.pmEnd) }}</b><b>{{ moneyFull(d.row.pmCost) }}</b>
                <span class="inc" [class.bad]="d.row.pmDelayDays > 7 || d.row.pmOver > 0">{{ sd(d.row.pmDelayDays) }} · {{ sm(d.row.pmOver) }} vs approved</span><span class="muted">“{{ d.row.pmNote }}” · updated {{ date(d.row.pmAsOf) }}</span></div>
              <div class="t3"><small>AI forecast</small><b>{{ date(d.row.aiEnd) }}</b><b>{{ moneyFull(d.row.aiCost) }}</b>
                <span class="inc" [class.bad]="d.row.aiDelayDays > 7 || d.row.aiOverPct > 3">{{ sd(d.row.aiDelayDays) }} · {{ sm(d.row.aiOver) }} ({{ d.row.aiOverPct }}%) vs approved</span>
                <span class="muted">before risks: {{ date(d.row.aiBaseEnd) }} · {{ moneyFull(d.row.aiBaseCost) }}</span></div>
            </div>
            <p class="callout">The AI expects the project to cost <b>{{ moneyFull(Math.abs(d.row.gapCost)) }} {{ d.row.gapCost >= 0 ? 'more' : 'less' }}</b> and finish <b>{{ Math.abs(d.row.gapEndDays) }} days {{ d.row.gapEndDays >= 0 ? 'later' : 'earlier' }}</b> than the PM's forecast.</p>

            <h4>Cumulative cost: plan, earned, actual and the two forecasts</h4>
            <app-line-chart [labels]="labels()" [series]="series()" [lines]="budgetLine()" [marks]="marks()" [height]="260" />
            <p class="muted">Vertical lines: planned finish (grey), PM finish (orange), AI finish (pink). Red dashed line = approved budget.</p>

            <h4>Assumptions (the same logic runs on every project)</h4>
            <ol class="assume">@for (a of d.assumptions; track a) { <li>{{ a }}</li> }</ol>
          </section>

          <section class="card">
            <h3>Risks turned into days and dollars</h3>
            <table>
              <thead><tr><th>Risk</th><th>Owner</th><th>Status</th><th class="n">Probability</th><th class="n">Impact</th><th class="n">Expected days</th><th class="n">Expected cost</th></tr></thead>
              <tbody>
                @for (r of d.risks; track r.title) { <tr><td><b>{{ r.title }}</b></td><td>{{ r.owner }}</td><td>{{ r.status }}</td><td class="n">{{ (r.probability * 100).toFixed(0) }}%</td><td class="n">{{ r.impactDays }} d · {{ moneyFull(r.impactCost) }}</td><td class="n"><b>{{ r.expectedDays }}</b></td><td class="n"><b>{{ moneyFull(r.expectedCost) }}</b></td></tr> }
                <tr class="tot"><td colspan="5">Total added to the AI forecast</td><td class="n">{{ d.row.riskDays }} days</td><td class="n">{{ moneyFull(d.row.riskCost) }}</td></tr>
              </tbody>
            </table>
          </section>

          <section class="card">
            <h3>Suggested corrective actions <small class="muted">— the PM accepts, edits or rejects; the approved plan is never changed</small></h3>
            @if (!d.actions.length) { <p class="muted">This project is on track: no action suggested.</p> }
            @for (a of d.actions; track a.id) {
              <div class="act" [class.done]="a.decision !== 'Pending'">
                <div class="row"><b>{{ a.title }}</b>
                  <span class="dec" [class]="a.decision">{{ a.decision }}@if (a.decidedBy) { · {{ a.decidedBy }} }</span></div>
                <p>{{ a.editedText ?? a.detail }}</p>
                <small class="muted">Based on: {{ a.basis }}</small>
                <div class="chips"><span class="chip">saves ≈ {{ a.savesDays }} days</span><span class="chip">{{ a.savesCost >= 0 ? 'saves ≈ ' + moneyFull(a.savesCost) : 'costs ≈ ' + moneyFull(-a.savesCost) }}</span></div>
                @if (a.decision === 'Pending' && d.canDecide) {
                  @if (editingId() === a.id) {
                    <textarea [value]="editText()" (input)="editText.set($any($event.target).value)" rows="2" placeholder="Write the action as you want it"></textarea>
                    <div class="btns"><button class="primary small" (click)="decide(a, 'Edited')" [disabled]="!editText().trim()">Save edited action</button><button class="ghost" (click)="editingId.set(null)">Cancel</button></div>
                  } @else {
                    <div class="btns"><button class="ok" (click)="decide(a, 'Accepted')">✓ Accept</button><button class="ghost" (click)="startEdit(a)">✎ Edit</button><button class="no" (click)="decide(a, 'Rejected')">✕ Reject</button></div>
                  }
                } @else if (a.decision === 'Pending') { <p class="muted">Only the project manager (or the PMO) can decide.</p> }
              </div>
            }
          </section>

          <section class="card">
            <h3>Milestones and activities: planned vs actual progress</h3>
            <table>
              <thead><tr><th>Milestone</th><th>Activity</th><th>Planned</th><th class="n">Plan %</th><th class="n">Actual %</th><th class="n">Plan cost</th><th class="n">Actual cost</th><th class="n">CPI</th></tr></thead>
              <tbody>
                @for (a of d.activities; track $index) {
                  <tr [class.behind]="a.behind"><td>{{ a.milestone }}</td><td>{{ a.name }} @if (a.critical) { <span class="crit">critical</span> }</td><td>{{ date(a.plannedStart) }} → {{ date(a.plannedEnd) }}</td>
                    <td class="n">{{ a.plannedPct }}%</td><td class="n"><b>{{ a.actualPct }}%</b></td><td class="n">{{ money(a.plannedCost) }}</td><td class="n">{{ money(a.actualCost) }}</td><td class="n" [class.bad]="a.cpi < 0.95 && a.actualCost > 0">{{ a.cpi.toFixed(2) }}</td></tr>
                }
              </tbody>
            </table>
            <p class="muted">Highlighted rows are more than 8 points behind plan.</p>
          </section>
        }
      }

      <!-- ==================================================== WEEKLY SUMMARY -->
      @if (view() === 'summary' && summary(); as s) {
        <section class="card">
          <h3>Weekly red / amber summary · week ending {{ date(s.asOf) }}</h3>
          <p class="muted">{{ s.audience }}. Based on the AI forecast against the approved plan: <b>Red</b> = more than 10% over budget or more than 30 days late; <b>Amber</b> = more than 3% or 7 days; otherwise green.</p>
          <div class="bus">
            @for (b of s.bus; track b.bu) {
              <div class="bu">
                <div class="row"><h4>{{ b.bu }}</h4><span><span class="rag Red">{{ b.red }}</span> <span class="rag Amber">{{ b.amber }}</span> <span class="rag Green">{{ b.green }}</span></span></div>
                @for (p of b.attention; track p.code) {
                  <div class="att"><span class="rag" [class]="p.rag">{{ p.rag }}</span> <b>{{ p.name }}</b> <small>{{ p.code }} · PM {{ p.pm }}</small><p>{{ p.reason }}</p></div>
                }
                @if (!b.attention.length) { <p class="muted">All projects green.</p> }
              </div>
            }
          </div>
        </section>
      }

      <!-- ==================================================== ASK -->
      @if (view() === 'ask') {
        <section class="card">
          <h3>Ask the agent about a project</h3>
          <p class="muted">Answers come from the project data of <b>{{ user()?.tenantName }}</b> only, with the sources shown. Try the last chip: that project belongs to another client.</p>
          <div class="chat">
            @for (m of messages(); track $index) {
              <div class="q">{{ m.q }}</div>
              <div class="a" [class]="m.res?.status ?? ''">
                @if (m.pending) { <div class="dots"><i></i><i></i><i></i></div> }
                @else if (m.error) { <div class="err">{{ m.error }}</div> }
                @else { @if (m.res; as r) {
                  <span class="badge" [class]="r.status">{{ r.status === 'answered' ? '✔ Answered from project data' : r.status === 'not_found' ? '⛔ Not available to you' : '❓ Which one?' }}</span>
                  <div class="text">{{ r.answer }}</div>
                  @if (r.sources.length) { <details><summary>Sources ({{ r.sources.length }})</summary><ul>@for (x of r.sources; track x) { <li>{{ x }}</li> }</ul></details> }
                } }
              </div>
            }
            @if (!messages().length) { <p class="muted">No questions yet.</p> }
          </div>
          <div class="chips">@for (c of quick(); track c) { <button class="chip" (click)="ask(c)" [disabled]="asking()">{{ c }}</button> }</div>
          <form (submit)="$event.preventDefault(); ask()">
            <input name="q" [value]="question()" (input)="question.set($any($event.target).value)" placeholder="e.g. Why is Orion Highway Upgrade late?" autocomplete="off" [disabled]="asking()" />
            <button class="primary" type="submit" [disabled]="asking() || !question().trim()">Ask</button>
          </form>
        </section>
      }

      <!-- ==================================================== ACCURACY -->
      @if (view() === 'accuracy' && backtest(); as b) {
        <section class="card">
          <h3>Who forecasts better? Back-test on finished projects</h3>
          <p class="muted">For each finished project: the PM's forecast and the forecast the agent <b>would have made on the same day</b> (half-way through), compared with what really happened. Error = forecast − actual.</p>
          <div class="kpis">
            <div><small>Final cost error (average)</small><b class="pm">PM {{ b.pmCostMape }}%</b><b class="ai">AI {{ b.aiCostMape }}%</b></div>
            <div><small>Finish date error (average)</small><b class="pm">PM {{ b.pmDaysMae }} days</b><b class="ai">AI {{ b.aiDaysMae }} days</b></div>
          </div>
          <table>
            <thead><tr><th>Project</th><th>Forecast made on</th><th>Actual finish</th><th class="n">Actual cost</th><th class="n">PM: date error</th><th class="n">PM: cost error</th><th class="n">AI: date error</th><th class="n">AI: cost error</th></tr></thead>
            <tbody>@for (r of b.rows; track r.code) { <tr><td><b>{{ r.name }}</b><small>{{ r.code }}</small></td><td>{{ date(r.evalDate) }}</td><td>{{ date(r.actualEnd) }}</td><td class="n">{{ money(r.actualCost) }}</td>
              <td class="n" [class.win]="Math.abs(r.pmDaysError) < Math.abs(r.aiDaysError)">{{ sd(r.pmDaysError) }}</td><td class="n" [class.win]="Math.abs(r.pmCostErrorPct) < Math.abs(r.aiCostErrorPct)">{{ r.pmCostErrorPct }}%</td>
              <td class="n" [class.win]="Math.abs(r.aiDaysError) < Math.abs(r.pmDaysError)">{{ sd(r.aiDaysError) }}</td><td class="n" [class.win]="Math.abs(r.aiCostErrorPct) < Math.abs(r.pmCostErrorPct)">{{ r.aiCostErrorPct }}%</td></tr> }</tbody>
          </table>
          <p class="muted">Green = closer to what really happened. Synthetic data: this shows how to check the agent, not a guarantee for your portfolio.</p>
        </section>
      }

      <!-- ==================================================== SAFETY -->
      @if (view() === 'safety' && safety(); as s) {
        <section class="card">
          <h3>One database per client organisation</h3>
          <p>You are signed in to <b>{{ s.tenantName }}</b>. Every request opens <code>{{ s.dbFile }}</code> and nothing else: there is no query that can reach another client's data. Switch identity (top right) to Contoso Energy or Fabrikam Telecom to see a different database.</p>
          <div class="probe">
            <b>Try to read another client's project:</b>
            <input [value]="probe()" (input)="probe.set($any($event.target).value)" />
            <button class="ghost" (click)="tryProbe()">Open it</button>
            @for (c of s.otherTenantSampleCodes; track c) { <button class="chip" (click)="probe.set(c)">{{ c }}</button> }
            @if (probeResult()) { <span class="probeRes">{{ probeResult() }}</span> }
          </div>
        </section>
        <section class="card">
          <h3>AI forecasts are stored apart from approved numbers</h3>
          <table>
            <thead><tr><th>Table</th><th>Who changes it</th><th class="n">Rows</th></tr></thead>
            <tbody>@for (t of s.tables; track t.name) { <tr [class.ai]="t.kind.startsWith('Written')"><td>{{ t.name }}</td><td><span class="kind" [class.w]="t.kind.startsWith('Written')">{{ t.kind }}</span></td><td class="n">{{ t.rows }}</td></tr> }</tbody>
          </table>
          <p class="callout">Fingerprint of all approved tables: <code>{{ s.approvedChecksum }}</code>. Press <b>Run nightly forecast now</b> and compare: it stays the same, because the agent only writes AI forecasts and suggested actions.
            @if (s.lastRun) { Last run: {{ s.lastRun.runAt }} ({{ s.lastRun.milliseconds }} ms, approved data {{ s.lastRun.approvedUnchanged ? 'unchanged ✓' : 'changed ✗' }}). }</p>
        </section>
      }
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; background: #f1f3f9; }
    .wrap { max-width: 1250px; margin: 0 auto; padding: 14px 18px 40px; }
    .top { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; align-items: flex-start; margin-bottom: 10px; }
    h1 { margin: 0 0 4px; font-size: 20px; } .sub { margin: 0; font-size: 13.5px; color: #4b5563; max-width: 640px; line-height: 1.5; }
    .who { display: grid; gap: 4px; font-size: 12.5px; color: #4b5563; } .who select { margin-left: 6px; border: 1px solid #d5d9e4; border-radius: 8px; padding: 7px 9px; font: inherit; max-width: 360px; }
    .db { background: #1f2937; color: #e5e7eb; border-radius: 8px; padding: 3px 10px; font-size: 12px; justify-self: start; font-family: ui-monospace, Consolas, monospace; }
    .map { background: #fff; border: 1px solid #e8eaf0; border-radius: 12px; padding: 8px 14px; margin-bottom: 10px; } .map summary { cursor: pointer; font-weight: 600; font-size: 13.5px; }
    .bar { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; } nav { display: flex; gap: 6px; flex-wrap: wrap; }
    nav button { border: 1px solid #d5d9e4; background: #fff; border-radius: 10px; padding: 8px 14px; font: inherit; font-weight: 600; cursor: pointer; color: #4b5563; } nav button.on { background: #4f46e5; color: #fff; border-color: #4f46e5; }
    button { font: inherit; cursor: pointer; } .primary { border: 0; background: #4f46e5; color: #fff; border-radius: 10px; padding: 9px 16px; font-weight: 600; } .primary:disabled { background: #a5b4fc; cursor: default; } .primary.small { padding: 6px 12px; font-size: 13px; }
    .ghost { border: 1px solid #d5d9e4; background: #fff; border-radius: 8px; padding: 6px 12px; } .ok { border: 0; background: #16a34a; color: #fff; border-radius: 8px; padding: 6px 14px; font-weight: 600; } .no { border: 0; background: #dc2626; color: #fff; border-radius: 8px; padding: 6px 14px; font-weight: 600; }
    .run { background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 10px; padding: 8px 14px; font-size: 13px; margin-bottom: 10px; } .run.bad { background: #fef2f2; border-color: #fecaca; color: #991b1b; } .run code { margin-left: 6px; }
    .err { background: #fef2f2; color: #991b1b; padding: 8px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 10px; }
    .card { background: #fff; border: 1px solid #e8eaf0; border-radius: 14px; padding: 14px 18px; margin-bottom: 14px; } h3 { margin: 0 0 6px; font-size: 15px; } h4 { margin: 14px 0 6px; font-size: 13px; }
    .muted { color: #6b7280; font-size: 12.5px; } p { font-size: 13.5px; line-height: 1.5; margin: 6px 0; } code { background: #eef0f6; padding: 1px 6px; border-radius: 5px; font-size: 12px; } .code { font-weight: 400; color: #6b7280; font-size: 12.5px; margin-left: 6px; }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .scroll { overflow-x: auto; } table { width: 100%; border-collapse: collapse; font-size: 13px; } th { text-align: left; font-size: 11.5px; color: #6b7280; padding: 6px 8px; border-bottom: 1px solid #e8eaf0; white-space: nowrap; } td { padding: 7px 8px; border-bottom: 1px solid #f0f1f6; vertical-align: top; }
    td small { display: block; color: #9ca3af; font-size: 11px; } .n { text-align: right; white-space: nowrap; }
    .big th[colspan] { text-align: center; border-bottom: 0; padding-bottom: 0; } .big tbody tr { cursor: pointer; } .big tbody tr:hover { background: #f7f8fc; } .big tr.sel { background: #eef2ff; }
    .g1 { background: #f8fafc; } .g2 { background: #fffbeb; } .g3 { background: #fdf2f8; } .gap { font-weight: 600; } .bad { color: #b91c1c; font-weight: 600; } .win { background: #dcfce7; font-weight: 700; }
    .rag { font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 99px; } .rag.Red { background: #fee2e2; color: #991b1b; } .rag.Amber { background: #fef3c7; color: #92400e; } .rag.Green { background: #dcfce7; color: #166534; } .rag.big { font-size: 13px; padding: 4px 14px; }
    .trio { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 8px 0; } .trio > div { border-radius: 12px; padding: 10px 14px; display: grid; gap: 2px; border: 1px solid #e8eaf0; } .trio small { color: #6b7280; font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; } .trio b { font-size: 19px; }
    .t1 { background: #f8fafc; } .t2 { background: #fffbeb; } .t3 { background: #fdf2f8; } .inc { font-size: 12.5px; font-weight: 600; color: #166534; } .inc.bad { color: #b91c1c; }
    .callout { background: #eef2ff; border: 1px solid #c7d2fe; color: #312e81; padding: 8px 12px; border-radius: 10px; }
    .assume { margin: 4px 0 0; padding-left: 20px; font-size: 13px; line-height: 1.55; color: #374151; } tr.tot td { font-weight: 700; background: #f7f8fc; } tr.behind { background: #fef2f2; } .crit { font-size: 10px; background: #fee2e2; color: #991b1b; border-radius: 99px; padding: 1px 7px; margin-left: 4px; }
    .act { border: 1px solid #e8eaf0; border-radius: 12px; padding: 10px 14px; margin: 8px 0; } .act.done { background: #f7f8fc; } .act p { margin: 4px 0; }
    .dec { font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 99px; background: #e5e7eb; } .dec.Accepted { background: #dcfce7; color: #166534; } .dec.Rejected { background: #fee2e2; color: #991b1b; } .dec.Edited { background: #dbeafe; color: #1e40af; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 6px 0; } .chip { background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; border-radius: 99px; padding: 3px 11px; font-size: 12px; } button.chip { cursor: pointer; } button.chip:disabled { opacity: .5; }
    .btns { display: flex; gap: 8px; margin-top: 6px; } textarea { width: 100%; border: 1px solid #d5d9e4; border-radius: 10px; padding: 8px 10px; font: inherit; margin-top: 6px; }
    .bus { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; } .bu { border: 1px solid #e8eaf0; border-radius: 12px; padding: 10px 14px; } .bu h4 { margin: 0; } .att { border-top: 1px dashed #e8eaf0; padding: 8px 0; font-size: 13px; } .att p { margin: 2px 0 0; color: #4b5563; font-size: 12.5px; }
    .chat { display: grid; gap: 8px; margin: 8px 0; } .q { justify-self: end; background: linear-gradient(135deg,#6366f1,#7c3aed); color: #fff; padding: 8px 14px; border-radius: 14px 14px 4px 14px; max-width: 80%; font-size: 14px; }
    .a { justify-self: start; background: #fff; border: 1px solid #e8eaf0; border-left: 4px solid #22c55e; border-radius: 4px 14px 14px 14px; padding: 10px 14px; max-width: 92%; } .a.not_found { border-left-color: #ef4444; } .a.clarify { border-left-color: #f59e0b; }
    .badge { font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 99px; background: #dcfce7; color: #166534; } .badge.not_found { background: #fee2e2; color: #991b1b; } .badge.clarify { background: #fef3c7; color: #92400e; }
    .text { white-space: pre-wrap; font-size: 14px; line-height: 1.55; margin-top: 6px; } .a details { margin-top: 6px; font-size: 12px; color: #6b7280; } .a ul { margin: 4px 0 0; padding-left: 18px; }
    .dots { display: flex; gap: 4px; } .dots i { width: 7px; height: 7px; border-radius: 50%; background: #9ca3af; animation: b 1.2s infinite; } .dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; } @keyframes b { 50% { transform: translateY(-5px); opacity: .5; } }
    form { display: flex; gap: 8px; margin-top: 8px; } form input { flex: 1; border: 1px solid #d5d9e4; border-radius: 12px; padding: 10px 14px; font: inherit; outline: none; } form input:focus { border-color: #6366f1; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; margin: 8px 0 12px; } .kpis > div { border: 1px solid #e8eaf0; border-radius: 12px; padding: 10px 14px; display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; } .kpis small { width: 100%; color: #6b7280; font-size: 12px; }
    .kpis b { font-size: 20px; } .kpis .pm { color: #b45309; } .kpis .ai { color: #be185d; }
    .probe { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 8px; } .probe input { border: 1px solid #d5d9e4; border-radius: 8px; padding: 7px 10px; font: inherit; width: 110px; } .probeRes { background: #fef2f2; color: #991b1b; padding: 5px 12px; border-radius: 8px; font-size: 13px; }
    .kind { font-size: 11.5px; padding: 2px 10px; border-radius: 99px; background: #e0e7ff; color: #3730a3; } .kind.w { background: #fce7f3; color: #9d174d; } tr.ai td { background: #fdf2f8; }
    @media (max-width: 900px) { .trio { grid-template-columns: 1fr; } }
  `],
})
export class FlmsComponent implements OnInit {
  private api = inject(ApiService);
  readonly Math = Math;
  readonly map = MAP;

  users = signal<FlmsUser[]>([]);
  userId = signal('nw.pmo');
  view = signal<View>('compare');
  rows = signal<PortfolioRow[]>([]);
  selected = signal<string | null>(null);
  detail = signal<ProjectDetail | null>(null);
  summary = signal<WeeklySummary | null>(null);
  backtest = signal<BacktestResult | null>(null);
  safety = signal<SafetyInfo | null>(null);
  runInfo = signal<RunResult | null>(null);
  running = signal(false);
  error = signal<string | null>(null);
  editingId = signal<number | null>(null);
  editText = signal('');
  messages = signal<Msg[]>([]);
  question = signal('');
  asking = signal(false);
  probe = signal('CT-201');
  probeResult = signal<string | null>(null);

  user = computed(() => this.users().find(u => u.id === this.userId()) ?? null);
  asOf = computed(() => this.detail()?.asOf ?? '2026-12-18');

  async ngOnInit(): Promise<void> {
    try { this.users.set(await firstValueFrom(this.api.flmsUsers())); await this.reload(); }
    catch { this.error.set('Could not reach the API. Restart the backend (port 5080) to get the Day 5 endpoints.'); }
  }

  async setUser(id: string): Promise<void> { this.userId.set(id); this.messages.set([]); this.runInfo.set(null); this.probeResult.set(null); await this.reload(); }

  async reload(): Promise<void> {
    this.error.set(null);
    try {
      const rows = await firstValueFrom(this.api.flmsProjects(this.userId()));
      this.rows.set(rows);
      const keep = rows.find(r => r.code === this.selected());
      await this.select(keep ? keep.code : (rows.find(r => r.rag === 'Red') ?? rows[0])?.code ?? null);
      this.summary.set(null); this.backtest.set(null); this.safety.set(null);
      if (this.view() !== 'compare' && this.view() !== 'ask') await this.setView(this.view());
    } catch { this.error.set('Could not load the portfolio.'); }
  }

  async select(code: string | null): Promise<void> {
    this.selected.set(code); this.editingId.set(null);
    if (!code) { this.detail.set(null); return; }
    try { this.detail.set(await firstValueFrom(this.api.flmsProject(code, this.userId()))); } catch { this.detail.set(null); }
  }

  async setView(v: View): Promise<void> {
    this.view.set(v);
    try {
      if (v === 'summary' && !this.summary()) this.summary.set(await firstValueFrom(this.api.flmsSummary(this.userId())));
      if (v === 'accuracy' && !this.backtest()) this.backtest.set(await firstValueFrom(this.api.flmsBacktest(this.userId())));
      if (v === 'safety') this.safety.set(await firstValueFrom(this.api.flmsSafety(this.userId())));
    } catch { this.error.set('Could not load this view.'); }
  }

  async run(): Promise<void> {
    this.running.set(true); this.error.set(null);
    try {
      this.runInfo.set(await firstValueFrom(this.api.flmsRun(this.userId())));
      await this.reload();
      if (this.view() === 'safety') this.safety.set(await firstValueFrom(this.api.flmsSafety(this.userId())));
    } catch { this.error.set('The nightly run failed.'); }
    this.running.set(false);
  }

  // ------------------------------------------------------------------ actions
  startEdit(a: ActionRow): void { this.editingId.set(a.id); this.editText.set(a.detail); }
  async decide(a: ActionRow, decision: 'Accepted' | 'Edited' | 'Rejected'): Promise<void> {
    try {
      const row = await firstValueFrom(this.api.flmsDecision(a.id, this.userId(), decision, decision === 'Edited' ? this.editText() : undefined));
      this.detail.update(d => d && { ...d, actions: d.actions.map(x => (x.id === row.id ? row : x)) });
      this.editingId.set(null);
    } catch (e: unknown) { this.error.set((e as { error?: { error?: string } })?.error?.error ?? 'Could not save the decision.'); }
  }

  // ------------------------------------------------------------------ chat
  quick = computed(() => {
    const top = this.rows().find(r => r.rag === 'Red') ?? this.rows()[0];
    const n = top?.name ?? 'Orion Highway Upgrade';
    return [`Why is ${n} late?`, `How much will ${n} cost in the end?`, `What are the risks of ${n}?`, `What should we do about ${n}?`, 'Which projects are red?', 'Why is Project Orion Solar Park late?'];
  });

  async ask(text?: string): Promise<void> {
    const q = (text ?? this.question()).trim(); if (!q || this.asking()) return;
    const msg: Msg = { q, pending: true };
    this.messages.update(m => [...m, msg]); this.question.set(''); this.asking.set(true);
    const set = (x: Msg) => this.messages.update(m => m.map(y => (y === msg ? x : y)));
    try { set({ ...msg, pending: false, res: await firstValueFrom(this.api.flmsAsk(this.userId(), q)) }); }
    catch { set({ ...msg, pending: false, error: 'Could not reach the API.' }); }
    this.asking.set(false);
  }

  async tryProbe(): Promise<void> {
    try { await firstValueFrom(this.api.flmsProject(this.probe().trim(), this.userId())); this.probeResult.set('Opened (this project is in your own organisation).'); }
    catch (e: unknown) { this.probeResult.set('404 · ' + ((e as { error?: { error?: string } })?.error?.error ?? 'not found')); }
  }

  // ------------------------------------------------------------------ chart
  private curve = computed(() => this.detail()?.curve ?? []);
  labels = computed(() => this.curve().map(c => c.week));
  series = computed<ChartSeries[]>(() => [
    { name: 'Planned (PV)', color: '#9ca3af', values: this.curve().map(c => c.pv) },
    { name: 'Earned value', color: '#2563eb', values: this.curve().map(c => c.ev), dashed: true },
    { name: 'Actual spend', color: '#111827', values: this.curve().map(c => c.ac), width: 2.4 },
    { name: 'AI forecast', color: '#ec4899', values: this.curve().map(c => c.aiForecast), width: 2.4 },
    { name: 'PM forecast', color: '#f59e0b', values: this.curve().map(c => c.pmForecast), dashed: true, width: 2.2 },
  ]);
  budgetLine = computed<ChartLine[]>(() => { const d = this.detail(); return d ? [{ y: d.row.budget, label: 'Approved budget', color: '#dc2626' }] : []; });
  marks = computed<ChartMark[]>(() => {
    const d = this.detail(); if (!d) return [];
    const idx = (date: string) => { const i = this.curve().findIndex(c => c.week >= date); return i < 0 ? this.curve().length - 1 : i; };
    return [{ x: idx(d.row.plannedEnd), color: '#6b7280' }, { x: idx(d.row.pmEnd), color: '#f59e0b' }, { x: idx(d.row.aiEnd), color: '#ec4899' }];
  });

  // ------------------------------------------------------------------ formatting
  date(s: string): string { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  money(v: number): string { const a = Math.abs(v); const s = a >= 1e6 ? `$${(a / 1e6).toFixed(2)}M` : `$${Math.round(a / 1000)}K`; return v < 0 ? '-' + s : s; }
  moneyFull(v: number): string { return (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US'); }
  sd(n: number): string { return (n > 0 ? '+' : '') + n + ' d'; }
  sm(v: number): string { return (v > 0 ? '+' : v < 0 ? '-' : '') + this.money(Math.abs(v)); }
}
