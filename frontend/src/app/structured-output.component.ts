import { Component, computed, input } from '@angular/core';

export type FieldStatus = 'extracted' | 'inferred' | 'missing';

export interface OutputRow {
  /** field key / path, e.g. patient_name or medications[0].dose */
  field: string;
  value: string | string[] | null | undefined;
  required: boolean;
  /** key used to look the row up in the backend's "inferred" list (defaults to field) */
  status: FieldStatus;
}

/** Builds a row; status is derived from the value + the backend's list of inferred keys. */
export function makeRow(field: string, value: string | string[] | number | boolean | null | undefined, required: boolean, inferred: Set<string>): OutputRow {
  const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
  const text = empty ? null : Array.isArray(value) ? value : String(value);
  return { field, value: text, required, status: empty ? 'missing' : inferred.has(field) ? 'inferred' : 'extracted' };
}

@Component({
  selector: 'app-structured-output',
  standalone: true,
  template: `
    <div class="wrap">
      <h3 class="title">Structured output</h3>
      <div class="badges">
        <span class="b ext"><b>EXTRACTED</b> {{ counts().extracted }}</span>
        <span class="b inf"><b>INFERRED</b> {{ counts().inferred }}</span>
        <span class="b mis"><b>MISSING</b> {{ counts().missing }}</span>
      </div>
      <table>
        <thead><tr><th>FIELD</th><th>VALUE</th><th class="st">STATUS</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.field) {
            <tr [class.req-miss]="r.status === 'missing' && r.required">
              <td class="field"><code>{{ r.field }}</code>@if (r.required) { <i title="required">*</i> }</td>
              <td class="val">
                @if (r.value === null || r.value === undefined) { <span class="none">—</span> }
                @else if (isArray(r.value)) {
                  <span class="chips">@for (v of asArray(r.value); track v) { <span class="chip">{{ v }}</span> }</span>
                } @else { {{ r.value }} }
              </td>
              <td class="st"><span class="tag" [class]="r.status">{{ r.status }}</span></td>
            </tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: [`
    .wrap { background: #fff; border: 1px solid #e8eaf0; border-radius: 14px; padding: 14px 16px; }
    .title { margin: 0 0 10px; font-size: 16px; color: #111827; text-transform: none; letter-spacing: 0; }
    .badges { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .b { font-size: 12.5px; padding: 3px 10px; border-radius: 999px; display: inline-flex; gap: 8px; }
    .b b { font-size: 11px; letter-spacing: .04em; }
    .ext { background: #dcfce7; color: #166534; } .inf { background: #fef3c7; color: #92400e; } .mis { background: #eef0f4; color: #4b5563; }
    table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    th { text-align: left; font-size: 11px; letter-spacing: .06em; color: #6b7280; padding: 8px 10px; border-bottom: 1px solid #e8eaf0; }
    td { padding: 8px 10px; border-bottom: 1px solid #f0f1f6; vertical-align: top; }
    tr:last-child td { border-bottom: 0; }
    .field code { background: transparent; font-size: 12.5px; color: #374151; } .field i { color: #dc2626; font-style: normal; margin-left: 3px; }
    .val { word-break: break-word; font-weight: 500; } .none { color: #9ca3af; }
    .st { width: 92px; text-align: right; }
    .tag { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; padding: 2px 8px; border-radius: 999px; }
    .tag.extracted { background: #dcfce7; color: #166534; } .tag.inferred { background: #fef3c7; color: #92400e; } .tag.missing { background: #eef0f4; color: #6b7280; }
    tr.req-miss { background: #fef2f2; } tr.req-miss .tag { background: #fee2e2; color: #991b1b; } tr.req-miss .none { color: #dc2626; }
    .chips { display: flex; gap: 6px; flex-wrap: wrap; } .chip { background: #eef2ff; color: #3730a3; border-radius: 999px; padding: 2px 10px; font-size: 12.5px; font-weight: 500; }
  `],
})
export class StructuredOutputComponent {
  rows = input.required<OutputRow[]>();
  counts = computed(() => {
    const c = { extracted: 0, inferred: 0, missing: 0 };
    for (const r of this.rows()) c[r.status]++;
    return c;
  });
  isArray(v: unknown): boolean { return Array.isArray(v); }
  asArray(v: unknown): string[] { return v as string[]; }
}

/** JSON shown/copied by the tabs: the extracted data plus the structured (field/value/status) view. */
export function buildJson(data: unknown, rows: OutputRow[]): string {
  const summary = { extracted: 0, inferred: 0, missing: 0 };
  for (const r of rows) summary[r.status]++;
  return JSON.stringify({
    data,
    structured_output: {
      summary,
      fields: rows.map(r => ({ field: r.field, value: r.value ?? null, status: r.status, required: r.required })),
    },
  }, null, 2);
}

export interface Span { start: number; end: number; status: 'extracted' | 'inferred'; }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function snippetsFor(row: OutputRow, evidence: Record<string, string[]>): string[] {
  const ev = evidence[row.field];
  if (ev?.length) return ev;
  const v = row.value;
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v) && /^(yes|no)$/i.test(v)) return []; // never guess where a bare yes/no came from
  const parts = Array.isArray(v) ? v : row.field === 'chief_complaint' ? String(v).split(/,\s*/) : [String(v)];
  return parts.flatMap(p => {
    let s = p.includes(': ') ? p.split(': ').pop()! : p;   // "Allergy: penicillin" -> "penicillin"
    s = s.replace(/\s*\(.*?\)\s*/g, ' ').trim();           // "Complete blood count (CBC)" -> "Complete blood count"
    return s ? [s] : [];
  });
}

/**
 * Locates, in the transcript, the text each extracted / inferred field came from.
 * Uses the backend's evidence quotes first, then falls back to finding the value itself.
 * Every snippet claims its first free (non-overlapping) occurrence.
 */
export function buildSpans(text: string, rows: OutputRow[], evidence: Record<string, string[]>): Span[] {
  const spans: Span[] = [];
  const overlaps = (a: number, b: number) => spans.some(s => a < s.end && b > s.start);
  for (const row of rows) {
    if (row.status === 'missing') continue;
    for (const raw of snippetsFor(row, evidence)) {
      const snip = raw.trim();
      if (!snip) continue;
      // "context ‹part› context": search the whole string but highlight only the ‹marked› part
      const mk = /^([^‹]*)‹([^›]+)›([^›]*)$/.exec(snip);
      const [pre, core, post] = mk ? [mk[1], mk[2], mk[3]] : ['', snip, ''];
      const part = (s: string) => escapeRe(s).replace(/\s+/g, '\\s+');
      const pattern = (/^\w/.test(pre + core) ? '(?<!\\w)' : '') + '(' + part(pre) + ')(' + part(core) + ')' + part(post) + (/\w$/.test(core + post) ? '(?!\\w)' : '');
      const re = new RegExp(pattern, 'gi');
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        const start = m.index + m[1].length, end = start + m[2].length;
        if (!overlaps(start, end)) { spans.push({ start, end, status: row.status }); break; }
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}
