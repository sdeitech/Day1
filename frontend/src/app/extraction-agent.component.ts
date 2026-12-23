import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Config, Domain, Downstream, ExtractionService, Meta, Run, Sample, Settings } from './extraction.service';

type Section = 'process' | 'review' | 'accepted' | 'runs' | 'settings' | 'schema';

/** 23 Dec assignment: document extraction for pharmacy (HSS) and contracts (ESS) with a provider-neutral wrapper. */
@Component({
  selector: 'app-extraction-agent',
  standalone: true,
  imports: [NgTemplateOutlet],
  template: `
    <div class="wrap">
      <section class="card bar">
        <div class="domains">
          <button [class.on]="domain() === 'hss'" (click)="setDomain('hss')">HSS - Pharmacy OCR</button>
          <button [class.on]="domain() === 'ess'" (click)="setDomain('ess')">ESS - Contract extraction</button>
        </div>
        <div class="flow">Input &rarr; adapter &rarr; model (bounded retry) &rarr; schema checks &rarr; transaction gate &rarr; <b>{{ meta()?.schema?.destination }}</b> or <b>review queue</b></div>
        <button class="btn" (click)="reset()">Reset demo data</button>
      </section>

      @if (error()) { <div class="banner">{{ error() }}</div> }

      <nav class="sections">
        @for (s of sections; track s.id) { <button [class.on]="section() === s.id" (click)="section.set(s.id)">{{ s.label }}@if (s.id === 'review' && queue().length) { <i>{{ queue().length }}</i> }</button> }
      </nav>

      @if (section() === 'process') {
        <section class="card">
          <h3>Process a document <small>pick a dummy sample or paste your own text</small></h3>
          <label for="ex-sample">Sample</label>
          <select id="ex-sample" (change)="pick($any($event.target).value)">
            <option value="" [selected]="!sampleId()">My own text</option>
            @for (s of meta()?.samples ?? []; track s.id) { <option [value]="s.id" [selected]="sampleId() === s.id">{{ s.channel }} - {{ s.title }} (expected: {{ s.expect }})</option> }
          </select>
          <div class="row2">
            <div><label for="ex-channel">Input type (chooses the adapter)</label>
              <select id="ex-channel" (change)="channel.set($any($event.target).value)">
                @for (c of meta()?.channels ?? []; track c.channel) { <option [value]="c.channel" [selected]="channel() === c.channel">{{ c.channel }} - {{ c.name }}</option> }
              </select></div>
            <div><label for="ex-fault">Simulate a model problem (mock providers only)</label>
              <select id="ex-fault" (change)="fault.set($any($event.target).value)">
                @for (f of faults; track f.id) { <option [value]="f.id" [selected]="fault() === f.id">{{ f.label }}</option> }
              </select></div>
          </div>
          <label for="ex-text">Document text (for scans, photos and handwriting this stands in for the OCR output)</label>
          <textarea id="ex-text" rows="10" [value]="text()" (input)="text.set($any($event.target).value)"></textarea>
          <button class="btn pri" (click)="run()" [disabled]="busy() || !text().trim()">{{ busy() ? 'Processing...' : 'Process document' }}</button>
        </section>
        @if (result(); as r) { <ng-container [ngTemplateOutlet]="detail" [ngTemplateOutletContext]="{ $implicit: r }" /> }
      }

      @if (section() === 'review') {
        <section class="card">
          <h3>Review queue <small>a document here is a success: the system caught it before it reached {{ meta()?.schema?.destination }}</small></h3>
          @if (!queue().length) { <p class="hint">Nothing is waiting for review.</p> }
          @if (queue().length) {
            <table class="t"><thead><tr><th>Document</th><th>Result</th><th>Attempts</th><th>Reason</th></tr></thead>
              <tbody>@for (r of queue(); track r.id) { <tr class="row" [class.sel]="openId() === r.id" (click)="openReview(r)"><td><b>#{{ r.id }} {{ r.docName }}</b><small>{{ r.channel }}</small></td><td><span class="tag" [attr.data-o]="r.outcome">{{ label(r.outcome) }}</span></td><td>{{ r.attempts.length }}</td><td>{{ r.reason }}</td></tr> }</tbody></table>
          }
        </section>
        @if (opened(); as r) {
          @if (r.reviewStatus === 'Open') {
            <section class="card">
              <h3>Manual action for #{{ r.id }} <small>check against the original, correct, then approve or reject</small></h3>
              <div class="two">
                <div><h4>Original</h4><pre>{{ r.originalText }}</pre></div>
                <div class="form">
                  @for (f of r.fields; track f.name) {
                    <label [attr.for]="'rv-' + f.name">{{ f.label }}{{ f.required ? ' *' : '' }} @if (flagged(f.status)) { <span class="st" [attr.data-s]="f.status">{{ f.status }}</span> }</label>
                    <input [id]="'rv-' + f.name" [value]="edits()[f.name] ?? ''" (input)="edit(f.name, $any($event.target).value)" />
                    @if (f.note) { <small class="why">{{ f.note }}</small> }
                  }
                  <label for="rv-by">Reviewer name *</label><input id="rv-by" [value]="reviewer()" (input)="reviewer.set($any($event.target).value)" />
                  <label for="rv-note">Note (required to reject)</label><input id="rv-note" [value]="note()" (input)="note.set($any($event.target).value)" />
                  <p class="hint">Dates: use YYYY-MM-DD so they can be read only one way.</p>
                  @if (reviewError()) { <div class="banner">{{ reviewError() }}</div> }
                  <div class="btns"><button class="btn pri" (click)="review(r, 'approve')">Approve and send</button><button class="btn" (click)="review(r, 'reject')">Reject</button></div>
                </div>
              </div>
            </section>
          }
          <ng-container [ngTemplateOutlet]="detail" [ngTemplateOutletContext]="{ $implicit: r }" />
        }
      }

      @if (section() === 'accepted') {
        <section class="card">
          <h3>{{ meta()?.schema?.destination }} <small>the only records downstream applications can see</small></h3>
          @if (!accepted().length) { <p class="hint">Nothing has passed the gate yet.</p> }
          @for (d of accepted(); track d.id) {
            <div class="rec"><div class="rh"><b>Record {{ d.id }}</b> <span>from run #{{ d.runId }} - {{ d.approvedBy }} - {{ time(d.at) }}</span></div>
              <div class="kv">@for (f of meta()?.schema?.fields ?? []; track f.name) { @if (d.fields[f.name]) { <span><small>{{ f.label }}</small>{{ d.fields[f.name] }}</span> } }</div></div>
          }
        </section>
      }

      @if (section() === 'runs') {
        <section class="card">
          <h3>Run log <small>every response records provider, model, version, configuration and time</small></h3>
          <div class="scroll"><table class="t"><thead><tr><th>Run</th><th>Result</th><th>Attempts</th><th>Model</th><th>Config</th><th>When</th></tr></thead>
            <tbody>@for (r of runs(); track r.id) { <tr class="row" [class.sel]="openId() === r.id" (click)="openId.set(r.id)"><td><b>#{{ r.id }} {{ r.docName }}</b><small>{{ r.channel }}</small></td><td><span class="tag" [attr.data-o]="r.outcome">{{ label(r.outcome) }}</span></td><td>{{ r.attempts.length }} of {{ r.record.maxAttempts }}</td><td>{{ r.record.model }}<small>{{ r.record.modelVersion }}</small></td><td>v{{ r.record.configVersion }}</td><td>{{ time(r.record.at) }}</td></tr> }</tbody></table></div>
        </section>
        @if (opened(); as r) { <ng-container [ngTemplateOutlet]="detail" [ngTemplateOutletContext]="{ $implicit: r }" /> }
      }

      @if (section() === 'settings') {
        <section class="card">
          <h3>Settings <small>saving creates a new configuration version</small></h3>
          @if (form(); as c) {
            <div class="row4">
              <div><label for="st-p">Provider</label><select id="st-p" (change)="patch('provider', $any($event.target).value)">@for (p of meta()?.providers ?? []; track p.id) { <option [value]="p.id" [selected]="c.provider === p.id" [disabled]="!p.available">{{ p.id }} ({{ p.model }}){{ p.available ? '' : ' - needs API key' }}</option> }</select></div>
              <div><label for="st-a">Max attempts (1-5)</label><input id="st-a" type="number" min="1" max="5" [value]="c.maxAttempts" (input)="patch('maxAttempts', +$any($event.target).value)" /></div>
              <div><label for="st-t">Timeout (ms)</label><input id="st-t" type="number" [value]="c.timeoutMs" (input)="patch('timeoutMs', +$any($event.target).value)" /></div>
              <div><label for="st-c">Minimum confidence</label><input id="st-c" type="number" step="0.05" min="0.5" max="0.99" [value]="c.minConfidence" (input)="patch('minConfidence', +$any($event.target).value)" /></div>
            </div>
            <button class="btn pri" (click)="save()">Save</button>
            @if (saveMsg()) { <span class="hint"> {{ saveMsg() }}</span> }
          }
          <h4>Configuration history</h4>
          <ul class="list">@for (h of settings()?.history ?? []; track h.version) { <li><b>v{{ h.version }}</b> {{ time(h.at) }} by {{ h.by }}: {{ h.change }}</li> }</ul>
        </section>
        <section class="card">
          <h3>Failure log <small>documents that failed or were held, with attempts and reason ({{ meta()?.schema?.title }})</small></h3>
          <table class="t"><thead><tr><th>Run</th><th>Attempts</th><th>Reason</th><th>Queue</th></tr></thead>
            <tbody>@for (r of failures(); track r.id) { <tr><td><b>#{{ r.id }} {{ r.docName }}</b></td><td>{{ r.attempts.length }}</td><td>{{ r.reason }}</td><td>{{ r.reviewStatus }}@if (r.reviewedBy) { <small>{{ r.reviewedBy }}: {{ r.reviewNote }}</small> }</td></tr> }</tbody></table>
        </section>
      }

      @if (section() === 'schema') {
        <section class="card">
          <h3>Schema <small>{{ meta()?.schema?.version }}</small></h3>
          <table class="t"><thead><tr><th>Field</th><th>Type</th><th>Mandatory or optional</th></tr></thead>
            <tbody>@for (f of meta()?.schema?.fields ?? []; track f.name) { <tr><td>{{ f.label }}</td><td>{{ f.type }}</td><td><span class="st" [attr.data-s]="f.required ? 'Missing' : ''">{{ f.required ? 'Mandatory' : 'Optional' }}</span></td></tr> }</tbody></table>
          <h4>Transaction gate</h4>
          <ul class="list">
            <li>A mandatory field that is missing, invalid, inferred, ambiguous or below the minimum confidence holds the document.</li>
            <li>An optional field that is invalid, inferred or ambiguous also holds it. An optional field that is missing does not.</li>
            <li>A date that can be read two ways (030426) is never guessed.</li>
            <li>Timeouts and broken responses are retried up to the limit. A rejected API key is not retried.</li>
          </ul>
        </section>
      }
    </div>

    <ng-template #detail let-r>
      <section class="card">
        <div class="head"><h3>#{{ r.id }} {{ r.docName }}</h3><span class="tag" [attr.data-o]="r.outcome">{{ label(r.outcome) }}</span></div>
        <div class="gate" [attr.data-o]="r.outcome">
          @if (r.outcome === 'Accepted') { Passed the gate and sent to {{ meta()?.schema?.destination }}. }
          @else if (r.reviewStatus === 'Approved') { Approved by {{ r.reviewedBy }} and sent to {{ meta()?.schema?.destination }}. }
          @else if (r.reviewStatus === 'Rejected') { Rejected by {{ r.reviewedBy }}: {{ r.reviewNote }} }
          @else { Blocked from {{ meta()?.schema?.destination }} and held in the review queue. {{ r.reason }} }
        </div>
        <div class="two">
          <div><h4>Attempts ({{ r.attempts.length }} of {{ r.record.maxAttempts }})</h4>
            <ul class="list">@for (a of r.attempts; track a.number) { <li><span class="st" [attr.data-s]="a.outcome === 'Success' ? 'Verified' : 'Invalid'">{{ a.outcome }}</span> Attempt {{ a.number }}: {{ a.reason }} <small>({{ a.durationMs }} ms)</small></li> }</ul>
            <h4>Adapter notes</h4>
            <ul class="list">@for (n of r.adapterNotes; track $index) { <li>{{ n }}</li> } @empty { <li>No changes to the input.</li> }</ul>
          </div>
          <div><h4>Recorded with this response</h4>
            <div class="kv"><span><small>Provider</small>{{ r.record.provider }}</span><span><small>Model</small>{{ r.record.model }}</span><span><small>Model version</small>{{ r.record.modelVersion }}</span><span><small>Prompt</small>{{ r.record.promptVersion }}</span><span><small>Schema</small>{{ r.record.schemaVersion }}</span><span><small>Adapter</small>{{ r.record.adapter }} {{ r.record.adapterVersion }}</span><span><small>Config</small>v{{ r.record.configVersion }}</span><span><small>Timestamp</small>{{ time(r.record.at) }}</span></div>
          </div>
        </div>
        <h4>Fields</h4>
        <div class="scroll"><table class="t"><thead><tr><th>Field</th><th>Value</th><th>Status</th><th>Confidence</th><th>Found in document / note</th></tr></thead>
          <tbody>@for (f of r.fields; track f.name) { <tr><td>{{ f.label }}{{ f.required ? ' *' : '' }}</td><td><b>{{ f.value ?? '-' }}</b></td><td><span class="st" [attr.data-s]="f.status">{{ f.status }}</span></td><td>{{ f.value ? pct(f.confidence) : '-' }}</td><td>{{ f.note ?? f.evidence ?? '' }}</td></tr> }</tbody></table></div>
        <details><summary>Original and normalised text</summary><div class="two"><div><h4>Original</h4><pre>{{ r.originalText }}</pre></div><div><h4>After the adapter</h4><pre>{{ r.normalizedText }}</pre></div></div></details>
      </section>
    </ng-template>
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; }
    .wrap { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; padding-bottom: 28px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; min-width: 0; }
    .bar { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; } .flow { flex: 1; min-width: 260px; font-size: 12.5px; color: var(--muted); }
    .domains, .sections, .btns { display: flex; gap: 8px; flex-wrap: wrap; }
    .domains button, .sections button { border: 1px solid var(--line); background: #fff; padding: 8px 16px; border-radius: 99px; cursor: pointer; font: inherit; font-size: 13px; }
    .domains button.on, .sections button.on { background: #0f172a; color: #fff; border-color: #0f172a; font-weight: 600; }
    .sections i { font-style: normal; background: #dc2626; color: #fff; border-radius: 99px; padding: 0 7px; margin-left: 6px; font-size: 11px; }
    h3 { margin: 0 0 8px; font-size: 15px; } h3 small { font-weight: 400; color: var(--muted); font-size: 12.5px; } h4 { margin: 14px 0 6px; font-size: 13px; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    label { display: block; font-size: 11.5px; color: var(--muted); margin: 8px 0 3px; }
    select, input, textarea { width: 100%; box-sizing: border-box; padding: 7px 10px; border: 1px solid var(--line); border-radius: 8px; font: inherit; font-size: 13px; background: #fff; }
    textarea, pre { font-family: Consolas, monospace; font-size: 12.5px; }
    pre { background: #f8fafc; border: 1px solid var(--line); border-radius: 8px; padding: 10px; white-space: pre-wrap; margin: 0; }
    .row2, .two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
    .row4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; margin-bottom: 10px; }
    .btn { border: 1px solid var(--line); background: #fff; border-radius: 8px; padding: 7px 14px; font: inherit; font-size: 12.5px; cursor: pointer; margin-top: 8px; }
    .btn.pri { background: var(--brand); border-color: var(--brand); color: #fff; } .btn:disabled { opacity: .55; cursor: default; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 14px; font-size: 13px; border: 1px solid #fecaca; border-radius: 10px; margin-top: 6px; }
    .hint { color: var(--muted); font-size: 12.5px; } .why { color: #92400e; font-size: 11.5px; }
    .scroll { overflow-x: auto; }
    table.t { width: 100%; border-collapse: collapse; font-size: 13px; }
    .t th, .t td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
    .t th { background: #f8fafc; font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
    .t td small { display: block; color: var(--muted); font-size: 11.5px; }
    .t tr.row { cursor: pointer; } .t tr.row:hover { background: #f8fafc; } .t tr.sel { background: #eff6ff; }
    .tag, .st { font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 99px; background: #e2e8f0; display: inline-block; white-space: nowrap; }
    .tag[data-o=Accepted], .st[data-s=Extracted], .st[data-s=Verified] { background: #dcfce7; color: #166534; }
    .tag[data-o=NeedsReview], .st[data-s=Inferred], .st[data-s=Ambiguous] { background: #fef3c7; color: #92400e; }
    .tag[data-o=Failed], .st[data-s=Invalid], .st[data-s=Missing] { background: #fee2e2; color: #991b1b; }
    .gate { border-radius: 10px; padding: 9px 14px; font-size: 13px; line-height: 1.6; background: #fffbeb; border: 1px solid #fde68a; }
    .gate[data-o=Accepted] { background: #f0fdf4; border-color: #86efac; } .gate[data-o=Failed] { background: #fef2f2; border-color: #fecaca; }
    .list { margin: 0; padding: 0; list-style: none; font-size: 12.5px; line-height: 1.6; } .list li { padding: 3px 0; border-bottom: 1px dashed var(--line); }
    .kv { display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 12.5px; } .kv span { display: flex; flex-direction: column; } .kv small { color: var(--muted); font-size: 11px; }
    .rec { border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; margin-top: 8px; } .rh { font-size: 13px; margin-bottom: 6px; } .rh span { color: var(--muted); font-size: 12px; }
    details { margin-top: 10px; font-size: 12.5px; } summary { cursor: pointer; color: #1d4ed8; }
    @media (max-width: 900px) { .row2, .two { grid-template-columns: 1fr; } }
  `]
})
export class ExtractionAgentComponent implements OnInit {
  private api = inject(ExtractionService);

  readonly sections: { id: Section; label: string }[] = [
    { id: 'process', label: 'Process a document' }, { id: 'review', label: 'Review queue' }, { id: 'accepted', label: 'Accepted records' },
    { id: 'runs', label: 'Run log' }, { id: 'settings', label: 'Settings and failure log' }, { id: 'schema', label: 'Schema and rules' }
  ];
  readonly faults = [
    { id: '', label: 'None' }, { id: 'timeout-once', label: 'Times out once' }, { id: 'badjson-twice', label: 'Broken JSON twice' },
    { id: 'always-timeout', label: 'Always times out' }, { id: 'auth', label: 'API key rejected' }
  ];

  readonly domain = signal<Domain>('hss');
  readonly section = signal<Section>('process');
  readonly meta = signal<Meta | null>(null);
  readonly runs = signal<Run[]>([]);
  readonly accepted = signal<Downstream[]>([]);
  readonly settings = signal<Settings | null>(null);
  readonly form = signal<Config | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly saveMsg = signal('');
  readonly sampleId = signal('');
  readonly channel = signal('digital');
  readonly fault = signal('');
  readonly text = signal('');
  readonly result = signal<Run | null>(null);
  readonly openId = signal(0);
  readonly edits = signal<Record<string, string>>({});
  readonly reviewer = signal('');
  readonly note = signal('');
  readonly reviewError = signal('');

  readonly queue = computed(() => this.runs().filter(r => r.reviewStatus === 'Open'));
  readonly failures = computed(() => this.runs().filter(r => r.reviewStatus !== null));
  readonly opened = computed(() => this.runs().find(r => r.id === this.openId()) ?? null);

  ngOnInit(): void { this.load(); }

  setDomain(d: Domain): void {
    this.domain.set(d); this.meta.set(null); this.runs.set([]); this.accepted.set([]);
    this.result.set(null); this.openId.set(0); this.sampleId.set(''); this.text.set(''); this.fault.set('');
    this.load();
  }

  private load(): void {
    const d = this.domain();
    this.api.meta(d).subscribe({
      next: m => { if (d !== this.domain()) return; this.error.set(''); this.meta.set(m); if (!this.text() && m.samples.length) this.pick(m.samples[1].id); this.refresh(); },
      error: () => this.error.set('Cannot reach the API at http://localhost:5080. Restart the backend so it includes the extraction endpoints.')
    });
    this.api.settings().subscribe({ next: s => { this.settings.set(s); this.form.set({ ...s.config }); }, error: () => {} });
  }

  private refresh(): void {
    const d = this.domain();
    this.api.runs(d).subscribe(r => { if (d === this.domain()) this.runs.set(r); });
    this.api.downstream(d).subscribe(r => { if (d === this.domain()) this.accepted.set(r); });
  }

  pick(id: string): void {
    const s: Sample | undefined = this.meta()?.samples.find(x => x.id === id);
    this.sampleId.set(s?.id ?? ''); this.result.set(null);
    if (s) { this.channel.set(s.channel); this.text.set(s.text); this.fault.set(s.fault); }
    else { this.text.set(''); this.fault.set(''); }
  }

  run(): void {
    this.busy.set(true); this.error.set(''); this.result.set(null);
    this.api.process({ domain: this.domain(), sampleId: this.sampleId() || undefined, channel: this.channel(), text: this.text(), fault: this.fault() }).subscribe({
      next: r => { this.busy.set(false); this.result.set(r); this.refresh(); },
      error: e => { this.busy.set(false); this.error.set(this.msg(e)); }
    });
  }

  openReview(r: Run): void {
    this.openId.set(r.id); this.note.set(''); this.reviewError.set('');
    this.edits.set(Object.fromEntries(r.fields.map(f => [f.name, f.value ?? ''])));
  }
  edit(name: string, v: string): void { this.edits.update(e => ({ ...e, [name]: v })); }

  review(r: Run, action: 'approve' | 'reject'): void {
    this.reviewError.set('');
    this.api.review(r.id, { action, fields: this.edits(), reviewer: this.reviewer(), note: this.note() }).subscribe({
      next: () => this.refresh(),
      error: e => this.reviewError.set(this.msg(e))
    });
  }

  patch(key: keyof Config, value: string | number): void { this.saveMsg.set(''); this.form.update(f => f && { ...f, [key]: value }); }
  save(): void {
    const c = this.form(); if (!c) return;
    this.api.save({ ...c, by: this.reviewer() || 'Admin' }).subscribe({
      next: s => { this.settings.set(s); this.form.set({ ...s.config }); this.saveMsg.set(`Saved. Current version is v${s.config.version}.`); },
      error: e => this.saveMsg.set(this.msg(e))
    });
  }

  reset(): void {
    this.api.reset().subscribe({ next: () => { this.result.set(null); this.openId.set(0); this.refresh(); }, error: e => this.error.set(this.msg(e)) });
  }

  label(o: string): string { return o === 'NeedsReview' ? 'Needs review' : o; }
  flagged(s: string): boolean { return s !== 'Extracted' && s !== 'Verified'; }
  pct(v: number): string { return Math.round(v * 100) + '%'; }
  time(iso: string): string { return iso.slice(0, 19).replace('T', ' '); }
  private msg(e: HttpErrorResponse): string { return e.status === 0 ? 'Cannot reach the API. Is the backend running?' : (e.error?.error ?? e.message); }
}
