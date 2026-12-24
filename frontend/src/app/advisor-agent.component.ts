import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { AdvisorDomain, AdvisorMeta, AdvisorResult, AdvisorService, Claim, Evidence, SupplierInput } from './advisor.service';

/** 24 Dec assignment: agents that recommend a laptop supplier and explain pharmacy cost rises, with evidence and provenance. */
@Component({
  selector: 'app-advisor-agent',
  standalone: true,
  template: `
    <div class="wrap">
      <section class="card bar">
        <div class="btns">
          <button class="pill" [class.on]="domain() === 'ess'" (click)="setDomain('ess')">ESS - Supplier comparison</button>
          <button class="pill" [class.on]="domain() === 'hss'" (click)="setDomain('hss')">HSS - Pharmacy benefit analytics</button>
        </div>
        <div class="flow">Plan &rarr; read authorised evidence &rarr; compute by code &rarr; explain &rarr; check every claim. Click any <span class="cite">id</span> to open its proof.</div>
        @if (result(); as r) { <span class="tag">{{ r.engine }}</span> }
      </section>

      @if (error()) { <div class="banner">{{ error() }}</div> }

      <section class="card">
        @if (domain() === 'ess') {
          <h3>Buy laptops <small>24 dummy vendor quotations</small></h3>
          @if (input(); as p) {
            <div class="grid">
              @for (f of inputs; track f.key) { <div><label [attr.for]="'in-' + f.key">{{ f.label }}</label><input [id]="'in-' + f.key" type="number" [value]="p[f.key]" (input)="patch(f.key, +$any($event.target).value)" /></div> }
            </div>
          }
        } @else {
          <h3>Why did pharmacy cost rise? <small>Jan-Sep 2026 against Jan-Sep 2025, dummy claims</small></h3>
          <div class="grid">
            <div><label for="ph-role">Your role (decides which evidence you may see)</label>
              <select id="ph-role" (change)="setRole($any($event.target).value)"><option value="analyst" [selected]="role() === 'analyst'">Analyst - totals only</option><option value="caremanager" [selected]="role() === 'caremanager'">Care manager - member records</option></select></div>
            <div><label for="ph-focus">Focus</label>
              <select id="ph-focus" (change)="diabeticOnly.set($any($event.target).value === 'dm')"><option value="all" [selected]="!diabeticOnly()">All drugs</option><option value="dm" [selected]="diabeticOnly()">Diabetes drugs only</option></select></div>
            @if (role() === 'caremanager') {
              <div><label for="ph-pat">Member (optional)</label>
                <select id="ph-pat" (change)="patientId.set($any($event.target).value)"><option value="">None</option>
                  @for (p of meta()?.patients ?? []; track p.id) { <option [value]="p.id" [selected]="patientId() === p.id">{{ p.id }} {{ p.label }} - {{ p.diabetic ? 'diabetic' : 'not diabetic' }}</option> }</select></div>
            }
          </div>
        }
        <button class="btn pri" (click)="run()" [disabled]="busy()">{{ busy() ? 'Agent working...' : 'Run the agent' }}</button>
      </section>

      @if (result(); as r) {
        @if (domain() === 'ess') {
          <section class="card pick">
            @if (r.extra.selected; as s) {
              <h3>Selected vendor: <span class="name">{{ s.vendor }}</span></h3>
              <div class="kpis">
                <div><small>Total cost</small><b>{{ inr(s.totalCost) }}</b></div><div><small>Score</small><b>{{ s.score }}</b></div>
                <div><small>Discount</small><b>{{ s.discount }}%</b></div><div><small>Warranty</small><b>{{ s.warranty }} yr</b></div>
                <div><small>Free support</small><b>{{ s.freeSupport }} yr</b></div><div><small>Extended support</small><b>{{ inr(s.extendedPerYear) }} /laptop/yr</b></div>
                <div><small>Delivery</small><b>{{ s.deliveryDays }} days</b></div>
              </div>
            } @else { <h3>No supplier passed the mandatory rules. Relax a limit and run again.</h3> }
          </section>
        }

        <section class="card">
          <h3>Explanation <small>narrative text; every highlighted number was computed by code</small></h3>
          @for (g of groups(); track g.section) {
            <h4>{{ g.section }}</h4>
            @for (c of g.claims; track c.template) {
              <p class="claim">@for (part of parts(c); track $index) { @if (part.figure) { <button class="num" (click)="figureId.set(part.figure)" [title]="'Computed figure ' + part.figure">{{ part.text }}</button> } @else {<span>{{ part.text }}</span>} }
                @for (id of c.cites; track id) { <button class="cite" (click)="open(id)">{{ id }}</button> }</p>
            }
          }
        </section>

        <section class="card">
          <h3>Computed figures <small>kept apart from the narrative</small> <span class="tag ok" [class.bad]="r.reproduced.matched !== r.reproduced.total">{{ r.reproduced.matched }} of {{ r.reproduced.total }} reproduced by code</span></h3>
          <div class="scroll tall"><table class="t"><thead><tr><th>Id</th><th>Figure</th><th>Value</th><th>Calculation</th></tr></thead>
            <tbody>@for (f of r.figures; track f.id) { <tr [class.sel]="figureId() === f.id" (click)="figureId.set(f.id)"><td>{{ f.id }}</td><td>{{ f.label }}</td><td><b>{{ f.display }}</b></td>
              <td><code>{{ figureId() === f.id ? f.formula : short(f.worked) }}</code>@if (figureId() === f.id) { <code>= {{ f.worked }}</code><div>@for (id of f.inputs; track id) { <button class="cite" (click)="open(id)">{{ id }}</button> }</div> }</td></tr> }</tbody></table></div>
        </section>

        @if (r.extra.rows; as rows) {
          <section class="card">
            <h3>All vendors <small>why chosen, why rejected</small></h3>
            <div class="scroll"><table class="t"><thead><tr><th>Rank</th><th>Vendor</th><th>Price / discount</th><th>Support (warranty + free, extended)</th><th>Total cost</th><th>Score (cost / past / support / delivery)</th><th>Reason</th></tr></thead>
              <tbody>@for (v of rows; track v.code) { <tr [class.win]="v.status === 'Selected'"><td>{{ v.rank ?? '-' }}</td><td><b>{{ v.vendor }}</b><small><button class="cite" (click)="open(v.quoteId)">{{ v.quoteId }}</button>@if (v.historyId) { <button class="cite" (click)="open(v.historyId)">{{ v.historyId }}</button> } @else { no past orders }</small></td>
                <td>{{ inr(v.unitPrice) }}<small>{{ v.discount }}% off</small></td><td>{{ v.warranty }} + {{ v.freeSupport }} yr<small>{{ inr(v.extendedPerYear) }}/yr after</small></td>
                <td>{{ inr(v.totalCost) }}</td><td>{{ v.score ?? '-' }}@if (v.score) { <small>{{ v.costScore }} / {{ v.historyScore }} / {{ v.supportScore }} / {{ v.deliveryScore }}</small> }</td>
                <td><span class="tag" [class.ok]="v.status === 'Selected'" [class.bad]="v.status === 'Rejected'">{{ v.status }}</span>@for (x of v.reasons; track x) { <small>{{ x }}</small> }</td></tr> }</tbody></table></div>
          </section>
        }

        @if (r.extra.drivers; as drivers) {
          <section class="card">
            <h3>Cost drivers by drug <small>change split into price, number of fills, and both together</small></h3>
            <div class="scroll"><table class="t"><thead><tr><th>Drug</th><th>2025</th><th>2026</th><th>Change</th><th>Price</th><th>Fills</th><th>Both</th></tr></thead>
              <tbody>@for (d of drivers; track d.code) { <tr><td><b>{{ d.drug }}</b><small>{{ d.class }}</small><button class="cite" (click)="open('RX25-' + d.code)">RX25-{{ d.code }}</button><button class="cite" (click)="open('RX26-' + d.code)">RX26-{{ d.code }}</button></td>
                <td>{{ usd(d.cost25) }}</td><td>{{ usd(d.cost26) }}</td><td [class.up]="d.change > 0"><b>{{ usd(d.change) }}</b><span class="meter"><i [style.width.%]="width(d.change)"></i></span></td><td>{{ usd(d.priceEffect) }}</td><td>{{ usd(d.volumeEffect) }}</td><td>{{ usd(d.mixEffect) }}</td></tr> }</tbody></table></div>
          </section>
        }

        <section class="card">
          <h3>Rejected claims <small>unsupported statements never reach the explanation</small></h3>
          @for (x of r.rejected; track x.text) { <div class="rej"><s>{{ x.text }}</s> @for (id of x.cites; track id) { <button class="cite" (click)="open(id)">{{ id }}</button> }<div class="why">{{ x.reason }}</div></div> }
          <h4>Test a claim yourself</h4>
          <div class="grid test">
            <div><label for="ck-text">Claim</label><input id="ck-text" [value]="claimText()" (input)="claimText.set($any($event.target).value)" placeholder="Write any statement" /></div>
            <div><label for="ck-cite">Evidence ids, comma separated</label><input id="ck-cite" [value]="claimCites()" (input)="claimCites.set($any($event.target).value)" [placeholder]="domain() === 'ess' ? 'POL-PROC-7' : 'PN-SEM'" /></div>
          </div>
          <button class="btn" (click)="checkClaim()" [disabled]="!claimText().trim()">Check claim</button>
          @if (verdict(); as v) { <div class="verdict" [class.ok]="v.accepted">{{ v.accepted ? 'Accepted' : 'Rejected' }}: {{ v.reason }}</div> }
          <p class="hint">The check confirms citations, authorisation, numbers and wording. It cannot judge meaning, so a person still reads the recommendation.</p>
        </section>

        <section class="card">
          <h3>What the agent did</h3>
          <ol class="trace">@for (s of r.trace; track s.no) { <li><b>{{ s.tool }}</b> {{ s.detail }} @for (id of s.evidence.slice(0, 6); track id) { <button class="cite" (click)="open(id)">{{ id }}</button> }@if (s.evidence.length > 6) { <small>+{{ s.evidence.length - 6 }} more</small> }</li> }</ol>
        </section>
      }
    </div>

    @if (evidence() || evidenceError()) {
      <div class="shade" (click)="close()"></div>
      <aside class="drawer">
        <button class="btn" (click)="close()">Close</button>
        @if (evidence(); as e) {
          <h3>{{ e.id }}</h3><h4>{{ e.title }}</h4><p class="hint">{{ e.source }} - {{ e.date }}</p><p>{{ e.text }}</p>
          <table class="t">@for (k of keys(e); track k) { <tr><td>{{ k }}</td><td><b>{{ e.values[k] }}</b></td></tr> }</table>
        }
        @if (evidenceError()) { <div class="banner">{{ evidenceError() }}</div> }
      </aside>
    }
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; }
    .wrap { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; padding-bottom: 28px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; min-width: 0; }
    .bar { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; } .flow { flex: 1; min-width: 260px; font-size: 12.5px; color: var(--muted); }
    .btns { display: flex; gap: 8px; flex-wrap: wrap; }
    .pill { border: 1px solid var(--line); background: #fff; padding: 8px 16px; border-radius: 99px; cursor: pointer; font: inherit; font-size: 13px; } .pill.on { background: #0f172a; color: #fff; font-weight: 600; }
    h3 { margin: 0 0 8px; font-size: 15px; } h3 small { font-weight: 400; color: var(--muted); font-size: 12.5px; } h4 { margin: 12px 0 4px; font-size: 13px; }
    label { display: block; font-size: 11.5px; color: var(--muted); margin: 6px 0 3px; }
    input, select { width: 100%; box-sizing: border-box; padding: 7px 10px; border: 1px solid var(--line); border-radius: 8px; font: inherit; font-size: 13px; background: #fff; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
    .btn { border: 1px solid var(--line); background: #fff; border-radius: 8px; padding: 7px 14px; font: inherit; font-size: 12.5px; cursor: pointer; margin-top: 10px; } .btn.pri { background: var(--brand); border-color: var(--brand); color: #fff; } .btn:disabled { opacity: .55; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 14px; font-size: 13px; border: 1px solid #fecaca; border-radius: 10px; }
    .hint { color: var(--muted); font-size: 12.5px; }
    .tag { font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 99px; background: #e2e8f0; display: inline-block; } .tag.ok { background: #dcfce7; color: #166534; } .tag.bad { background: #fee2e2; color: #991b1b; }
    .pick { border-color: #86efac; background: #f0fdf4; } .name { color: #166534; font-size: 19px; }
    .kpis { display: flex; flex-wrap: wrap; gap: 10px 28px; } .kpis small { display: block; color: var(--muted); font-size: 11.5px; } .kpis b { font-size: 16px; }
    .claim { margin: 4px 0; font-size: 13.5px; line-height: 1.8; }
    .num { font: inherit; font-weight: 700; background: #fef3c7; border: 1px solid #fde68a; border-radius: 6px; padding: 0 5px; cursor: pointer; }
    .cite { font: 11px Consolas, monospace; background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; border-radius: 6px; padding: 0 6px; margin-left: 4px; cursor: pointer; }
    .scroll { overflow: auto; } .tall { max-height: 320px; }
    table.t { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    .t th, .t td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
    .t th { background: #f8fafc; font-size: 11px; text-transform: uppercase; color: #475569; position: sticky; top: 0; }
    .t td small { display: block; color: var(--muted); font-size: 11.5px; } .t tr.sel { background: #fffbeb; } .t tr.win { background: #f0fdf4; }
    code { display: block; font-size: 11.5px; word-break: break-word; color: #334155; }
    .up { color: #b91c1c; } .meter { display: block; height: 5px; background: #e2e8f0; border-radius: 9px; margin-top: 3px; min-width: 80px; } .meter i { display: block; height: 100%; background: #dc2626; border-radius: 9px; }
    .rej { border: 1px solid #fecaca; background: #fef2f2; border-radius: 9px; padding: 7px 12px; margin-bottom: 6px; font-size: 13px; } .why { font-size: 12px; color: #991b1b; font-weight: 600; }
    .verdict { margin-top: 8px; border-radius: 9px; padding: 8px 12px; font-size: 13px; background: #fee2e2; color: #991b1b; } .verdict.ok { background: #dcfce7; color: #166534; }
    .trace { margin: 0; padding-left: 20px; font-size: 12.5px; line-height: 2; }
    .shade { position: fixed; inset: 0; background: rgba(15,23,42,.35); z-index: 10; }
    .drawer { position: fixed; top: 0; right: 0; bottom: 0; width: min(420px, 92vw); background: #fff; z-index: 11; padding: 14px 20px; overflow-y: auto; font-size: 13px; line-height: 1.6; box-shadow: -8px 0 24px rgba(0,0,0,.15); }
  `]
})
export class AdvisorAgentComponent implements OnInit {
  private api = inject(AdvisorService);

  readonly inputs: { key: keyof SupplierInput; label: string }[] = [
    { key: 'quantity', label: 'Laptops to buy' }, { key: 'coverYears', label: 'Support needed (years)' }, { key: 'maxDeliveryDays', label: 'Max delivery (days)' },
    { key: 'maxUnitPrice', label: 'Max price per laptop (₹)' }, { key: 'costWeight', label: 'Weight: cost' }, { key: 'historyWeight', label: 'Weight: past experience' },
    { key: 'supportWeight', label: 'Weight: support' }, { key: 'deliveryWeight', label: 'Weight: delivery' }
  ];

  readonly domain = signal<AdvisorDomain>('ess');
  readonly meta = signal<AdvisorMeta | null>(null);
  readonly input = signal<SupplierInput | null>(null);
  readonly role = signal('analyst');
  readonly diabeticOnly = signal(false);
  readonly patientId = signal('');
  readonly result = signal<AdvisorResult | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly figureId = signal('');
  readonly evidence = signal<Evidence | null>(null);
  readonly evidenceError = signal('');
  readonly claimText = signal('');
  readonly claimCites = signal('');
  readonly verdict = signal<{ accepted: boolean; reason: string } | null>(null);

  readonly groups = computed(() => {
    const out: { section: string; claims: Claim[] }[] = [];
    for (const c of this.result()?.claims ?? []) {
      const g = out.find(x => x.section === c.section);
      if (g) g.claims.push(c); else out.push({ section: c.section, claims: [c] });
    }
    return out;
  });

  ngOnInit(): void {
    this.api.meta().subscribe({
      next: m => { this.meta.set(m); this.input.set({ ...m.defaults }); this.run(); },
      error: () => this.error.set('Cannot reach the API at http://localhost:5080. Restart the backend so it includes the advisor endpoints.')
    });
  }

  setDomain(d: AdvisorDomain): void { this.domain.set(d); this.reset(); this.run(); }
  setRole(r: string): void { this.role.set(r); this.patientId.set(''); this.reset(); }
  private reset(): void { this.result.set(null); this.verdict.set(null); this.claimText.set(''); this.claimCites.set(''); this.figureId.set(''); this.close(); }
  patch(key: keyof SupplierInput, v: number): void { this.input.update(p => p && { ...p, [key]: v }); }

  run(): void {
    const d = this.domain(), input = this.input();
    if (d === 'ess' && !input) return;
    this.busy.set(true); this.error.set(''); this.figureId.set('');
    const call = d === 'ess' ? this.api.suppliers(input!) : this.api.pharmacy(this.role(), this.diabeticOnly(), this.patientId());
    call.subscribe({
      next: r => { this.busy.set(false); if (d === this.domain()) this.result.set(r); },
      error: e => { this.busy.set(false); this.result.set(null); this.error.set(this.msg(e)); }
    });
  }

  open(id: string): void {
    this.close();
    this.api.evidence(id, this.domain(), this.role()).subscribe({ next: e => this.evidence.set(e), error: e => this.evidenceError.set(this.msg(e)) });
  }
  close(): void { this.evidence.set(null); this.evidenceError.set(''); }

  checkClaim(): void {
    const cites = this.claimCites().split(',').map(x => x.trim()).filter(Boolean);
    this.api.check(this.domain(), this.role(), this.claimText(), cites).subscribe({ next: v => this.verdict.set(v), error: e => this.error.set(this.msg(e)) });
  }

  /** Splits a claim so computed numbers are drawn differently from the narrative around them. */
  parts(c: Claim): { text: string; figure: string }[] {
    const figures = this.result()?.figures ?? [];
    return c.template.split(/(\{F\d+\})/).filter(Boolean).map(p => {
      const id = /^\{(F\d+)\}$/.exec(p)?.[1] ?? '';
      return id ? { text: figures.find(f => f.id === id)?.display ?? p, figure: id } : { text: p, figure: '' };
    });
  }

  keys(e: Evidence): string[] { return Object.keys(e.values); }
  short(s: string): string { return s.length > 90 ? s.slice(0, 90) + ' ...' : s; }
  inr(v: number | null): string { return v == null ? '-' : '₹' + Math.round(v).toLocaleString('en-US'); }
  usd(v: number): string { return (v < 0 ? '-$' : '$') + Math.abs(Math.round(v)).toLocaleString('en-US'); }
  width(v: number): number { const max = Math.max(...(this.result()?.extra.drivers ?? []).map(d => Math.abs(d.change)), 1); return (Math.max(v, 0) / max) * 100; }
  private msg(e: HttpErrorResponse): string { return e.status === 0 ? 'Cannot reach the API. Is the backend running?' : (e.error?.error ?? e.message); }
}
