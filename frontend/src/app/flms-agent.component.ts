import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Action, AuditRow, ChatAnswer, FlmsMe, FlmsService, FlmsUser, Mail, MilestoneDetail, MilestoneRow, ProjectDetail, ProjectRow } from './flms.service';

type Section = 'portfolio' | 'milestones' | 'actions' | 'summaries' | 'ask' | 'brief';
interface ChatTurn { q: string; a?: ChatAnswer; error?: string; loading?: boolean; }

const USER_KEY = 'flms-user-id';
const CW = 640, CH = 230, PL = 52, PR = 12, PT = 12, PB = 26;

/** 18 Dec assignment: FLMS agentic AI. Forecasts, risks, corrective actions, weekly summaries and chat on multi-tenant dummy data. */
@Component({
  selector: 'app-flms-agent',
  standalone: true,
  template: `
    <div class="wrap">
      <section class="bar card">
        <div class="who">
          <label for="flms-user">Logged in as</label>
          <select id="flms-user" (change)="switchUser(+$any($event.target).value)">
            @for (u of users(); track u.id) { <option [value]="u.id" [selected]="u.id === userId()">{{ u.name }} - {{ roleLabel(u.role) }} ({{ u.tenantName }})</option> }
          </select>
        </div>
        @if (me(); as m) {
          <div class="org"><span class="badge">{{ roleLabel(m.user.role) }}</span> <b>{{ m.tenant }}</b>
            <span class="sub">{{ m.user.role === 'PM' ? 'sees own projects' : m.user.role === 'BUHead' ? 'sees ' + m.user.bu + ' projects' : 'sees all tenant projects' }} ({{ m.projects }})</span></div>
        }
        <div class="note">Demo sign-in: the server fixes your tenant and role from the login. The agent only reads your tenant, and AI forecasts are stored apart from approved numbers.</div>
      </section>

      @if (error()) { <div class="banner">{{ error() }}</div> }

      <nav class="sections">
        @for (s of sections; track s.id) { <button [class.on]="section() === s.id" (click)="open(s.id)">{{ s.label }}@if (s.id === 'actions' && pendingCount() > 0) { <i>{{ pendingCount() }}</i> }</button> }
      </nav>

      <!-- ================= PORTFOLIO ================= -->
      @if (section() === 'portfolio') {
        <section class="card">
          <div class="head">
            <h3>Portfolio <small>AI forecast next to the approved numbers</small></h3>
            <div class="ctl">
              @if (me()?.canRunAgent) { <button class="btn pri" (click)="runAgent()" [disabled]="running()">{{ running() ? 'Running...' : 'Run nightly agent now' }}</button> }
              @else { <span class="hint">The agent runs every night. Admins can also run it on demand.</span> }
            </div>
          </div>
          @if (me()?.lastRun; as r) {
            <div class="run">
              Last run <b>{{ r.runId }}</b> ({{ r.trigger }}): {{ r.projects }} projects checked in {{ r.durationMs }} ms, {{ r.newActions }} new suggested actions.
              <span class="ok" [class.bad]="!r.approvedUnchanged">{{ r.approvedUnchanged ? 'Approved data unchanged (checksum ' + r.checksumAfter + ')' : 'APPROVED DATA CHANGED' }}</span>
            </div>
          }
          <div class="kpis">
            <div class="k red"><b>{{ count('Red') }}</b><span>red</span></div>
            <div class="k amber"><b>{{ count('Amber') }}</b><span>amber</span></div>
            <div class="k green"><b>{{ count('Green') }}</b><span>green</span></div>
            <div class="k"><b>{{ m(totalBudget()) }}</b><span>approved budget</span></div>
            <div class="k"><b>{{ m(totalEac()) }}</b><span>AI forecast cost (not approved)</span></div>
          </div>
          <div class="scroll">
          <table class="t">
            <thead>
              <tr><th rowspan="2">Project</th><th rowspan="2">Status</th><th colspan="2" class="grpA">Approved</th><th colspan="3" class="grpB">AI forecast (not approved)</th><th rowspan="2">Open actions</th></tr>
              <tr><th class="grpA">Budget</th><th class="grpA">Planned finish</th><th class="grpB">Final cost</th><th class="grpB">Finish</th><th class="grpB">Confidence</th></tr>
            </thead>
            <tbody>
              @for (p of projects(); track p.id) {
                <tr class="row" [class.sel]="selected()?.project?.id === p.id" (click)="select(p.id)">
                  <td><b>{{ p.name }}</b><small>{{ p.code }} - {{ p.bu }} - PM {{ p.pm }}</small></td>
                  <td><span class="rag" [attr.data-r]="p.ai.rag">{{ p.ai.rag }}</span></td>
                  <td>{{ m(p.approved.budget) }}</td><td>{{ p.approved.plannedEnd }}</td>
                  <td [class.neg]="p.ai.overrunPct > 0.03">{{ m(p.ai.eac) }}<small>{{ pct(p.ai.overrunPct) }}</small></td>
                  <td [class.neg]="p.ai.slipDays > 7">{{ p.ai.forecastEnd }}<small>{{ p.ai.slipDays > 0 ? p.ai.slipDays + ' days late' : (-p.ai.slipDays) + ' days early' }}</small></td>
                  <td>{{ p.ai.confidence }}</td><td>{{ p.openActions || '-' }}</td>
                </tr>
              }
            </tbody>
          </table>
          </div>
          <p class="hint">Click a project for its forecast, written-out assumptions, risk impact, task slippage and corrective actions.</p>
        </section>

        @if (selected(); as d) {
          <section class="card">
            <div class="head">
              <h3>{{ d.project.name }} <small>{{ d.project.code }} - {{ d.project.bu }} - PM {{ d.project.pm }}</small></h3>
              <span class="rag" [attr.data-r]="d.forecast.rag">{{ d.forecast.rag }}</span>
            </div>
            <div class="cmp">
              <div class="box a"><h4>Approved (system of record)</h4>
                <div>Budget <b>{{ m(d.project.budget) }}</b></div><div>Planned finish <b>{{ d.project.plannedEnd }}</b></div><div>Approved forecast <b>{{ m(d.project.approvedEac) }}</b></div></div>
              <div class="box b"><h4>AI forecast (run {{ d.forecast.runId }})</h4>
                <div>Final cost <b>{{ m(d.forecast.eac) }}</b> <small>({{ pct(d.forecast.overrunPct) }})</small></div>
                <div>Finish <b>{{ day(d.forecast.forecastEnd) }}</b> <small>({{ d.forecast.slipDays }} days vs plan)</small></div>
                <div>Including open risks <b>{{ m(d.forecast.riskAdjEac) }}</b>, <b>{{ day(d.forecast.riskAdjEnd) }}</b></div>
                <div>CPI <b>{{ d.forecast.cpi }}</b> - SPI <b>{{ d.forecast.spi }}</b> - confidence <b>{{ d.forecast.confidence }}</b></div></div>
            </div>

            @if (chart(); as c) {
              <svg [attr.viewBox]="'0 0 ' + CW + ' ' + CH" class="chart" role="img" aria-label="Planned value, earned value and actual cost over time with the forecast final cost">
                @for (t of c.ticks; track t.v) { <line [attr.x1]="PL" [attr.x2]="CW - PR" [attr.y1]="t.y" [attr.y2]="t.y" class="grid" /><text [attr.x]="PL - 6" [attr.y]="t.y + 4" class="ax" text-anchor="end">{{ t.label }}</text> }
                <line [attr.x1]="PL" [attr.x2]="CW - PR" [attr.y1]="c.budgetY" [attr.y2]="c.budgetY" class="bud" /><text [attr.x]="PL + 4" [attr.y]="c.budgetY - 4" class="ax">Approved budget</text>
                <line [attr.x1]="c.nowX" [attr.x2]="c.nowX" [attr.y1]="PT" [attr.y2]="CH - PB" class="now" /><text [attr.x]="c.nowX + 3" [attr.y]="PT + 9" class="ax">today</text>
                <path [attr.d]="c.pv" class="ln pv" /><path [attr.d]="c.ev" class="ln ev" /><path [attr.d]="c.ac" class="ln ac" /><path [attr.d]="c.proj" class="ln proj" />
                <circle [attr.cx]="c.endX" [attr.cy]="c.eacY" r="4" class="eac" /><text [attr.x]="c.endX - 6" [attr.y]="c.eacY - 8" class="ax" text-anchor="end">AI forecast {{ m(d.forecast.eac) }}</text>
                <text [attr.x]="PL" [attr.y]="CH - 6" class="ax">{{ d.project.start }}</text><text [attr.x]="CW - PR" [attr.y]="CH - 6" class="ax" text-anchor="end">{{ c.endLabel }}</text>
              </svg>
              <div class="legend"><span class="kk pv"></span>Planned <span class="kk ev"></span>Earned (work done) <span class="kk ac"></span>Actual cost <span class="kk proj"></span>Forecast cost</div>
            }

            <div class="two">
              <div>
                <h4>Assumptions (written out, same logic for every project)</h4>
                <ol class="assume">@for (a of d.forecast.assumptions; track a) { <li>{{ a }}</li> }</ol>
              </div>
              <div>
                <h4>Risks turned into days and dollars</h4>
                <table class="t sm"><thead><tr><th>Risk</th><th>Chance</th><th>If it happens</th><th>Expected</th></tr></thead>
                  <tbody>@for (r of d.forecast.riskImpacts; track r.riskId) { <tr><td>{{ r.title }}</td><td>{{ pctN(r.probability) }}</td><td>{{ r.impactDays }} d / {{ m(r.impactCost) }}</td><td><b>{{ r.expectedDays }} d / {{ m(r.expectedCost) }}</b></td></tr> }</tbody></table>
              </div>
            </div>

            <h4>Tasks</h4>
            <table class="t sm"><thead><tr><th>Task</th><th>Planned</th><th>Actual</th><th>Behind by</th><th>Cause</th></tr></thead>
              <tbody>@for (t of d.tasks; track t.id) { <tr><td>{{ t.name }}</td><td>{{ t.plannedPct }}%</td><td>{{ t.actualPct }}%</td><td [class.neg]="t.slipDays > 0">{{ t.slipDays ? t.slipDays + ' days' : '-' }}</td><td>{{ t.cause ?? '' }}</td></tr> }</tbody></table>

            <h4>Milestones</h4>
            <table class="t sm"><thead><tr><th>Milestone</th><th>Status</th><th>Planned</th><th>AI forecast</th><th>Slip</th></tr></thead>
              <tbody>@for (x of d.milestones; track x.id) { <tr class="row" (click)="openMs(x.id)"><td><a class="lnk">{{ x.name }}</a></td><td>{{ x.status }}</td><td>{{ x.plannedDate }}</td><td>{{ x.forecastDate }}</td><td><span class="rag" [attr.data-r]="x.rag">{{ x.slipDays > 0 ? x.slipDays + ' d late' : 'on date' }}</span></td></tr> }</tbody></table>

            <h4>Suggested corrective actions</h4>
            @if (d.actions.length === 0) { <p class="hint">None: this project is within tolerance.</p> }
            @for (a of d.actions; track a.id) {
              <div class="act" [attr.data-s]="a.status">
                <div class="at"><b>{{ a.title }}</b> <span class="st">{{ a.status }}</span></div>
                <div class="aw">{{ a.rationale }}</div>
                <div class="am">Recovers about {{ a.estDaysSaved }} days - cost change {{ a.estCostDelta >= 0 ? '+' : '' }}{{ m(a.estCostDelta) }}@if (a.editedText) { - <i>PM edit: {{ a.editedText }}</i> }@if (a.decidedBy) { - decided by {{ a.decidedBy }} }</div>
                @if (a.status === 'Proposed' && d.canDecide) { <div class="decide"><button class="btn pri" (click)="decide(a, 'accept')">Accept</button><button class="btn" (click)="startEdit(a)">Edit</button><button class="btn" (click)="decide(a, 'reject')">Reject</button></div> }
                @if (editing() === a.id) { <div class="edit"><textarea rows="2" [value]="editText()" (input)="editText.set($any($event.target).value)"></textarea><button class="btn pri" (click)="decide(a, 'edit', editText())">Save edit</button><button class="btn" (click)="editing.set(0)">Cancel</button></div> }
              </div>
            }
            @if (!d.canDecide && hasProposed(d)) { <p class="hint">Only the project manager ({{ d.project.pm }}) can accept, edit or reject. Log in as them to try it.</p> }
          </section>
        }
      }

      <!-- ================= MILESTONES ================= -->
      @if (section() === 'milestones') {
        <section class="card">
          <div class="head"><h3>Milestones <small>approved plan next to the AI forecast date</small></h3>
            <div class="ctl"><label for="ms-proj">Project</label>
              <select id="ms-proj" (change)="msFilter.set(+$any($event.target).value)">
                <option value="0" [selected]="msFilter() === 0">All projects</option>
                @for (p of projects(); track p.id) { <option [value]="p.id" [selected]="msFilter() === p.id">{{ p.code }} {{ p.name }}</option> }
              </select></div></div>
          <div class="kpis">
            <div class="k"><b>{{ msCount('Completed') }}</b><span>completed</span></div>
            <div class="k"><b>{{ msCount('In progress') }}</b><span>in progress</span></div>
            <div class="k"><b>{{ msCount('Not started') }}</b><span>not started</span></div>
            <div class="k red"><b>{{ msLate() }}</b><span>forecast late (red or amber)</span></div>
          </div>
          <div class="scroll">
          <table class="t">
            <thead><tr><th rowspan="2">Milestone</th><th rowspan="2">Status</th><th colspan="2" class="grpA">Approved plan</th><th colspan="2" class="grpB">AI forecast (not approved)</th><th rowspan="2">Progress</th></tr>
              <tr><th class="grpA">Date</th><th class="grpA">Billing</th><th class="grpB">Date</th><th class="grpB">Slip</th></tr></thead>
            <tbody>
              @for (ms of msVisible(); track ms.id) {
                <tr class="row" [class.sel]="msDetail()?.milestone?.id === ms.id" (click)="openMs(ms.id)">
                  <td><b>{{ ms.name }}</b><small>{{ ms.projectCode }} {{ ms.projectName }}</small></td>
                  <td>{{ ms.status }}</td>
                  <td>{{ ms.plannedDate }}</td><td>{{ m(ms.billing) }}<small>{{ pctN(ms.billingPct) }} of budget</small></td>
                  <td>{{ ms.status === 'Completed' ? (ms.actualDate ?? ms.forecastDate) : ms.forecastDate }}<small>{{ ms.status === 'Completed' ? 'actual' : 'forecast' }}</small></td>
                  <td><span class="rag" [attr.data-r]="ms.rag">{{ ms.slipDays > 0 ? ms.slipDays + ' days late' : ms.slipDays < 0 ? (-ms.slipDays) + ' days early' : 'on date' }}</span></td>
                  <td><span class="bar2"><i [style.width.%]="ms.percent"></i></span> {{ ms.percent }}%</td>
                </tr>
              }
            </tbody>
          </table>
          </div>
          <p class="hint">Click a milestone to see its detail.</p>
        </section>

        @if (msDetail(); as d) {
          <section class="card">
            <div class="head"><h3>{{ d.milestone.name }} <small>{{ d.project.code }} {{ d.project.name }} - milestone {{ d.milestone.seq }} of 6</small></h3>
              <span class="rag" [attr.data-r]="d.ai.rag">{{ d.ai.status }}</span></div>
            <p class="hint" style="margin-top:0">{{ d.description }}</p>
            <div class="cmp">
              <div class="box a"><h4>Approved plan</h4>
                <div>Planned date <b>{{ d.approved.plannedDate }}</b></div>
                <div>Owner <b>{{ d.approved.owner }}</b></div>
                <div>Billing on completion <b>{{ m(d.approved.billing) }}</b> <small>({{ pctN(d.approved.billingPct) }} of budget)</small></div></div>
              <div class="box b"><h4>AI forecast (run {{ d.ai.runId }})</h4>
                <div>{{ d.ai.status === 'Completed' ? 'Completed on' : 'Forecast date' }} <b>{{ d.ai.forecastDate }}</b>
                  <small>({{ d.ai.slipDays > 0 ? d.ai.slipDays + ' days late' : d.ai.slipDays < 0 ? (-d.ai.slipDays) + ' days early' : 'on date' }})</small></div>
                <div>Progress to this milestone <b>{{ d.ai.percent }}%</b></div>
                <div class="why">{{ d.ai.basis }}</div></div>
            </div>

            <div class="two">
              <div>
                <h4>Deliverables</h4>
                <ul class="dl">@for (x of d.deliverables; track x.name) { <li [class.done]="x.done"><span>{{ x.done ? 'Done' : 'Open' }}</span> {{ x.name }}</li> }</ul>
                <h4>Linked task: {{ d.task.name }}</h4>
                <div class="am">{{ d.task.plannedStart }} to {{ d.task.plannedEnd }} - planned {{ d.task.plannedPct }}%, actual {{ d.task.actualPct }}%@if (d.task.slipDays > 0) { - <b class="neg">{{ d.task.slipDays }} days behind</b> }@if (d.task.cause) { ({{ d.task.cause }}) }</div>
                <h4>Billing</h4>
                <div class="am">{{ d.billingNote }}</div>
              </div>
              <div>
                <h4>What is holding it up</h4>
                @if (d.delayedBy.length === 0) { <p class="hint">Nothing: all tasks up to this milestone are on plan.</p> }
                <ul class="dl">@for (x of d.delayedBy; track x.task) { <li><b>{{ x.task }}</b>: {{ x.slipDays }} days behind ({{ x.actualPct }}% done vs {{ x.plannedPct }}% planned)@if (x.cause) { - {{ x.cause }} }</li> }</ul>
                <h4>Risks that could move it (expected)</h4>
                <ul class="dl">@for (r of d.risks; track r.riskId) { <li>{{ r.title }} - {{ pctN(r.probability) }} chance, about {{ r.expectedDays }} days / {{ m(r.expectedCost) }}</li> }</ul>
                <h4>Sequence</h4>
                <div class="am">
                  @if (d.previous; as pv) { Comes after <a class="lnk" (click)="openMs(pv.id)">{{ pv.name }}</a> ({{ pv.status.toLowerCase() }}, {{ pv.forecastDate }}). } @else { First milestone of the project. }
                  @if (d.next; as nx) { Next: <a class="lnk" (click)="openMs(nx.id)">{{ nx.name }}</a> (planned {{ nx.plannedDate }}, forecast {{ nx.forecastDate }}). } @else { Last milestone: project forecast finish {{ d.project.forecastEnd }} vs planned {{ d.project.plannedEnd }}. }
                </div>
              </div>
            </div>

            @if (d.actions.length) {
              <h4>Corrective actions on this project</h4>
              @for (a of d.actions; track a.id) { <div class="act" [attr.data-s]="a.status"><div class="at"><b>{{ a.title }}</b> <span class="st">{{ a.status }}</span></div><div class="am">Recovers about {{ a.estDaysSaved }} days</div></div> }
            }
          </section>
        }
      }

      <!-- ================= ACTIONS ================= -->
      @if (section() === 'actions') {
        <section class="card">
          <h3>Corrective actions <small>the agent suggests, the PM decides</small></h3>
          @if (actions().length === 0) { <p class="hint">No suggested actions for your projects.</p> }
          @for (a of actions(); track a.id) {
            <div class="act" [attr.data-s]="a.status">
              <div class="at"><span class="rag" [attr.data-r]="a.rag">{{ a.rag }}</span> <b>{{ a.projectName }}</b> <small>{{ a.projectCode }}</small></div>
              <div class="at"><b>{{ a.title }}</b> <span class="st">{{ a.status }}</span></div>
              <div class="aw">{{ a.rationale }}</div>
              <div class="am">Recovers about {{ a.estDaysSaved }} days - cost change {{ a.estCostDelta >= 0 ? '+' : '' }}{{ m(a.estCostDelta) }}@if (a.editedText) { - <i>PM edit: {{ a.editedText }}</i> }@if (a.decidedBy) { - decided by {{ a.decidedBy }} }</div>
              @if (a.status === 'Proposed' && a.canDecide) { <div class="decide"><button class="btn pri" (click)="decide(a, 'accept')">Accept</button><button class="btn" (click)="startEdit(a)">Edit</button><button class="btn" (click)="decide(a, 'reject')">Reject</button></div> }
              @if (editing() === a.id) { <div class="edit"><textarea rows="2" [value]="editText()" (input)="editText.set($any($event.target).value)"></textarea><button class="btn pri" (click)="decide(a, 'edit', editText())">Save edit</button><button class="btn" (click)="editing.set(0)">Cancel</button></div> }
            </div>
          }
        </section>
        <section class="card"><h3>Audit trail <small>{{ me()?.user?.role === 'Admin' ? 'whole tenant' : 'your actions' }}</small></h3>
          <ul class="audit">@for (a of audit(); track a.id) { <li><b>{{ a.action }}</b> {{ a.userName }} <span>{{ a.detail }}</span></li> }</ul></section>
      }

      <!-- ================= SUMMARIES ================= -->
      @if (section() === 'summaries') {
        <section class="card">
          <div class="head"><h3>Weekly red / amber summary <small>one per business unit, to its head</small></h3>
            @if (summaryAllowed()) { <button class="btn pri" (click)="sendSummaries()" [disabled]="sending()">{{ sending() ? 'Sending...' : 'Generate and send this week' }}</button> }</div>
          @if (summaryNote()) { <p class="hint">{{ summaryNote() }}</p> }
          <p class="hint">Delivery is simulated: messages land in this outbox. No real email is sent.</p>
          @for (mail of mails(); track mail.id) {
            <article class="mail">
              <div class="mh"><b>{{ mail.subject }}</b><small>To {{ mail.to }} - {{ mail.at.slice(0, 16).replace('T', ' ') }}</small></div>
              <div class="chips"><span class="rag" data-r="Red">{{ mail.red }} red</span><span class="rag" data-r="Amber">{{ mail.amber }} amber</span><span class="rag" data-r="Green">{{ mail.green }} green</span></div>
              <ul>@for (l of mail.lines; track l.code) { @if (l.rag !== 'Green') { <li><span class="rag" [attr.data-r]="l.rag">{{ l.rag }}</span> <b>{{ l.code }} {{ l.name }}</b>: {{ l.headline }}</li> } }</ul>
            </article>
          } @empty { @if (summaryAllowed()) { <p class="hint">Nothing sent yet this week.</p> } }
        </section>
      }

      <!-- ================= ASK ================= -->
      @if (section() === 'ask') {
        <section class="card">
          <h3>Ask the agent <small>answers come from your tenant's project data only</small></h3>
          <form class="askf" (submit)="ask($event)">
            <input type="text" placeholder="Why is Project X late?" autocomplete="off" [value]="draft()" (input)="draft.set($any($event.target).value)" />
            <button type="submit" class="btn pri" [disabled]="!draft().trim()">Ask</button>
          </form>
          <div class="chips2">@for (q of me()?.suggestedQuestions ?? []; track q) { <button class="chip" (click)="askText(q)">{{ q }}</button> }</div>
          @for (c of chat(); track $index) {
            <div class="turn">
              <div class="q">{{ c.q }}</div>
              @if (c.loading) { <div class="hint">Looking at the project data...</div> }
              @if (c.error) { <div class="err">{{ c.error }}</div> }
              @if (c.a; as a) {
                <div class="ans" [attr.data-s]="a.status">{{ a.answer }}</div>
                @if (a.facts.length) { <div class="facts">@for (f of a.facts; track f.label) { <span><b>{{ f.label }}:</b> {{ f.value }} <small>({{ f.source }})</small></span> }</div> }
                <div class="hint">{{ a.notice }} <span class="ok">Answered by: {{ a.mode }}</span></div>
              }
            </div>
          }
        </section>
      }

      <!-- ================= BRIEF ================= -->
      @if (section() === 'brief') {
        <section class="card">
          <h3>FLMS agentic AI: problems and solutions <small>and where each one lives in this build</small></h3>
          <table class="t">
            <thead><tr><th>#</th><th>Problem today</th><th>Solution with the agent</th><th>In this build</th></tr></thead>
            <tbody>@for (b of brief; track b.n) { <tr><td>{{ b.n }}</td><td>{{ b.problem }}</td><td>{{ b.solution }}</td><td><span class="done">Working</span> {{ b.where }}</td></tr> }</tbody>
          </table>
          <p class="hint">Dummy data: two tenants, 12 projects, weekly actuals, tasks and risks are generated by the server. Delivery of summaries is simulated, and "nightly" is a scheduled run at startup plus an on-demand button.</p>
        </section>
      }
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; }
    .wrap { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; padding-bottom: 28px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; min-width: 0; }
    .bar { display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
    .who { display: flex; flex-direction: column; gap: 4px; min-width: 300px; }
    label { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
    select { padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; font: inherit; background: #fff; }
    .org { display: flex; align-items: center; gap: 8px; font-size: 14px; flex-wrap: wrap; } .sub { color: var(--muted); font-size: 12px; }
    .badge { font-size: 11px; font-weight: 700; color: #fff; background: #0f766e; padding: 2px 9px; border-radius: 99px; }
    .note { font-size: 12px; color: var(--muted); flex: 1; min-width: 220px; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 14px; font-size: 13px; border: 1px solid #fecaca; border-radius: 10px; }
    .sections { display: flex; gap: 8px; flex-wrap: wrap; }
    .sections button { border: 1px solid var(--line); background: #fff; padding: 8px 16px; border-radius: 99px; cursor: pointer; font: inherit; font-size: 13px; }
    .sections button.on { background: #0f172a; color: #fff; border-color: #0f172a; font-weight: 600; }
    .sections i { font-style: normal; background: #dc2626; color: #fff; border-radius: 99px; padding: 0 7px; margin-left: 6px; font-size: 11px; }
    h3 { margin: 0 0 8px; font-size: 15px; } h3 small { font-weight: 400; color: var(--muted); font-size: 12.5px; } h4 { margin: 14px 0 6px; font-size: 13px; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 4px; } .head h3 { margin: 0; }
    .hint { color: var(--muted); font-size: 12.5px; line-height: 1.5; margin: 8px 0 0; }
    .btn { border: 1px solid var(--line); background: #fff; border-radius: 8px; padding: 6px 13px; font: inherit; font-size: 12.5px; cursor: pointer; }
    .btn:hover { background: #f1f5f9; } .btn.pri { background: var(--brand); border-color: var(--brand); color: #fff; } .btn.pri:hover { background: var(--brand-dark); } .btn:disabled { opacity: .55; cursor: default; }
    .run { background: #f8fafc; border: 1px solid var(--line); border-radius: 9px; padding: 8px 12px; font-size: 12.5px; margin: 6px 0 10px; line-height: 1.6; }
    .ok { background: #dcfce7; color: #166534; font-weight: 600; border-radius: 99px; padding: 1px 9px; margin-left: 4px; } .ok.bad { background: #fee2e2; color: #991b1b; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin-bottom: 10px; }
    .k { background: #f8fafc; border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; display: flex; flex-direction: column; } .k b { font-size: 20px; } .k span { font-size: 11.5px; color: var(--muted); }
    .k.red b { color: #b91c1c; } .k.amber b { color: #b45309; } .k.green b { color: #15803d; }
    .scroll { overflow-x: auto; }
    table.t { width: 100%; border-collapse: collapse; font-size: 13px; }
    .t th, .t td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
    .t th { background: #f8fafc; font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
    .t th.grpA { background: #e0f2fe; color: #075985; text-align: center; } .t th.grpB { background: #fef3c7; color: #92400e; text-align: center; }
    .t td small { display: block; color: var(--muted); font-size: 11.5px; } .t.sm { font-size: 12.5px; }
    .t tr.row { cursor: pointer; } .t tr.row:hover { background: #f8fafc; } .t tr.sel { background: #eff6ff; }
    .neg { color: #b91c1c; font-weight: 600; } .neg small { color: #b91c1c; }
    .rag { font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 99px; background: #e2e8f0; display: inline-block; }
    .rag[data-r=Red] { background: #fee2e2; color: #991b1b; } .rag[data-r=Amber] { background: #fef3c7; color: #92400e; } .rag[data-r=Green] { background: #dcfce7; color: #166534; }
    .cmp { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 8px 0; }
    .box { border-radius: 10px; padding: 8px 14px; font-size: 13px; line-height: 1.7; } .box h4 { margin: 0 0 4px; }
    .box.a { background: #e0f2fe; border: 1px solid #bae6fd; } .box.b { background: #fffbeb; border: 1px solid #fde68a; }
    .chart { width: 100%; height: auto; display: block; } .grid { stroke: #e2e8f0; } .ax { font-size: 10.5px; fill: #64748b; }
    .bud { stroke: #0284c7; stroke-dasharray: 5 4; } .now { stroke: #94a3b8; stroke-dasharray: 2 3; }
    .ln { fill: none; stroke-width: 2; } .ln.pv { stroke: #94a3b8; stroke-dasharray: 4 3; } .ln.ev { stroke: #2563eb; } .ln.ac { stroke: #ea580c; } .ln.proj { stroke: #ea580c; stroke-dasharray: 3 3; }
    .eac { fill: #ea580c; }
    .legend { display: flex; gap: 8px; align-items: center; font-size: 12px; color: #475569; flex-wrap: wrap; }
    .kk { width: 18px; height: 3px; border-radius: 2px; display: inline-block; margin-left: 8px; } .kk.pv { background: #94a3b8; } .kk.ev { background: #2563eb; } .kk.ac, .kk.proj { background: #ea580c; }
    .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
    .assume { margin: 0; padding-left: 18px; font-size: 12.5px; line-height: 1.6; color: #334155; }
    .act { border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; margin-top: 8px; display: flex; flex-direction: column; gap: 3px; }
    .act[data-s=Accepted] { border-color: #86efac; background: #f0fdf4; } .act[data-s=Edited] { border-color: #93c5fd; background: #eff6ff; } .act[data-s=Rejected] { opacity: .6; }
    .at { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13.5px; } .aw { font-size: 12.5px; color: #334155; } .am { font-size: 12px; color: var(--muted); }
    .st { font-size: 11px; background: #e2e8f0; border-radius: 99px; padding: 1px 9px; }
    .decide, .edit { display: flex; gap: 8px; margin-top: 4px; align-items: flex-start; } .edit textarea { flex: 1; border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; font: inherit; font-size: 12.5px; }
    .audit { list-style: none; margin: 0; padding: 0; font-size: 12.5px; max-height: 240px; overflow-y: auto; } .audit li { padding: 4px 0; border-bottom: 1px dashed var(--line); } .audit span { color: var(--muted); }
    .mail { border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; margin-top: 10px; } .mh { display: flex; flex-direction: column; gap: 2px; margin-bottom: 6px; } .mh small { color: var(--muted); }
    .chips { display: flex; gap: 6px; } .mail ul { margin: 8px 0 0; padding-left: 18px; font-size: 13px; line-height: 1.7; }
    .askf { display: flex; gap: 8px; margin: 6px 0; } .askf input { flex: 1; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; font: inherit; }
    .chips2 { display: flex; flex-wrap: wrap; gap: 7px; margin: 8px 0 4px; }
    .chip { border: 1px solid var(--brand-soft-line); background: var(--brand-soft); color: var(--brand-dark); padding: 5px 11px; border-radius: 999px; font-size: 12.5px; cursor: pointer; }
    .turn { margin-top: 14px; border-top: 1px solid var(--line); padding-top: 10px; } .q { font-weight: 600; margin-bottom: 6px; }
    .ans { white-space: pre-wrap; line-height: 1.65; font-size: 13.5px; background: #f8fafc; border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; }
    .ans[data-s=NOT_FOUND] { background: #fef2f2; border-color: #fecaca; } .ans[data-s=CLARIFY] { background: #eff6ff; border-color: #bfdbfe; }
    .facts { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 12.5px; margin-top: 6px; } .facts small { color: var(--muted); }
    .err { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; border-radius: 8px; padding: 7px 11px; font-size: 12.5px; }
    .done { background: #dcfce7; color: #166534; font-weight: 700; font-size: 11px; border-radius: 99px; padding: 1px 8px; margin-right: 4px; }
    .bar2 { display: inline-block; width: 60px; height: 7px; background: #e2e8f0; border-radius: 99px; vertical-align: middle; overflow: hidden; } .bar2 i { display: block; height: 100%; background: #2563eb; }
    .why { font-size: 12px; color: #92400e; margin-top: 2px; line-height: 1.5; } .ctl { display: flex; align-items: center; gap: 8px; }
    .dl { margin: 0; padding: 0; list-style: none; font-size: 12.5px; line-height: 1.7; } .dl li { padding: 3px 0; border-bottom: 1px dashed var(--line); } .dl li span { font-size: 10.5px; font-weight: 700; background: #fef3c7; color: #92400e; border-radius: 99px; padding: 1px 8px; margin-right: 4px; } .dl li.done span { background: #dcfce7; color: #166534; }
    .lnk { color: #1d4ed8; cursor: pointer; text-decoration: underline; }
    @media (max-width: 900px) { .two, .cmp { grid-template-columns: 1fr; } }
  `]
})
export class FlmsAgentComponent implements OnInit {
  private api = inject(FlmsService);
  readonly CW = CW; readonly CH = CH; readonly PL = PL; readonly PR = PR; readonly PT = PT; readonly PB = PB;

  readonly sections: { id: Section; label: string }[] = [
    { id: 'portfolio', label: 'Portfolio' }, { id: 'milestones', label: 'Milestones' }, { id: 'actions', label: 'Corrective actions' }, { id: 'summaries', label: 'Weekly summaries' },
    { id: 'ask', label: 'Ask the agent' }, { id: 'brief', label: 'Problems and solutions' }
  ];
  readonly brief = [
    { n: 1, problem: 'PMs find out a project is over budget too late, often at month-end', solution: 'The agent checks every project each night and forecasts the final cost early', where: 'Nightly run; final cost per project in Portfolio.' },
    { n: 2, problem: 'Nobody knows the realistic finish date, only the planned one', solution: 'The agent predicts the likely completion date from actual progress', where: 'AI finish date next to the planned date.' },
    { n: 3, problem: 'Forecasts are done by hand in Excel and take hours', solution: 'The agent produces them automatically, in minutes', where: 'Run time shown on the last-run line (milliseconds here).' },
    { n: 4, problem: "Forecasts depend on each PM's judgement, so they are not consistent", solution: 'The same logic runs on every project, and the assumptions are written out', where: 'Assumptions list on every project.' },
    { n: 5, problem: 'Risks sit in a list with no link to cost or dates', solution: 'The agent turns each risk into its likely impact in days and dollars', where: 'Risk table: chance x impact = expected days and dollars; risk-adjusted forecast.' },
    { n: 6, problem: 'When a project slips, the PM has to work out fixes alone', solution: 'The agent suggests corrective actions, and the PM accepts, edits or rejects them', where: 'Corrective actions: accept, edit, reject, logged in the audit trail.' },
    { n: 7, problem: 'Leadership has to chase PMs to learn project status', solution: 'The agent sends a weekly red/amber summary to each BU head', where: 'Weekly summaries: one per business unit (delivery simulated).' },
    { n: 8, problem: 'Getting an answer like "Why is Project X late?" means digging through reports', solution: "Users ask in chat and get an answer from that project's data", where: 'Ask the agent: grounded answer with the numbers behind it.' },
    { n: 9, problem: 'There is a risk that AI numbers get mixed up with approved numbers', solution: 'AI forecasts are stored and shown separately, and the agent never changes approved data', where: 'Approved vs AI columns; checksum proves approved data is unchanged after a run.' },
    { n: 10, problem: 'Several client organisations will use FLMS, which raises data-safety concerns', solution: "Each tenant has its own database, and the agent only reads the logged-in user's tenant", where: 'Two tenants with separate stores; roles limit which projects each user sees.' }
  ];

  readonly users = signal<FlmsUser[]>([]);
  readonly userId = signal<number>(+(localStorage.getItem(USER_KEY) ?? 1));
  readonly me = signal<FlmsMe | null>(null);
  readonly projects = signal<ProjectRow[]>([]);
  readonly selected = signal<ProjectDetail | null>(null);
  readonly milestones = signal<MilestoneRow[]>([]);
  readonly msDetail = signal<MilestoneDetail | null>(null);
  readonly msFilter = signal(0);
  readonly msVisible = computed(() => this.milestones().filter(x => this.msFilter() === 0 || x.projectId === this.msFilter()));
  readonly actions = signal<Action[]>([]);
  readonly audit = signal<AuditRow[]>([]);
  readonly mails = signal<Mail[]>([]);
  readonly summaryAllowed = signal(false);
  readonly summaryNote = signal<string | null>(null);
  readonly chat = signal<ChatTurn[]>([]);
  readonly draft = signal('');
  readonly section = signal<Section>('portfolio');
  readonly error = signal('');
  readonly running = signal(false);
  readonly sending = signal(false);
  readonly editing = signal(0);
  readonly editText = signal('');

  readonly pendingCount = computed(() => this.projects().reduce((n, p) => n + p.openActions, 0));
  readonly totalBudget = computed(() => this.projects().reduce((n, p) => n + p.approved.budget, 0));
  readonly totalEac = computed(() => this.projects().reduce((n, p) => n + p.ai.eac, 0));

  ngOnInit(): void {
    this.api.users().subscribe({
      next: list => {
        this.error.set(''); this.users.set(list);
        if (!list.some(u => u.id === this.userId())) this.userId.set(list[0].id);
        this.loadAll();
      },
      error: () => this.error.set('Cannot reach the API at http://localhost:5080. Restart the backend so it includes the FLMS endpoints.')
    });
  }

  roleLabel(r: string): string { return r === 'BUHead' ? 'BU head' : r === 'Admin' ? 'Admin' : 'Project manager'; }
  count(rag: string): number { return this.projects().filter(p => p.ai.rag === rag).length; }
  m(v: number): string { const a = Math.abs(v), s = v < 0 ? '-' : ''; return a >= 1_000_000 ? `${s}$${(a / 1_000_000).toFixed(2)}M` : `${s}$${Math.round(a / 1000)}k`; }
  pct(v: number): string { return (v >= 0 ? '+' : '') + (v * 100).toFixed(0) + '% vs budget'; }
  pctN(v: number): string { return Math.round(v * 100) + '%'; }
  day(iso: string): string { return iso.slice(0, 10); }

  switchUser(id: number): void {
    this.userId.set(id); localStorage.setItem(USER_KEY, String(id));
    // never carry one user's data to another: clear everything before reloading
    this.selected.set(null); this.msDetail.set(null); this.milestones.set([]); this.msFilter.set(0); this.chat.set([]); this.actions.set([]); this.mails.set([]); this.editing.set(0);
    this.loadAll();
  }

  private loadAll(): void {
    const id = this.userId();
    this.api.me(id).subscribe({ next: m => this.me.set(m), error: () => this.me.set(null) });
    this.loadProjects();
    this.loadSection();
  }
  private loadProjects(): void {
    this.api.projects(this.userId()).subscribe({ next: p => { this.error.set(''); this.projects.set(p); }, error: () => this.error.set('Cannot reach the API at http://localhost:5080. Restart the backend so it includes the FLMS endpoints.') });
  }
  private loadSection(): void {
    const id = this.userId();
    if (this.section() === 'milestones') this.api.milestones(id).subscribe(r => this.milestones.set(r));
    if (this.section() === 'actions') {
      this.api.actions(id).subscribe(a => this.actions.set(a));
      this.api.audit(id).subscribe(a => this.audit.set(a));
    }
    if (this.section() === 'summaries') {
      this.api.summaries(id).subscribe(s => { this.mails.set(s.mails); this.summaryAllowed.set(s.canSend); this.summaryNote.set(s.note); });
    }
  }

  msCount(st: string): number { return this.msVisible().filter(x => x.status === st).length; }
  msLate(): number { return this.msVisible().filter(x => x.status !== 'Completed' && x.rag !== 'Green').length; }
  openMs(id: number): void {
    this.section.set('milestones'); this.loadSection();
    this.api.milestone(this.userId(), id).subscribe({ next: d => { this.msDetail.set(d); this.error.set(''); }, error: e => this.error.set(this.msg(e)) });
  }

  open(s: Section): void { this.section.set(s); this.loadSection(); }

  select(id: number): void {
    this.api.project(this.userId(), id).subscribe({ next: d => this.selected.set(d), error: e => this.error.set(this.msg(e)) });
  }

  runAgent(): void {
    this.running.set(true);
    this.api.run(this.userId()).subscribe({
      next: () => { this.running.set(false); this.loadAll(); const s = this.selected(); if (s) this.select(s.project.id); },
      error: e => { this.running.set(false); this.error.set(this.msg(e)); }
    });
  }

  hasProposed(d: ProjectDetail): boolean { return d.actions.some(x => x.status === 'Proposed'); }

  startEdit(a: Action): void { this.editing.set(a.id); this.editText.set(a.title); }

  decide(a: Action, decision: string, text?: string): void {
    this.api.decide(this.userId(), a.id, decision, text).subscribe({
      next: () => { this.editing.set(0); this.loadProjects(); this.loadSection(); const s = this.selected(); if (s) this.select(s.project.id); },
      error: e => this.error.set(this.msg(e))
    });
  }

  sendSummaries(): void {
    this.sending.set(true);
    this.api.sendSummaries(this.userId()).subscribe({ next: () => { this.sending.set(false); this.loadSection(); }, error: e => { this.sending.set(false); this.error.set(this.msg(e)); } });
  }

  ask(ev: Event): void { ev.preventDefault(); const q = this.draft().trim(); if (!q) return; this.draft.set(''); this.askText(q); }
  askText(q: string): void {
    const turn: ChatTurn = { q, loading: true };
    this.chat.update(c => [turn, ...c]);
    this.api.chat(this.userId(), q).subscribe({
      next: a => this.chat.update(c => c.map(t => (t === turn ? { q, a } : t))),
      error: (e: HttpErrorResponse) => this.chat.update(c => c.map(t => (t === turn ? { q, error: this.msg(e) } : t)))
    });
  }

  private msg(e: HttpErrorResponse): string { return e.status === 0 ? 'Cannot reach the API. Is the backend running?' : (e.error?.error ?? e.message); }

  /** Chart: planned / earned / actual over time, a dashed forecast to the AI finish date, and the approved budget line. */
  readonly chart = computed(() => {
    const d = this.selected(); if (!d) return null;
    const t0 = new Date(d.project.start).getTime(), nowT = new Date(d.weeks[d.weeks.length - 1].date).getTime();
    const endT = Math.max(new Date(d.forecast.forecastEnd).getTime(), new Date(d.project.plannedEnd).getTime());
    const maxV = Math.max(d.project.budget, d.forecast.eac, ...d.weeks.map(w => w.ac)) * 1.08;
    const x = (t: number) => PL + ((t - t0) / (endT - t0)) * (CW - PL - PR);
    const y = (v: number) => PT + (1 - v / maxV) * (CH - PT - PB);
    const line = (k: 'pv' | 'ev' | 'ac') => d.weeks.map((w, i) => `${i ? 'L' : 'M'}${x(new Date(w.date).getTime()).toFixed(1)} ${y(w[k]).toFixed(1)}`).join(' ');
    const lastW = d.weeks[d.weeks.length - 1], endX = x(new Date(d.forecast.forecastEnd).getTime());
    const step = maxV > 2_000_000 ? 1_000_000 : maxV > 800_000 ? 500_000 : 200_000;
    const ticks: { v: number; y: number; label: string }[] = [];
    for (let v = 0; v <= maxV; v += step) ticks.push({ v, y: y(v), label: this.m(v) });
    return {
      pv: line('pv'), ev: line('ev'), ac: line('ac'), proj: `M${x(nowT).toFixed(1)} ${y(lastW.ac).toFixed(1)} L${endX.toFixed(1)} ${y(d.forecast.eac).toFixed(1)}`,
      budgetY: y(d.project.budget), nowX: x(nowT), endX, eacY: y(d.forecast.eac), ticks, endLabel: new Date(endT).toISOString().slice(0, 10)
    };
  });
}
