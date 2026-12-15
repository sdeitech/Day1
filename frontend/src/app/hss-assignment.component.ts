import { Component, computed, signal } from '@angular/core';

const STORAGE_KEY = 'ekia-capabilities-done';

interface Capability { name: string; detail: string; }

/** Day 2026-12-15: LLM & RAG - Enterprise Knowledge Intelligence Agent (HSS + ESS). */
@Component({
  selector: 'app-hss-assignment',
  standalone: true,
  template: `
    <div class="page">
      <header class="hero">
        <span class="tag">Assignment &middot; 15 Dec 2026</span>
        <h1>LLM &amp; RAG - Building an Enterprise Knowledge Intelligence Agent</h1>
        <p>One reusable agent. Two business domains.</p>
      </header>

      <section class="card">
        <h2>Two business domains, one agent</h2>
        <div class="grid">
          <article class="sub hss">
            <span class="badge">HSS</span>
            <h3>Tristate Chronic Care Chart Review</h3>
            <p class="muted">Healthcare use case: physicians and staff search patient information across many documents.</p>
          </article>
          <article class="sub ess">
            <span class="badge">ESS</span>
            <h3>World Archives</h3>
            <p class="muted">Archive use case: the same agent searches and answers from the archive's documents.</p>
          </article>
        </div>
      </section>

      <section class="card">
        <h2>The problem (HSS scenario)</h2>
        <ul>
          @for (p of problem; track p) { <li>{{ p }}</li> }
        </ul>
        <p class="callout">Here RAG and an LLM are important.</p>
      </section>

      <section class="card">
        <h2>What to build</h2>
        <p>An agent that <b>understands the user's query</b>, <b>retrieves information from multiple documents</b>, and responds with a
           <b>meaningful summary and a reference to the source document</b> - for both the HSS and the ESS use case.</p>
        <ol class="flow">
          @for (s of flow; track s) { <li>{{ s }}</li> }
        </ol>
      </section>

      <section class="card">
        <h2>Rules the agent must follow</h2>
        <div class="grid">
          <article class="sub allow">
            <h3>Access control</h3>
            <ul>
              @for (r of accessRules; track r) { <li>{{ r }}</li> }
            </ul>
          </article>
          <article class="sub abstain">
            <h3>Abstention - no random answers</h3>
            <ul>
              @for (r of abstainRules; track r) { <li>{{ r }}</li> }
            </ul>
            <p class="say">Say: "The information is not available."</p>
          </article>
        </div>
      </section>

      <section class="card">
        <h2>Core capabilities
          <span class="count">{{ doneCount() }} / {{ capabilities.length }}</span>
        </h2>
        <p class="muted">Tick each capability as you complete it (saved in this browser).</p>
        <div class="bar"><div [style.width.%]="(doneCount() / capabilities.length) * 100"></div></div>
        <ul class="checks">
          @for (c of capabilities; track c.name; let i = $index) {
            <li [class.done]="done().has(i)">
              <label>
                <input type="checkbox" [checked]="done().has(i)" (change)="toggle(i)" />
                <span><b>{{ c.name }}</b> - {{ c.detail }}</span>
              </label>
            </li>
          }
        </ul>
      </section>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .page { max-width: 1000px; margin: 12px auto 0; display: flex; flex-direction: column; gap: 14px; }
    .hero { background: linear-gradient(135deg, #0f172a, #1e3a8a); color: #fff; border-radius: 14px; padding: 22px 24px; }
    .hero h1 { margin: 8px 0; font-size: 23px; }
    .hero p { margin: 0; font-size: 15px; color: #cbd5e1; }
    .tag { font-size: 11px; background: rgba(255,255,255,.15); padding: 3px 10px; border-radius: 99px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 16px 20px; }
    h2 { margin: 0 0 10px; font-size: 16px; display: flex; align-items: center; gap: 10px; }
    h3 { margin: 0 0 6px; font-size: 14px; }
    p { margin: 0 0 10px; font-size: 14px; line-height: 1.55; }
    .muted { color: var(--muted); font-size: 13px; }
    ul, ol { margin: 0; padding-left: 20px; font-size: 13.5px; line-height: 1.65; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .sub { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; background: #f8fafc; }
    .sub.hss { background: #eff6ff; border-color: #bfdbfe; }
    .sub.ess { background: #faf5ff; border-color: #e9d5ff; }
    .sub.allow { background: #f0fdf4; border-color: #bbf7d0; }
    .sub.abstain { background: #fffbeb; border-color: #fde68a; }
    .badge { display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: .05em; background: #0f172a; color: #fff; padding: 2px 9px; border-radius: 99px; margin-bottom: 6px; }
    .callout { margin: 10px 0 0; font-weight: 600; color: var(--brand-dark); }
    .say { margin: 10px 0 0; font-weight: 600; font-size: 13px; }
    .flow li { margin-bottom: 2px; }
    .count { font-size: 11px; font-weight: 600; color: var(--brand-dark); background: var(--brand-soft); border-radius: 999px; padding: 2px 9px; }
    .bar { height: 6px; background: #e2e8f0; border-radius: 99px; overflow: hidden; margin: 8px 0 10px; }
    .bar div { height: 100%; background: linear-gradient(90deg, #3b82f6, #22c55e); transition: width .3s; }
    .checks { list-style: none; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .checks li { border: 1px solid var(--line); border-radius: 9px; padding: 8px 12px; background: #f8fafc; }
    .checks li.done { background: #f0fdf4; border-color: #bbf7d0; }
    .checks li.done span { color: var(--muted); }
    .checks label { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; font-size: 13.5px; line-height: 1.5; }
    .checks input { margin-top: 3px; }
    @media (max-width: 800px) { .grid { grid-template-columns: 1fr; } }
  `]
})
export class HssAssignmentComponent {
  readonly problem = [
    'A physician works in a clinic and treats about 1,000 patients.',
    'Patient data is stored across multiple documents, such as lab records and medical summaries.',
    "To find a vital sign or any detail for a patient, someone has to go through each document - this is hectic.",
    'If the hospital has multiple organizations, finding any specific data becomes a much bigger problem.'
  ];

  readonly flow = [
    'The user asks a question in natural language.',
    'The agent understands the query and works out which patient and which information is needed.',
    'It retrieves the relevant information from the multiple documents the user is allowed to see.',
    'The LLM responds with a meaningful summary.',
    'The response includes a reference to the document each piece of information came from.'
  ];

  readonly accessRules = [
    'Information is retrieved only for staff or physicians who are allowed to see it.',
    'The user must have access to the patient, and the documents, that they search.',
    'Only authorized documents are ever passed to the LLM.'
  ];

  readonly abstainRules = [
    'If the searched information is not available, the LLM must not generate a random answer.',
    'It must clearly say that the information is not available.',
    'It never invents values or document references.'
  ];

  readonly capabilities: Capability[] = [
    { name: 'Document retrieval', detail: 'find the right passages across many documents (RAG).' },
    { name: 'Contextual understanding', detail: 'understand the question and the retrieved content, not only keywords.' },
    { name: 'Summarisation', detail: 'turn the retrieved content into a meaningful, short answer.' },
    { name: 'Citations', detail: 'reference the source document for every answer.' },
    { name: 'Access control', detail: 'return only what the logged-in staff or physician is authorized to see.' },
    { name: 'Abstention', detail: 'say "not available" instead of guessing when nothing is found.' }
  ];

  readonly done = signal<Set<number>>(this.load());
  readonly doneCount = computed(() => this.done().size);

  toggle(i: number): void {
    this.done.update(s => {
      const n = new Set(s);
      n.has(i) ? n.delete(i) : n.add(i);
      return n;
    });
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...this.done()])); } catch { /* storage unavailable */ }
  }

  private load(): Set<number> {
    try { return new Set<number>(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')); }
    catch { return new Set<number>(); }
  }
}
