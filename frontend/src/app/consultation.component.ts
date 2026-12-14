import { Component, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { ExtractResponse } from './models';
import { HighlightTextareaComponent } from './highlight-textarea.component';
import { OutputRow, Span, StructuredOutputComponent, buildJson, buildSpans, makeRow } from './structured-output.component';

const SAMPLE = `Doctor: Good morning. Can you tell me your name and patient ID?
Patient: Good morning doctor. My name is Rahul Sharma, patient ID is P-10234.
Doctor: How old are you, and what brings you in today?
Patient: I'm 45 years old, male. I've had fever and a dry cough for the past 3 days, and a bit of a headache.
Doctor: Any medical history or allergies?
Patient: I have diabetes for 6 years and hypertension. I'm allergic to penicillin. I take Metformin 500 mg twice a day.
Doctor: Let me check your blood pressure. It's 150/95. Your symptoms look like a viral upper respiratory infection.
Doctor: Continue Metformin 500 mg twice daily. I'll start you on Paracetamol 650 mg three times a day for fever, and Azithromycin 500 mg once daily for 3 days. Stop Amlodipine 5 mg once daily for now.
Doctor: Let's get a chest X-ray, a complete blood count and an HbA1c test.
Doctor: Come back for a follow-up in 1 week.`;

@Component({
  selector: 'app-consultation',
  standalone: true,
  imports: [StructuredOutputComponent, HighlightTextareaComponent],
  template: `
    <section class="left">
      <div class="head">
        <h2>Doctor–patient conversation</h2>
        <button class="ghost" (click)="loadSample()">Load sample</button>
      </div>
      <p class="hint">Paste or type the conversation (use <code>Doctor:</code> / <code>Patient:</code> prefixes for best results). The agent extracts the structured clinical note.</p>
      <app-highlight-textarea class="ta" [(value)]="transcript" [spans]="spans()" placeholder="Doctor: Good morning, what's your name?&#10;Patient: ..." />
      @if (spans().length) { <div class="legend">Highlighted in the conversation: <mark class="e">extracted</mark> <mark class="i">inferred</mark></div> }
      <div class="actions">
        <button class="primary" (click)="extract()" [disabled]="loading() || !transcript().trim()">
          {{ loading() ? 'Extracting…' : 'Extract details' }}
        </button>
        <button class="ghost" (click)="clear()" [disabled]="loading()">Clear</button>
        <span class="count">{{ transcript().length }} chars</span>
      </div>
      @if (error()) { <div class="err">{{ error() }}</div> }
    </section>

    <section class="right">
      @if (!result()) {
        <div class="empty">
          <div class="big">🩺</div>
          <p>The extracted note will appear here.</p>
          <small>Required fields are marked <b class="star">*</b> and highlighted if they were not found in the conversation.</small>
        </div>
      } @else {
        <div class="head">
          <h2>Extracted note</h2>
          <span class="pill" [class.ok]="missing().length === 0">
            {{ missing().length === 0 ? '✓ all required fields found' : missing().length + ' required missing' }}
          </span>
        </div>
        <p class="hint">Engine: <b>{{ result()!.mode === 'mock' ? 'offline rule-based extractor' : result()!.mode }}</b></p>
        @if (result()!.warning) { <div class="warn">{{ result()!.warning }}</div> }

        <app-structured-output [rows]="rows()" />

        <details class="json">
          <summary>JSON output</summary>
          <button class="ghost small" (click)="copy()">{{ copied() ? 'Copied ✓' : 'Copy JSON' }}</button>
          <pre>{{ json() }}</pre>
        </details>
      }
    </section>
  `,
  styles: [`
    :host { display: grid; grid-template-columns: minmax(340px, 1fr) minmax(400px, 1.2fr); height: 100%; min-height: 0; }
    section { padding: 18px; overflow-y: auto; min-height: 0; }
    .left { background: #fff; border-right: 1px solid #e8eaf0; display: flex; flex-direction: column; }
    .right { background: #f1f3f9; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    h2 { font-size: 15px; margin: 0; } h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #6b7280; margin: 18px 0 8px; }
    .hint { font-size: 12.5px; color: #6b7280; margin: 6px 0 10px; } code { background: #eef0f6; padding: 1px 5px; border-radius: 4px; }
    .ta { flex: 1; min-height: 300px; }
    .legend { margin-top: 8px; font-size: 12px; color: #6b7280; } .legend mark { padding: 1px 8px; border-radius: 99px; color: #1f2937; font-size: 11.5px; } .legend .e { background: #bbf7d0; } .legend .i { background: #fde68a; }
    textarea { flex: 1; min-height: 300px; width: 100%; resize: none; border: 1px solid #d5d9e4; border-radius: 12px; padding: 12px 14px; font: 13.5px/1.55 ui-monospace, Consolas, monospace; outline: none; }
    textarea:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
    .actions { display: flex; gap: 8px; align-items: center; margin-top: 12px; } .count { margin-left: auto; font-size: 12px; color: #9ca3af; }
    button { font: inherit; font-size: 14px; border-radius: 10px; padding: 9px 16px; cursor: pointer; }
    .primary { border: 0; background: #4f46e5; color: #fff; font-weight: 600; } .primary:disabled { background: #a5b4fc; cursor: default; }
    .ghost { border: 1px solid #d5d9e4; background: #fff; } .ghost:hover:not(:disabled) { background: #f3f4f8; } .small { padding: 4px 10px; font-size: 12px; }
    .err { margin-top: 10px; background: #fef2f2; border: 1px solid #fecaca; color: #991b1b; padding: 8px 12px; border-radius: 10px; font-size: 13px; }
    .warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; padding: 8px 12px; border-radius: 10px; font-size: 13px; margin-bottom: 8px; }
    .empty { height: 100%; display: grid; place-content: center; text-align: center; color: #6b7280; gap: 4px; } .big { font-size: 42px; }
    .star, i { color: #dc2626; font-style: normal; }
    .pill { font-size: 12px; font-weight: 600; padding: 3px 10px; border-radius: 99px; background: #fee2e2; color: #991b1b; } .pill.ok { background: #dcfce7; color: #166534; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; } .grid.two { margin-top: 18px; }
    .f { background: #fff; border: 1px solid #e8eaf0; border-radius: 12px; padding: 8px 12px; } .f.wide { grid-column: span 1; }
    .f label { display: block; font-size: 11.5px; color: #6b7280; margin-bottom: 2px; } .f div { font-size: 14.5px; font-weight: 500; word-break: break-word; }
    .miss { background: #fef2f2 !important; border-color: #fca5a5 !important; } .miss div { color: #b91c1c; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; } .chip { background: #eef2ff; color: #3730a3; border-radius: 99px; padding: 4px 12px; font-size: 13px; }
    .chip.inv { background: #ecfeff; color: #155e75; } .none { color: #9ca3af; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 12px; overflow: hidden; border: 1px solid #e8eaf0; font-size: 13.5px; }
    th { text-align: left; font-size: 11.5px; color: #6b7280; padding: 8px 12px; background: #f7f8fc; } td { padding: 8px 12px; border-top: 1px solid #eef0f6; }
    td.miss { background: #fef2f2; color: #b91c1c; }
    .act { font-size: 11.5px; font-weight: 700; padding: 2px 9px; border-radius: 99px; text-transform: uppercase; background: #e5e7eb; }
    .start { background: #dcfce7; color: #166534; } .continue { background: #dbeafe; color: #1e40af; } .stop { background: #fee2e2; color: #991b1b; }
    .json { margin-top: 18px; } .json summary { cursor: pointer; font-size: 13px; color: #4b5563; margin-bottom: 8px; }
    pre { background: #1f2937; color: #e5e7eb; border-radius: 12px; padding: 12px; font-size: 12px; overflow: auto; max-height: 360px; }
    @media (max-width: 860px) { :host { grid-template-columns: 1fr; height: auto; } }
  `],
})
export class ConsultationComponent {
  private api = inject(ApiService);

  transcript = signal('');
  /** the exact text that was analysed - highlights are only shown while the box still holds it */
  analyzed = signal('');
  loading = signal(false);
  error = signal<string | null>(null);
  result = signal<ExtractResponse | null>(null);
  copied = signal(false);

  rows = computed<OutputRow[]>(() => {
    const r = this.result();
    if (!r) return [];
    const d = r.data, inf = new Set(r.inferred ?? []);
    const rows: OutputRow[] = [
      makeRow("patient_name", d.patient_name, true, inf), makeRow("patient_id", d.patient_id, true, inf),
      makeRow("age", d.age, true, inf), makeRow("sex", d.sex, true, inf),
      makeRow("chief_complaint", d.chief_complaint, true, inf), makeRow("duration", d.duration, true, inf),
      makeRow("vitals.bp_systolic", d.vitals?.bp_systolic, false, inf), makeRow("vitals.bp_diastolic", d.vitals?.bp_diastolic, false, inf),
      makeRow("history", d.history, false, inf),
    ];
    if (d.medications.length === 0) rows.push(makeRow("medications", null, false, inf));
    d.medications.forEach((m, i) => {
      rows.push(makeRow(`medications[${i}].name`, m.name, true, inf), makeRow(`medications[${i}].dose`, m.dose, true, inf),
        makeRow(`medications[${i}].frequency`, m.frequency, true, inf), makeRow(`medications[${i}].action`, m.action, false, inf));
    });
    rows.push(makeRow("investigations", d.investigations, false, inf), makeRow("diagnosis", d.diagnosis, false, inf),
      makeRow("follow_up_date", d.follow_up_date, false, inf));
    return rows;
  });
  missing = computed(() => this.result()?.missingRequired ?? []);
  json = computed(() => buildJson(this.result()?.data ?? {}, this.rows()));

  spans = computed<Span[]>(() => {
    const r = this.result();
    return r && this.analyzed() === this.transcript() ? buildSpans(this.transcript(), this.rows(), r.evidence ?? {}) : [];
  });

  isMissing(key: string): boolean { return this.missing().includes(key); }

  loadSample(): void { this.transcript.set(SAMPLE); }
  clear(): void { this.transcript.set(''); this.result.set(null); this.error.set(null); }

  extract(): void {
    const sent = this.transcript();
    this.loading.set(true);
    this.error.set(null);
    this.api.extractConsultation(sent).subscribe({
      next: r => { this.analyzed.set(sent); this.result.set(r); this.loading.set(false); },
      error: e => {
        this.error.set(e?.error?.error ?? 'Could not reach the API. Is the backend running on port 5080?');
        this.loading.set(false);
      },
    });
  }

  copy(): void {
    navigator.clipboard?.writeText(this.json()).then(() => {
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1500);
    });
  }
}
