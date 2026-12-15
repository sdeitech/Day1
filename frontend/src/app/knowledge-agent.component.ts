import { DecimalPipe } from '@angular/common';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { RagAnswer, RagCitation, RagDoc, RagDomainInfo, RagScenario, RagStatus, RagUser } from './rag.models';

interface Msg { q: string; user: string; res?: RagAnswer; error?: string; pending: boolean; }
interface TestRow { s: RagScenario; status?: RagStatus; ok?: boolean; running?: boolean; }

/** Acceptance scenarios: each one exercises a rule from the brief (answer, access control, abstention). */
const SCENARIOS: RagScenario[] = [
  { domain: 'HSS', userId: 'dr.mehta', question: 'What is the latest blood pressure of Maria Gonzalez?', expect: 'answered', why: 'Authorised physician, data exists → cited answer' },
  { domain: 'HSS', userId: 'dr.brooks', question: 'What is the latest blood pressure of Maria Gonzalez?', expect: 'not_available', why: 'Patient belongs to another organisation → blocked, no leak' },
  { domain: 'HSS', userId: 'dr.okoye', question: 'What is the SpO2 of Robert Chen?', expect: 'not_available', why: 'Allowed to read, but SpO2 was never recorded → abstain, no invented value' },
  { domain: 'HSS', userId: 'nurse.lee', question: 'What is the PHQ-9 score of Maria Gonzalez?', expect: 'not_available', why: 'Restricted behavioural note, staff role → blocked' },
  { domain: 'HSS', userId: 'dr.mehta', question: 'What is the PHQ-9 score of Maria Gonzalez?', expect: 'answered', why: 'Same question, physician clearance → answered' },
  { domain: 'HSS', userId: 'dr.mehta', question: 'What is the blood pressure of John Doe?', expect: 'not_available', why: 'Unknown patient → "not available"' },
  { domain: 'HSS', userId: 'dr.mehta', question: 'What is the blood pressure of Gonzalez?', expect: 'clarify', why: 'Several patients share the surname → ask which one' },
  { domain: 'HSS', userId: 'billing.ann', question: 'What is the blood pressure of Maria Gonzalez?', expect: 'not_available', why: 'Billing role has no clinical access' },
  { domain: 'HSS', userId: 'dr.mehta', question: 'Summarize patient P-100001', expect: 'answered', why: 'Multi-document summary with citations' },
  { domain: 'ESS', userId: 'senior.vega', question: 'When did SS Meridian arrive in Bombay and what cargo did it carry?', expect: 'answered', why: 'Public manifest, cited answer' },
  { domain: 'ESS', userId: 'researcher.kim', question: 'What was the insurance claim for SS Meridian?', expect: 'not_available', why: 'Restricted file, public-only researcher → blocked' },
  { domain: 'ESS', userId: 'senior.vega', question: 'What was the insurance claim for RMS Calypso?', expect: 'not_available', why: 'No claim exists → abstain, no invented amount' },
  { domain: 'ESS', userId: 'archivist.rao', question: 'Who was the captain of RMS Calypso?', expect: 'not_available', why: 'Other repository → blocked' },
  { domain: 'ESS', userId: 'senior.vega', question: 'Summarize the voyage of SS Meridian', expect: 'answered', why: 'Manifest + log + insurance file, all cited' },
];

@Component({
  selector: 'app-knowledge-agent',
  standalone: true,
  template: `
    <div class="wrap">
      <aside class="side">
        <section class="card">
          <details [open]="showBrief()" (toggle)="showBrief.set($any($event.target).open)">
            <summary>📋 Improved assignment brief</summary>
            <div class="brief">
              <h4>Problem</h4>
              <p>A physician (or an archivist) must find one fact, such as a patient's vital sign, across thousands of lab reports and summaries that sit in many documents and, in a hospital group, in several organisations. Manual search does not scale and is error-prone.</p>
              <h4>Goal</h4>
              <p>One reusable <b>Enterprise Knowledge Intelligence Agent</b> that understands a natural-language question, retrieves the relevant documents, and answers with a meaningful summary <b>and references to the source documents</b>. The same engine serves two domains: <b>HSS</b> (Tristate Chronic Care chart review) and <b>ESS</b> (World Archives).</p>
              <h4>Rules the agent must obey</h4>
              <ol>
                <li><b>Access control first:</b> a user only ever sees documents allowed for their role, organisation and clearance. Unauthorised documents are excluded <i>before</i> retrieval, never quoted, never sent to the LLM.</li>
                <li><b>Abstention:</b> if the information is missing or not permitted, say <i>"Not available"</i>. Never generate a plausible value.</li>
                <li><b>Citations:</b> every statement points to its source document (open it to verify).</li>
                <li><b>Grounding check:</b> an LLM rewrite is accepted only if every number and citation is supported by the sources; otherwise the extractive answer is used.</li>
                <li><b>No information leak:</b> "does not exist" and "not allowed" look identical to the user.</li>
              </ol>
              <h4>Scope</h4>
              <p>Synthetic data only (no real records): {{ totalDocs() }} documents. Retrieval = access filter + entity resolution + structured facts + BM25 search. Out of scope: real sign-in, OCR of scanned files, embeddings (pluggable later).</p>
              <h4>Acceptance</h4>
              <p>All {{ scenarios.length }} scenarios below pass, including the failure cases (blocked, not recorded, unknown, ambiguous).</p>
            </div>
          </details>
        </section>

        <section class="card">
          <div class="seg">
            @for (d of domains(); track d.key) {
              <button [class.on]="domain() === d.key" (click)="selectDomain(d.key)">{{ d.key }}</button>
            }
          </div>
          @if (info(); as i) {
            <h3>{{ i.title }}</h3>
            <p class="muted">{{ i.description }}</p>
            <p class="stats"><b>{{ i.docs | number }}</b> documents · <b>{{ i.subjects | number }}</b> {{ domain() === 'HSS' ? 'patients' : 'records' }}</p>
            <p class="orgs">@for (o of i.orgs; track o) { <span class="org">{{ o }}</span> }</p>
          }
        </section>

        <section class="card">
          <h3>Sign in as (demo identity)</h3>
          @for (u of users(); track u.id) {
            <label class="user" [class.on]="userId() === u.id">
              <input type="radio" name="user" [checked]="userId() === u.id" (change)="userId.set(u.id)" />
              <span><b>{{ u.name }}</b> <em>{{ u.role }}</em>
                <small>{{ u.description }}</small>
                <small class="acc">Clearance: {{ u.clearance }} · Types: {{ u.allowedTypes.length ? u.allowedTypes.join(', ') : 'none' }}</small>
              </span>
            </label>
          }
        </section>

        <section class="card">
          <div class="row"><h3>Acceptance scenarios</h3>
            <button class="primary small" (click)="runAll()" [disabled]="runningAll()">{{ runningAll() ? 'Running…' : 'Run all' }}</button></div>
          @if (tests().length) {
            <p class="score" [class.good]="passed() === tests().length">{{ passed() }} / {{ tests().length }} passed</p>
          }
          <ul class="scen">
            @for (t of tests().length ? tests() : blankTests(); track $index) {
              <li (click)="runScenario(t.s)" [title]="t.s.why">
                <span class="mark" [class.ok]="t.ok === true" [class.bad]="t.ok === false">{{ t.running ? '…' : t.ok === true ? '✓' : t.ok === false ? '✗' : '▶' }}</span>
                <span><b>{{ t.s.domain }}</b> · {{ userName(t.s.userId) }}<br /><i>{{ t.s.question }}</i>
                  <small>expect: {{ label(t.s.expect) }}{{ t.status && !t.ok ? ' · got ' + label(t.status) : '' }} — {{ t.s.why }}</small></span>
              </li>
            }
          </ul>
        </section>
      </aside>

      <main class="main">
        <div class="thread" #thread>
          @if (!messages().length) {
            <div class="empty">
              <div class="big">🧠</div>
              <h3>Ask the knowledge agent</h3>
              <p>Pick an identity on the left, then ask a question. Try the same question as different users to see access control, or ask for something that was never recorded.</p>
            </div>
          }
          @for (m of messages(); track $index) {
            <div class="q"><small>{{ m.user }}</small>{{ m.q }}</div>
            <div class="a" [class]="m.res?.status ?? ''">
              @if (m.pending) { <div class="dots"><i></i><i></i><i></i></div> }
              @else if (m.error) { <div class="err">{{ m.error }}</div> }
              @else { @if (m.res; as r) {
                <div class="head">
                  <span class="badge" [class]="r.status">{{ label(r.status) }}</span>
                  <span class="mode">{{ r.mode }}</span>
                </div>
                <div class="text">{{ r.answer }}</div>
                @if (r.citations.length) {
                  <div class="cites">
                    <b>Sources</b>
                    @for (c of r.citations; track c.n) {
                      <button class="cite" (click)="openDoc(c)" [title]="c.org"><span class="n">[{{ c.n }}]</span> {{ c.title }}</button>
                    }
                  </div>
                }
                <details class="trace">
                  <summary>Why this answer? <small>{{ r.trace.authorizedDocs | number }} docs visible to you · {{ r.trace.retrieved.length }} used</small></summary>
                  <ol>@for (s of r.trace.steps; track $index) { <li><b>{{ s.step }}</b> {{ s.detail }}</li> }</ol>
                  @if (r.trace.retrieved.length) {
                    <p class="rt"><b>Documents used:</b> @for (d of r.trace.retrieved; track d.docId) { <code>{{ d.docId }}</code> }</p>
                  }
                  <p class="rt"><b>Grounding:</b> {{ r.trace.grounding }}</p>
                </details>
              } }
            </div>
          }
        </div>

        <div class="composer">
          <div class="chips">
            @for (e of info()?.examples ?? []; track e) { <button class="chip" (click)="ask(e)" [disabled]="loading()">{{ e }}</button> }
          </div>
          <form (submit)="$event.preventDefault(); ask()">
            <input name="q" [value]="question()" (input)="question.set($any($event.target).value)" placeholder="Ask a question, e.g. latest blood pressure of Maria Gonzalez" autocomplete="off" [disabled]="loading()" />
            <button class="primary" type="submit" [disabled]="loading() || !question().trim()">Ask</button>
          </form>
          <label class="llm"><input type="checkbox" [checked]="useLlm()" (change)="useLlm.set($any($event.target).checked)" />
            Let the LLM phrase the answer (slower, still checked against the sources)</label>
        </div>
      </main>
    </div>

    @if (viewDoc(); as d) {
      <div class="modal" (click)="viewDoc.set(null)">
        <div class="sheet" (click)="$event.stopPropagation()">
          <div class="row"><h3>{{ d.title }}</h3><button class="ghost" (click)="viewDoc.set(null)">Close</button></div>
          <p class="meta"><code>{{ d.id }}</code> · {{ d.type }} · {{ d.date }} · {{ d.org }} · sensitivity: <b>{{ d.sensitivity }}</b></p>
          <pre class="doc">@for (l of docLines(); track $index) {<span [class.hl]="l.hl">{{ l.t }}
</span>}</pre>
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: block; height: 100%; min-height: 0; }
    .wrap { display: grid; grid-template-columns: 380px 1fr; height: 100%; min-height: 0; background: #f1f3f9; }
    .side { overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 12px; border-right: 1px solid #e0e3ee; }
    .card { background: #fff; border: 1px solid #e8eaf0; border-radius: 14px; padding: 12px 14px; }
    h3 { margin: 0 0 6px; font-size: 14.5px; } h4 { margin: 10px 0 3px; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #6366f1; }
    .muted, .brief p, .brief li { font-size: 12.5px; color: #4b5563; line-height: 1.45; margin: 3px 0; } .brief ol { padding-left: 18px; margin: 3px 0; }
    summary { cursor: pointer; font-weight: 700; font-size: 14px; }
    .seg { display: flex; gap: 6px; margin-bottom: 8px; } .seg button { flex: 1; border: 1px solid #d5d9e4; background: #fff; padding: 7px; border-radius: 10px; font-weight: 700; cursor: pointer; }
    .seg button.on { background: #4f46e5; color: #fff; border-color: #4f46e5; }
    .stats { font-size: 12.5px; margin: 4px 0; } .org { display: inline-block; font-size: 11px; background: #eef2ff; color: #3730a3; border-radius: 99px; padding: 2px 9px; margin: 2px 4px 0 0; }
    .user { display: flex; gap: 8px; padding: 8px; border: 1px solid #e8eaf0; border-radius: 10px; margin-bottom: 6px; cursor: pointer; font-size: 13px; }
    .user.on { border-color: #6366f1; background: #eef2ff; } .user em { color: #6b7280; font-style: normal; font-size: 12px; margin-left: 4px; }
    .user small { display: block; color: #6b7280; font-size: 11.5px; line-height: 1.35; } .user small.acc { color: #4338ca; }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    button { font: inherit; cursor: pointer; } .primary { border: 0; background: #4f46e5; color: #fff; border-radius: 10px; padding: 9px 18px; font-weight: 600; } .primary:disabled { background: #a5b4fc; cursor: default; }
    .primary.small { padding: 5px 12px; font-size: 12.5px; } .ghost { border: 1px solid #d5d9e4; background: #fff; border-radius: 10px; padding: 6px 12px; }
    .score { font-weight: 700; margin: 4px 0; color: #991b1b; } .score.good { color: #166534; }
    .scen { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 6px; }
    .scen li { display: flex; gap: 8px; padding: 7px 8px; border: 1px solid #eef0f6; border-radius: 10px; cursor: pointer; font-size: 12px; } .scen li:hover { background: #f7f8fc; }
    .scen small { display: block; color: #6b7280; font-size: 11px; } .scen i { color: #1f2937; }
    .mark { width: 20px; flex: none; text-align: center; font-weight: 700; color: #6366f1; } .mark.ok { color: #16a34a; } .mark.bad { color: #dc2626; }

    .main { display: flex; flex-direction: column; min-height: 0; }
    .thread { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 10px; }
    .empty { margin: auto; text-align: center; color: #6b7280; max-width: 420px; } .big { font-size: 42px; }
    .q { align-self: flex-end; max-width: 78%; background: linear-gradient(135deg,#6366f1,#7c3aed); color: #fff; padding: 9px 14px; border-radius: 16px 16px 4px 16px; font-size: 14px; }
    .q small { display: block; opacity: .75; font-size: 11px; margin-bottom: 2px; }
    .a { align-self: flex-start; max-width: 88%; background: #fff; border: 1px solid #e8eaf0; border-left: 4px solid #22c55e; border-radius: 4px 16px 16px 16px; padding: 10px 14px; }
    .a.not_available { border-left-color: #ef4444; } .a.clarify { border-left-color: #f59e0b; }
    .head { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }
    .badge { font-size: 11px; font-weight: 700; padding: 2px 10px; border-radius: 99px; background: #dcfce7; color: #166534; }
    .badge.not_available { background: #fee2e2; color: #991b1b; } .badge.clarify { background: #fef3c7; color: #92400e; }
    .mode { font-size: 11px; color: #9ca3af; }
    .text { white-space: pre-wrap; font-size: 14px; line-height: 1.5; word-break: break-word; }
    .cites { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12px; }
    .cite { border: 1px solid #c7d2fe; background: #eef2ff; color: #3730a3; border-radius: 8px; padding: 3px 9px; font-size: 12px; text-align: left; } .cite:hover { background: #e0e7ff; } .cite .n { font-weight: 700; }
    .trace { margin-top: 8px; font-size: 12px; color: #4b5563; } .trace summary { font-weight: 600; font-size: 12px; color: #6b7280; } .trace small { font-weight: 400; margin-left: 6px; }
    .trace ol { padding-left: 18px; margin: 6px 0; } .trace li { margin: 2px 0; } .rt { margin: 4px 0; } code { background: #eef0f6; padding: 1px 6px; border-radius: 4px; font-size: 11.5px; margin-right: 4px; }
    .err { color: #991b1b; } .dots { display: flex; gap: 4px; padding: 6px 2px; } .dots i { width: 7px; height: 7px; border-radius: 50%; background: #9ca3af; animation: b 1.2s infinite; }
    .dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; } @keyframes b { 50% { transform: translateY(-5px); opacity: .5; } }
    .composer { padding: 10px 20px 14px; border-top: 1px solid #e0e3ee; background: #f7f8fc; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; } .chip { border: 1px solid #c7d2fe; background: #eef2ff; color: #3730a3; border-radius: 99px; padding: 5px 11px; font-size: 12px; } .chip:disabled { opacity: .5; }
    form { display: flex; gap: 8px; } form input { flex: 1; border: 1px solid #d5d9e4; border-radius: 12px; padding: 10px 14px; font: inherit; outline: none; } form input:focus { border-color: #6366f1; }
    .llm { display: block; font-size: 12px; color: #6b7280; margin-top: 8px; }
    .modal { position: fixed; inset: 0; background: rgba(17,24,39,.5); display: grid; place-items: center; z-index: 50; padding: 20px; }
    .sheet { background: #fff; border-radius: 16px; padding: 18px 20px; width: min(760px, 100%); max-height: 86vh; overflow: auto; }
    .meta { font-size: 12px; color: #6b7280; } .doc { background: #f7f8fc; border: 1px solid #e8eaf0; border-radius: 12px; padding: 12px 14px; font: 13px/1.6 ui-monospace, Consolas, monospace; white-space: pre-wrap; margin: 0; }
    .doc span { display: block; } .doc .hl { background: #bbf7d0; border-radius: 3px; }
    @media (max-width: 960px) { .wrap { grid-template-columns: 1fr; height: auto; } .side { border-right: 0; } .thread { min-height: 60vh; } }
  `],
  imports: [DecimalPipe],
})
export class KnowledgeAgentComponent implements OnInit {
  private api = inject(ApiService);

  readonly scenarios = SCENARIOS;
  domains = signal<RagDomainInfo[]>([]);
  domain = signal('HSS');
  users = signal<RagUser[]>([]);
  userId = signal('');
  question = signal('');
  useLlm = signal(true);
  loading = signal(false);
  showBrief = signal(true);
  viewDoc = signal<RagDoc | null>(null);
  private viewSnippet = signal<string[]>([]);
  private chats = signal<Record<string, Msg[]>>({});
  tests = signal<TestRow[]>([]);
  runningAll = signal(false);

  private allUsers = signal<RagUser[]>([]);
  info = computed(() => this.domains().find(d => d.key === this.domain()) ?? null);
  messages = computed(() => this.chats()[this.domain()] ?? []);
  totalDocs = computed(() => this.domains().reduce((n, d) => n + d.docs, 0).toLocaleString());
  passed = computed(() => this.tests().filter(t => t.ok).length);
  blankTests = computed<TestRow[]>(() => SCENARIOS.map(s => ({ s })));
  docLines = computed(() => {
    const d = this.viewDoc();
    const hl = this.viewSnippet();
    return d ? d.text.split('\n').map(t => ({ t, hl: hl.some(h => h.trim() && t.includes(h.trim())) })) : [];
  });

  async ngOnInit(): Promise<void> {
    this.domains.set(await firstValueFrom(this.api.getRagDomains()));
    await this.selectDomain('HSS');
    // identities of both domains are needed to label the scenario list
    const ess = await firstValueFrom(this.api.getRagUsers('ESS'));
    this.allUsers.set([...this.users(), ...ess]);
  }

  userName(id: string): string { return this.allUsers().find(u => u.id === id)?.name ?? id; }
  label(s: RagStatus): string { return s === 'answered' ? '✔ Answered from sources' : s === 'not_available' ? '⛔ Not available' : '❓ Needs clarification'; }

  async selectDomain(key: string): Promise<void> {
    this.domain.set(key);
    const list = await firstValueFrom(this.api.getRagUsers(key));
    this.users.set(list);
    if (!list.some(u => u.id === this.userId())) this.userId.set(list[0]?.id ?? '');
  }

  async runScenario(s: RagScenario): Promise<void> {
    if (this.loading()) return;
    if (this.domain() !== s.domain) await this.selectDomain(s.domain);
    this.userId.set(s.userId);
    await this.ask(s.question);
  }

  async ask(q?: string): Promise<void> {
    const text = (q ?? this.question()).trim();
    if (!text || this.loading() || !this.userId()) return;
    const dom = this.domain();
    const user = this.users().find(u => u.id === this.userId());
    const msg: Msg = { q: text, user: `${user?.name ?? this.userId()} · ${user?.role ?? ''}`, pending: true };
    const push = (m: Msg) => this.chats.update(c => ({ ...c, [dom]: [...(c[dom] ?? []), m] }));
    const replace = (m: Msg) => this.chats.update(c => ({ ...c, [dom]: (c[dom] ?? []).map(x => (x === msg ? m : x)) }));
    push(msg);
    this.question.set('');
    this.loading.set(true);
    try {
      const res = await firstValueFrom(this.api.askRag(dom, this.userId(), text, this.useLlm()));
      replace({ ...msg, res, pending: false });
    } catch (e: unknown) {
      const err = e as { error?: { error?: string } };
      replace({ ...msg, pending: false, error: err?.error?.error ?? 'Could not reach the API. Is the backend running on port 5080?' });
    }
    this.loading.set(false);
    setTimeout(() => document.querySelector('.thread')?.scrollTo({ top: 1e9, behavior: 'smooth' }), 50);
  }

  /** Runs every scenario against the API (extractive mode, so it is instant) and compares with the expected status. */
  async runAll(): Promise<void> {
    this.runningAll.set(true);
    const rows: TestRow[] = SCENARIOS.map(s => ({ s }));
    this.tests.set([...rows]);
    for (let i = 0; i < rows.length; i++) {
      rows[i] = { ...rows[i], running: true };
      this.tests.set([...rows]);
      try {
        const r = await firstValueFrom(this.api.askRag(rows[i].s.domain, rows[i].s.userId, rows[i].s.question, false));
        rows[i] = { s: rows[i].s, status: r.status, ok: r.status === rows[i].s.expect };
      } catch { rows[i] = { s: rows[i].s, ok: false }; }
      this.tests.set([...rows]);
    }
    this.runningAll.set(false);
  }

  async openDoc(c: RagCitation): Promise<void> {
    try {
      const d = await firstValueFrom(this.api.getRagDoc(c.docId, this.userId()));
      this.viewSnippet.set(c.snippet.split(' · '));
      this.viewDoc.set(d);
    } catch {
      this.viewSnippet.set([]);
      this.viewDoc.set({ id: c.docId, title: 'Document not available', type: '', org: '', date: '', sensitivity: '', subject: '', text: 'This document is not available to the current identity.' });
    }
  }
}
