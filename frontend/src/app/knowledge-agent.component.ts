import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { KbApiService } from './kb-api.service';
import { HssAssignmentComponent } from './hss-assignment.component';
import { KbAuditRow, KbDocument, KbMe, KbResponse, KbSource, KbUser, ResultCard } from './kb.models';

interface Segment { text?: string; cite?: string; }
interface Viewer { loading: boolean; error?: string; doc?: KbDocument; hits: Set<string>; sourceId?: string; }

const USER_KEY = 'kb-user-id';

/** Enterprise Knowledge Intelligence Agent: one agent, two domains (HSS chart review, ESS archives). */
@Component({
  selector: 'app-knowledge-agent',
  standalone: true,
  imports: [DatePipe, HssAssignmentComponent],
  template: `
    <div class="wrap">
      <!-- who is asking -->
      <section class="bar card">
        <div class="who">
          <label for="kb-user">Logged in as</label>
          <select id="kb-user" (change)="switchUser(+$any($event.target).value)">
            @for (u of users(); track u.id) {
              <option [value]="u.id" [selected]="u.id === userId()">{{ u.name }} - {{ u.role }} ({{ u.domain }})</option>
            }
          </select>
        </div>
        @if (me(); as m) {
          <div class="org">
            <span class="badge" [class.ess]="m.domain === 'ESS'">{{ m.domain }}</span>
            <b>{{ m.organization }}</b>
          </div>
        }
        <div class="note">Demo sign-in: the backend loads this user's organization and access grants and enforces them on every query.</div>
      </section>

      @if (apiError()) { <div class="banner">{{ apiError() }}</div> }

      <div class="grid">
        <!-- search + results -->
        <main>
          <section class="card ask">
            <form (submit)="submit($event)">
              <input type="text" placeholder="Ask about patient records or archive documents..." autocomplete="off"
                     [value]="draft()" (input)="draft.set($any($event.target).value)" />
              <button type="submit" [disabled]="!draft().trim() || !me()">Search</button>
            </form>
            <div class="chips">
              @for (q of me()?.suggestedQuestions ?? []; track q) {
                <button class="chip" (click)="ask(q)">{{ q }}</button>
              }
            </div>
          </section>

          @if (cards().length === 0) {
            <p class="empty">Ask a question or pick a suggestion. Answers show their source documents; when nothing is found the agent says so instead of guessing.</p>
          }

          @for (c of cards(); track c.id) {
            <article class="card result">
              <div class="q">{{ c.question }}</div>

              @if (c.loading) { <div class="loading">Searching authorized documents...</div> }
              @if (c.error) { <div class="err">{{ c.error }}</div> }

              @if (c.response; as r) {
                <div class="meta">
                  <span class="st" [attr.data-s]="r.status">{{ statusLabel(r.status) }}</span>
                  @if (r.confidence !== 'NONE') { <span class="pill">Confidence: {{ r.confidence }}</span> }
                  @if (r.patientName) { <span class="pill pat">Patient: {{ r.patientName }}</span> }
                  <span class="pill">{{ r.engine === 'llm' ? 'LLM summary' : 'Extractive summary' }}</span>
                </div>

                <div class="summary">@for (s of segments(r); track $index) {@if (s.cite) {<button class="cite" (click)="openSource(r, s.cite)">{{ s.cite }}</button>} @else {<span>{{ s.text }}</span>}}</div>

                @if (r.clarificationOptions.length) {
                  <div class="opts">
                    @for (o of r.clarificationOptions; track o.patientId) {
                      <button class="opt" (click)="ask(c.question, o.patientId)">{{ o.label }}</button>
                    }
                  </div>
                }

                @if (r.data.length) {
                  <table class="data">
                    <thead><tr><th>Parameter</th>@if (r.data[0].patient) {<th>Patient</th>}<th>Value</th><th>Date</th><th>Document</th></tr></thead>
                    <tbody>
                      @for (d of r.data; track $index) {
                        <tr>
                          <td>{{ d.parameter }}</td>
                          @if (r.data[0].patient) { <td>{{ d.patient }}</td> }
                          <td><b>{{ d.value }}</b></td>
                          <td>{{ d.date | date: 'yyyy-MM-dd' }}</td>
                          <td><button class="cite" (click)="openSource(r, d.sourceId)">{{ d.sourceId }}</button> {{ d.documentType }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                }

                @if (r.missingInformation.length) {
                  <div class="missing">
                    <b>Missing information</b>
                    <ul>@for (m of r.missingInformation; track m) { <li>{{ m }}</li> }</ul>
                  </div>
                }

                @if (r.sources.length) {
                  <div class="sources">
                    <div class="stitle">Source documents</div>
                    @for (s of r.sources; track s.id) {
                      <button class="src" (click)="openSource(r, s.id)">
                        <span class="sid">{{ s.id }}</span>
                        <span class="sbody">
                          <b>{{ s.documentType }}</b> - {{ s.documentDate | date: 'dd MMM yyyy' }}
                          @if (s.patientName) { <i>{{ s.patientName }}</i> }
                          <span class="ex">{{ firstLine(s.relevantContent) }}</span>
                        </span>
                        <span class="open">Open</span>
                      </button>
                    }
                  </div>
                }

                <details class="why">
                  <summary>How the agent understood this</summary>
                  <div>Intent: <code>{{ r.understanding.intent }}</code> &middot; response type: <code>{{ r.understanding.responseType }}</code></div>
                  <div>Parameters: <code>{{ r.understanding.parameters.join(', ') || 'none' }}</code> &middot; date range: <code>{{ r.understanding.dateRange || 'none' }}</code></div>
                  <div>Patient resolution: <code>{{ r.understanding.patientResolution }}</code> &middot; scope: <code>{{ r.organization }}</code></div>
                </details>
              }
            </article>
          }
        </main>

        <!-- scope + audit -->
        <aside>
          <section class="card">
            <h3>Your authorized scope</h3>
            @if (me(); as m) {
              @if (m.domain === 'HSS') {
                <ul class="scope">
                  @for (p of patientScope(); track p.id) {
                    <li><b>{{ p.name }}</b><span>MRN {{ p.mrn }} &middot; DOB {{ p.dateOfBirth }}</span></li>
                  }
                </ul>
                <p class="hint">Patients outside this list, and other organizations, are invisible to this user: the data layer never returns them.</p>
              } @else {
                <ul class="scope">
                  @for (c of collectionScope(); track c) { <li><b>{{ c }}</b><span>collection</span></li> }
                </ul>
                <p class="hint">Collections you have no grant for are invisible to this user.</p>
              }
            }
          </section>

          <section class="card">
            <h3>Audit trail <small>(your last actions)</small></h3>
            @if (audit().length === 0) { <p class="hint">No activity yet.</p> }
            <ul class="audit">
              @for (a of audit(); track a.id) {
                <li>
                  <span class="act">{{ a.action }}</span>
                  <span class="out">{{ a.outcome }}</span>
                  <span class="qtxt">{{ a.query || (a.documentIds ? 'document ' + a.documentIds : '') }}</span>
                  <small>{{ a.at }}</small>
                </li>
              }
            </ul>
          </section>
        </aside>
      </div>

      
    </div>

    <!-- original document viewer: permissions are re-checked by the API when it is opened -->
    @if (viewer(); as v) {
      <div class="backdrop" (click)="closeDoc()">
        <div class="modal" (click)="$event.stopPropagation()" role="dialog" aria-modal="true">
          <header>
            <div>
              @if (v.doc; as d) { <strong>{{ d.docType }} - {{ d.title }}</strong> } @else { <strong>Source document</strong> }
              @if (v.doc; as d) {
                <div class="sub">{{ d.documentDate }} &middot; {{ d.organization }}
                  @if (d.patientName) { &middot; {{ d.patientName }} (MRN {{ d.patientMrn }}) }
                  @if (d.collection) { &middot; collection {{ d.collection }} }
                </div>
              }
            </div>
            <button class="x" (click)="closeDoc()" aria-label="Close">&times;</button>
          </header>
          @if (v.loading) { <p class="hint">Checking permissions and opening...</p> }
          @if (v.error) { <div class="err">{{ v.error }}</div> }
          @if (v.doc; as d) {
            <div class="doc">@for (l of docLines(); track $index) {<div [class.hit]="l.hit">{{ l.text || ' ' }}</div>}</div>
            @if (d.quarantinedSections > 0) {
              <div class="warn">{{ d.quarantinedSections }} section(s) of this document looked like instructions aimed at an AI and were excluded from search and from the LLM.</div>
            }
          }
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; overflow-y: auto; }
    .wrap { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; padding-bottom: 28px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 14px 18px; }
    .bar { display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
    .who { display: flex; flex-direction: column; gap: 4px; min-width: 280px; }
    label { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
    select { padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; font: inherit; background: #fff; }
    .org { display: flex; align-items: center; gap: 8px; font-size: 14px; }
    .badge { font-size: 11px; font-weight: 700; color: #fff; background: #1d4ed8; padding: 2px 9px; border-radius: 99px; }
    .badge.ess { background: #7e22ce; }
    .note { font-size: 12px; color: var(--muted); flex: 1; min-width: 220px; }
    .banner { background: #fef2f2; color: #991b1b; padding: 9px 14px; font-size: 13px; border: 1px solid #fecaca; border-radius: 10px; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 14px; align-items: start; }
    main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    aside { display: flex; flex-direction: column; gap: 12px; }
    .ask form { display: flex; gap: 8px; }
    .ask input { flex: 1; padding: 11px 13px; border: 1px solid var(--line); border-radius: 10px; font: inherit; }
    .ask input:focus, select:focus { outline: 2px solid var(--brand-soft-line); border-color: var(--brand); }
    .ask button[type=submit] { background: var(--brand); color: #fff; border: 0; padding: 0 22px; border-radius: 10px; font-weight: 600; cursor: pointer; }
    .ask button[type=submit]:disabled { opacity: .5; cursor: default; }
    .chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 10px; }
    .chip { border: 1px solid var(--brand-soft-line); background: var(--brand-soft); color: var(--brand-dark); padding: 5px 11px; border-radius: 999px; font-size: 12.5px; cursor: pointer; text-align: left; }
    .chip:hover { background: #dbeafe; }
    .empty { color: var(--muted); font-size: 13.5px; margin: 6px 4px; }
    .q { font-weight: 600; font-size: 14.5px; padding-bottom: 8px; border-bottom: 1px solid var(--line); margin-bottom: 10px; }
    .loading { color: var(--muted); font-size: 13px; }
    .err { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
    .meta { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
    .st { font-size: 11px; font-weight: 700; padding: 3px 10px; border-radius: 99px; background: #e2e8f0; }
    .st[data-s=SUCCESS] { background: #dcfce7; color: #166534; }
    .st[data-s=PARTIAL] { background: #fef3c7; color: #92400e; }
    .st[data-s=NOT_AVAILABLE] { background: #fee2e2; color: #991b1b; }
    .st[data-s=CLARIFICATION_NEEDED] { background: #dbeafe; color: #1e40af; }
    .pill { font-size: 11px; background: #f1f5f9; color: #475569; padding: 3px 10px; border-radius: 99px; }
    .pill.pat { background: #ede9fe; color: #5b21b6; }
    .summary { white-space: pre-wrap; line-height: 1.6; font-size: 14px; }
    .cite { border: 1px solid var(--brand-soft-line); background: var(--brand-soft); color: var(--brand-dark); font-weight: 700; font-size: 11.5px; padding: 0 6px; border-radius: 6px; cursor: pointer; margin: 0 1px; }
    .cite:hover { background: #bfdbfe; }
    .opts { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
    .opt { text-align: left; border: 1px solid var(--line); background: #f8fafc; padding: 8px 12px; border-radius: 9px; cursor: pointer; font-size: 13.5px; }
    .opt:hover { background: var(--brand-soft); border-color: var(--brand); }
    table.data { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    .data th, .data td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
    .data th { background: #f8fafc; color: #475569; font-size: 11.5px; text-transform: uppercase; letter-spacing: .04em; }
    .missing { margin-top: 12px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 9px; padding: 8px 12px; font-size: 13px; }
    .missing ul { margin: 4px 0 0; padding-left: 18px; }
    .sources { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; }
    .stitle { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
    .src { display: flex; align-items: flex-start; gap: 10px; text-align: left; border: 1px solid var(--line); background: #fff; border-radius: 10px; padding: 8px 10px; cursor: pointer; }
    .src:hover { background: #f8fafc; border-color: var(--brand); }
    .sid { flex: none; background: var(--brand); color: #fff; font-weight: 700; font-size: 11px; border-radius: 6px; padding: 2px 7px; }
    .sbody { flex: 1; min-width: 0; font-size: 13px; display: flex; flex-direction: column; gap: 2px; }
    .sbody i { font-style: normal; color: #5b21b6; font-size: 12px; }
    .ex { color: var(--muted); font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .open { flex: none; font-size: 12px; color: var(--brand-dark); font-weight: 600; }
    .why { margin-top: 12px; font-size: 12.5px; color: var(--muted); }
    .why summary { cursor: pointer; }
    code { background: #f1f5f9; padding: 1px 6px; border-radius: 5px; font-size: 12px; color: #334155; }
    h3 { margin: 0 0 8px; font-size: 14px; } h3 small { font-weight: 400; color: var(--muted); }
    .scope { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .scope li { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 9px; padding: 6px 10px; background: #f8fafc; font-size: 13px; }
    .scope span { color: var(--muted); font-size: 11.5px; }
    .hint { color: var(--muted); font-size: 12px; margin: 8px 0 0; }
    .audit { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; max-height: 300px; overflow-y: auto; }
    .audit li { display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; font-size: 12px; border-bottom: 1px dashed var(--line); padding-bottom: 5px; }
    .act { font-weight: 700; color: #1e40af; } .out { color: #475569; text-align: right; }
    .qtxt { grid-column: 1 / -1; color: #334155; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .audit small { grid-column: 1 / -1; color: var(--muted); }
    .brief summary { cursor: pointer; font-weight: 600; font-size: 14px; }
    .backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, .55); display: grid; place-items: center; z-index: 50; padding: 20px; }
    .modal { background: #fff; border-radius: 14px; width: min(760px, 100%); max-height: 86vh; overflow: auto; padding: 16px 20px; }
    .modal header { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; border-bottom: 1px solid var(--line); padding-bottom: 10px; margin-bottom: 10px; }
    .sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
    .x { border: 0; background: transparent; font-size: 26px; line-height: 1; cursor: pointer; color: #64748b; }
    .doc { background: #f8fafc; border: 1px solid var(--line); border-radius: 10px; padding: 10px 0; font-family: ui-monospace, Consolas, monospace; font-size: 13px; line-height: 1.6; }
    .doc div { padding: 0 14px; white-space: pre-wrap; }
    .doc .hit { background: #fef08a; }
    .warn { margin-top: 10px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 9px; padding: 8px 12px; font-size: 12.5px; }
    @media (max-width: 960px) { .grid { grid-template-columns: 1fr; } }
  `]
})
export class KnowledgeAgentComponent implements OnInit {
  private api = inject(KbApiService);

  readonly users = signal<KbUser[]>([]);
  readonly userId = signal<number>(+(localStorage.getItem(USER_KEY) ?? 1));
  readonly me = signal<KbMe | null>(null);
  readonly cards = signal<ResultCard[]>([]);
  readonly audit = signal<KbAuditRow[]>([]);
  readonly draft = signal('');
  readonly viewer = signal<Viewer | null>(null);
  readonly apiError = signal('');
  private nextId = 1;

  readonly patientScope = computed(() =>
    (this.me()?.scope ?? []).filter((x): x is { id: number; name: string; mrn: string; dateOfBirth: string } => typeof x !== 'string'));
  readonly collectionScope = computed(() =>
    (this.me()?.scope ?? []).filter((x): x is string => typeof x === 'string'));

  readonly docLines = computed(() => {
    const v = this.viewer();
    if (!v?.doc) return [];
    return v.doc.content.replace(/\r/g, '').split('\n').map(text => ({ text, hit: text.trim().length > 0 && v.hits.has(text.trim()) }));
  });

  ngOnInit(): void {
    this.api.users().subscribe({
      next: list => {
        this.apiError.set('');
        this.users.set(list);
        if (!list.some(u => u.id === this.userId()) && list.length) this.userId.set(list[0].id);
        this.loadUser();
      },
      error: () => this.apiError.set('Cannot reach the API at http://localhost:5080. Start (or restart) the backend so it includes the knowledge endpoints.')
    });
  }

  switchUser(id: number): void {
    this.userId.set(id);
    localStorage.setItem(USER_KEY, String(id));
    // never carry one user's answers over to another user
    this.cards.set([]);
    this.viewer.set(null);
    this.loadUser();
  }

  private loadUser(): void {
    const id = this.userId();
    this.api.me(id).subscribe({ next: m => this.me.set(m), error: () => this.me.set(null) });
    this.refreshAudit();
  }

  private refreshAudit(): void {
    this.api.audit(this.userId()).subscribe({ next: a => this.audit.set(a), error: () => this.audit.set([]) });
  }

  submit(ev: Event): void {
    ev.preventDefault();
    const q = this.draft().trim();
    if (!q) return;
    this.draft.set('');
    this.ask(q);
  }

  ask(question: string, patientId?: number): void {
    const card: ResultCard = { id: this.nextId++, question, patientId, loading: true };
    this.cards.update(c => [card, ...c]);
    const uid = this.userId();
    this.api.search(uid, question, patientId).subscribe({
      next: r => { this.patch(card.id, { loading: false, response: r }); this.refreshAudit(); },
      error: (e: HttpErrorResponse) => {
        this.patch(card.id, { loading: false, error: e.status === 0 ? 'Cannot reach the API. Is the backend running?' : (e.error?.error ?? e.message) });
      }
    });
  }

  private patch(id: number, p: Partial<ResultCard>): void {
    this.cards.update(list => list.map(c => (c.id === id ? { ...c, ...p } : c)));
  }

  /** Splits the summary into plain text and [S#] citations so each citation becomes a clickable link. */
  segments(r: KbResponse): Segment[] {
    const out: Segment[] = [];
    const rx = /\[(S\d+)\]/g;
    let last = 0; let m: RegExpExecArray | null;
    while ((m = rx.exec(r.summary)) !== null) {
      if (m.index > last) out.push({ text: r.summary.slice(last, m.index) });
      out.push({ cite: m[1] });
      last = m.index + m[0].length;
    }
    if (last < r.summary.length) out.push({ text: r.summary.slice(last) });
    return out;
  }

  openSource(r: KbResponse, sourceId: string): void {
    const s: KbSource | undefined = r.sources.find(x => x.id === sourceId);
    if (!s) return;
    const hits = new Set(s.relevantContent.replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean));
    this.viewer.set({ loading: true, hits, sourceId });
    this.api.document(this.userId(), s.documentId).subscribe({
      next: doc => { this.viewer.set({ loading: false, doc, hits, sourceId }); this.refreshAudit(); },
      error: (e: HttpErrorResponse) => this.viewer.set({
        loading: false, hits,
        error: e.status === 404 ? 'This document is not available to you.' : (e.error?.error ?? e.message)
      })
    });
  }

  closeDoc(): void { this.viewer.set(null); }

  statusLabel(s: KbResponse['status']): string {
    return { SUCCESS: 'Found', PARTIAL: 'Partially found', NOT_AVAILABLE: 'Not available', CLARIFICATION_NEEDED: 'Clarification needed' }[s];
  }

  firstLine(text: string): string {
    return text.replace(/\r/g, '').split('\n').filter(l => l.trim()).join(' | ');
  }
}
