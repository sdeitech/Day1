import type { DateTime } from 'luxon';
import { HAS_MEDICATIONS, LIST_FIELDS, SCALARS, type FieldSpec } from './schemas.js';
import { spokenToDigits, spokenToDigitsMapped } from './spoken.js';
import type { MedEntry } from './normalize.js';
import type { FormExtraction, FormScenario, Origin, Provenance, Rec } from './types.js';

export interface Span { start: number; end: number }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Finds `quote` in `text` and returns 0-based [start,end) offsets into `text`. Offsets are always computed here, never trusted
 * from a model. Order: case-insensitive exact, whitespace-tolerant, then number-word tolerant (search the digit-converted
 * text and map back to the original so offsets always refer to what was actually said).
 */
export function locate(text: string, quote: string | null | undefined, region?: Span): Span | null {
  const q = (quote ?? '').trim();
  if (!q) return null;
  const from = region?.start ?? 0;
  const hay = region ? text.slice(region.start, region.end) : text;
  const find = (h: string, needle: string): Span | null => {
    const i = h.toLowerCase().indexOf(needle.toLowerCase());
    if (i >= 0) return { start: i, end: i + needle.length };
    const m = new RegExp(needle.split(/\s+/).map(esc).join('\\s+'), 'i').exec(h);
    return m ? { start: m.index, end: m.index + m[0].length } : null;
  };
  const direct = find(hay, q);
  if (direct) return { start: direct.start + from, end: direct.end + from };
  const mapped = spokenToDigitsMapped(hay);
  const q2 = spokenToDigits(q);
  for (const needle of q2 === q ? [q] : [q, q2]) {
    const f = find(mapped.text, needle);
    if (f && f.end > f.start) return { start: mapped.spans[f.start]![0] + from, end: mapped.spans[f.end - 1]![1] + from };
  }
  return null;
}

/** 1-based line/column of an offset (lines split on \n), and 0-based sentence index. */
export function position(text: string, start: number, end: number) {
  const before = text.slice(0, start);
  const line = before.split('\n').length;
  const column = start - (before.lastIndexOf('\n') + 1) + 1;
  const lineEnd = text.slice(0, end).split('\n').length;
  let sentence = 0;
  for (const m of text.matchAll(/[.!?;]+\s+|\n+/g)) if (m.index! + m[0].length <= start) sentence++;
  return { line, column, lineEnd, sentence };
}

export interface ProvenanceInput {
  scenario: FormScenario;
  transcript: string;
  merged: Rec;
  before: Rec;
  changed: string[];
  raw: FormExtraction;
  engine: 'llm' | 'rules';
  model: string | null;
  turn: number;
  tz: string;
  now: DateTime;
  currentProvenance: Record<string, unknown> | null;
}

const lc = (v: unknown) => String(v).toLowerCase();
const DATE_TYPES = new Set(['date']);

function rawString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null;
}

function literalIn(value: unknown, quote: string): boolean {
  const q = quote.toLowerCase();
  if (typeof value === 'number') return new RegExp(`(?<![\\d.])${esc(String(value))}(?![\\d])`).test(q);
  if (typeof value === 'string') return q.includes(value.toLowerCase());
  return false;
}

function normReason(spec: FieldSpec | undefined, q: string, value: unknown): string {
  const base = `'${q}' -> ${JSON.stringify(value)}`;
  switch (spec?.type) {
    case 'number': return `${base} (converted to kilograms)`;
    case 'phone': return `${base} (spaces/punctuation removed)`;
    case 'pincode': return `${base} (digits only)`;
    case 'email': return `${base} (spoken "at"/"dot" converted)`;
    case 'sex': return `${base} (sex synonym normalised)`;
    case 'bool': return `${base} (yes/no wording converted to boolean)`;
    case 'dimensions': return `${base} (dimension format standardised)`;
    case 'int': return `${base} (spoken or written number converted to an integer)`;
    default: return `${base} (deterministic normalisation)`;
  }
}

const ruleId = (path: string, inferredDate: boolean): string => {
  const p = path.replace(/\[\d+\]/g, '');
  if (p.startsWith('vitals.')) return 'bp_over';
  if (inferredDate) return 'relative_date';
  if (p.endsWith('_pincode')) return 'pincode';
  return p.replace(/\./g, '_');
};

/** Builds one provenance entry per populated field (scalars, each list item, each medication sub-field). */
export function buildProvenance(i: ProvenanceInput): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  const { transcript, merged, before, raw } = i;
  const today = i.now.toFormat('ccc yyyy-MM-dd');
  const ev = raw.evidence ?? {};
  const hints = raw.hints ?? {};
  const rawMeds: Rec[] = Array.isArray(raw.values.medications) ? (raw.values.medications as unknown[]).filter(isRec) : [];
  const prior = i.currentProvenance;

  const settled = (path: string, value: unknown): Provenance | null => {
    // not touched this turn: carried or user_edit
    const p = prior?.[path];
    if (prior === null || prior === undefined) {
      return mk(path, value, 'carried', null, null, 'carry', null, 0.5, null, null);
    }
    if (isRec(p) && JSON.stringify(p.value) === JSON.stringify(value)) {
      return {
        value, origin: 'carried', quote: null, start: null, end: null, line: null, column: null, sentence: null,
        turn: typeof p.turn === 'number' ? p.turn : null, method: 'carry', rule: null, model: null,
        confidence: typeof p.confidence === 'number' ? p.confidence : 0.5, reason: null,
      };
    }
    return mk(path, value, 'user_edit', null, null, 'user', null, 1, 'Value was set by the user in the form, not by this or a recorded earlier utterance.', null);
  };

  function mk(_path: string, value: unknown, origin: Origin, quote: string | null, span: Span | null, method: Provenance['method'], rule: string | null, confidence: number, reason: string | null, turn: number | null): Provenance {
    const pos = span ? position(transcript, span.start, span.end) : null;
    return {
      value, origin, quote, start: span?.start ?? null, end: span?.end ?? null, line: pos?.line ?? null, column: pos?.column ?? null,
      ...(pos && pos.lineEnd !== pos.line ? { lineEnd: pos.lineEnd } : {}), sentence: pos?.sentence ?? null,
      turn, method, rule, model: method === 'llm' ? i.model : null, confidence, reason,
    };
  }

  /** Provenance for a value set by this turn's extraction. */
  const fresh = (path: string, value: unknown, spec: FieldSpec | undefined, rawVal: unknown, evKeys: string[], opts: { kind?: 'action' | 'package' | 'freq' | 'dose' | 'list' } = {}): Provenance => {
    const method = i.engine;
    const hint = [path, ...evKeys].map((k) => hints[k]).find(Boolean);
    // 1. evidence quote (from model or rules), 2. the raw value text itself
    let evSpan: Span | null = null;
    for (const k of [path, ...evKeys]) { const q = ev[k]; if (q) { evSpan = locate(transcript, q); if (evSpan) break; } }
    const rawText = rawString(rawVal);
    let span: Span | null = evSpan;
    if (evSpan && rawText) span = locate(transcript, rawText, evSpan) ?? evSpan; // narrow to the value when it is literally inside
    if (!span && rawText) span = locate(transcript, rawText);
    if (!span && typeof value === 'string' && value) span = locate(transcript, value);
    if (!span && typeof value === 'number') span = locate(transcript, String(value));
    const conf = (d: number) => (method === 'llm' ? hint?.confidence ?? d : d);
    if (!span) {
      return mk(path, value, 'inferred', null, null, method, method === 'rules' ? ruleId(path, false) : null, Math.min(conf(0.4), 0.5),
        `The supporting quote could not be located in the transcript, so no character offsets are given (${method === 'llm' ? 'model' : 'rule'} output not verified against the text).`, i.turn);
    }
    const q = transcript.slice(span.start, span.end);
    let origin: Origin = 'extracted';
    let reason: string | null = null;
    let rid = method === 'rules' ? ruleId(path, false) : null;
    if (spec && DATE_TYPES.has(spec.type)) {
      if (!literalIn(value, q)) {
        origin = 'inferred';
        reason = `'${q}' resolved to ${String(value)} in ${i.tz} (today is ${today})`;
        if (method === 'rules') rid = ruleId(path, true);
      }
    } else if (opts.kind === 'action') {
      const verb = lc(rawText ?? q).trim();
      if (verb === value) origin = 'extracted';
      else if (/^(start|continu|stop|resum|discontinu)/.test(verb) && /(ed|ing)$/.test(verb)) { origin = 'normalized'; reason = `'${verb}' -> '${String(value)}'`; }
      else { origin = 'inferred'; reason = `action '${String(value)}' implied by '${verb}'`; }
    } else if (opts.kind === 'package') {
      const r = lc(rawText ?? q);
      if (r !== value) { origin = 'inferred'; reason = `package type derived from the counted unit '${q}' (singular form '${String(value)}')`; }
    } else if (!literalIn(value, q)) {
      const label = opts.kind === 'freq' ? `'${q}' -> '${String(value)}' (frequency abbreviation/wording standardised)` : opts.kind === 'dose' ? `'${q}' -> '${String(value)}' (dose format standardised)` : normReason(spec, q, value);
      origin = 'normalized';
      reason = label;
    }
    if (hint?.inferred) { origin = 'inferred'; reason = hint.reason ?? 'The model marked this value as implied rather than literally stated.'; }
    else if (hint?.reason && !reason && origin !== 'extracted') reason = hint.reason;
    const dflt = origin === 'extracted' ? 0.9 : origin === 'normalized' ? 0.8 : 0.65;
    return mk(path, value, origin, q, span, method, rid, conf(dflt), reason, i.turn);
  };

  // scalars
  for (const spec of SCALARS[i.scenario]) {
    const v = spec.parent ? (merged[spec.parent] as Rec | undefined)?.[spec.key] : merged[spec.key];
    if (v === undefined || v === null) continue;
    if (i.changed.includes(spec.path)) {
      const r = spec.parent ? (isRec(raw.values[spec.parent]) ? (raw.values[spec.parent] as Rec)[spec.key] : undefined) ?? raw.values[spec.key] : raw.values[spec.key];
      out[spec.path] = fresh(spec.path, v, spec, r, [], spec.type === 'pkgtype' ? { kind: 'package' } : {});
    } else out[spec.path] = settled(spec.path, v)!;
  }
  // lists
  for (const key of LIST_FIELDS[i.scenario]) {
    const list = (merged[key] as string[] | undefined) ?? [];
    const was = ((before[key] as string[] | undefined) ?? []).map(lc);
    list.forEach((item, idx) => {
      const path = `${key}[${idx}]`;
      out[path] = was.includes(lc(item)) ? settled(path, item)! : fresh(path, item, undefined, item, [key]);
    });
  }
  // medications
  if (HAS_MEDICATIONS[i.scenario]) {
    ((merged.medications as MedEntry[] | undefined) ?? []).forEach((m, idx) => {
      const rawIdx = rawMeds.findIndex((r) => rawString(r.name ?? r.drug ?? r.medication)?.toLowerCase() === m.name);
      const rm = rawIdx >= 0 ? rawMeds[rawIdx]! : rawMeds.find((r) => !rawString(r.name ?? r.drug ?? r.medication)) ?? {};
      const evKeys = rawIdx >= 0 ? [`medications[${rawIdx}]`, `medications[${rawIdx}].name`] : ['medications'];
      for (const k of ['name', 'dose', 'frequency', 'action'] as const) {
        const v = m[k];
        if (v === undefined) continue;
        const path = `medications[${idx}].${k}`;
        if (!i.changed.includes(path)) { out[path] = settled(path, v)!; continue; }
        const kind = k === 'action' ? 'action' : k === 'frequency' ? 'freq' : k === 'dose' ? 'dose' : undefined;
        out[path] = fresh(path, v, undefined, rm[k], k === 'name' ? evKeys : [`medications[${rawIdx}].${k}`, ...evKeys], kind ? { kind } : {});
        if (k === 'name') out[path] = fresh(path, v, undefined, rm.name ?? rm.drug ?? rm.medication ?? v, evKeys);
      }
    });
  }
  return out;
}

export function evidenceFromProvenance(p: Record<string, Provenance>): Record<string, string> {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) if (v.quote && (v.method === 'llm' || v.method === 'rules')) e[k] = v.quote;
  return e;
}
