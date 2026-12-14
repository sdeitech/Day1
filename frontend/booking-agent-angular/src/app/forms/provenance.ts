import { MEDICATION_FIELDS, ScenarioDef, allFields } from './form-schemas';
import { getPath, isObj, pathLabel } from './form-logic';

export type Origin = 'extracted' | 'normalized' | 'inferred' | 'user_edit' | 'carried';
export type Method = 'llm' | 'rules' | 'user' | 'carry';

export const ORIGINS: readonly Origin[] = ['extracted', 'normalized', 'inferred', 'user_edit', 'carried'];

export interface Provenance {
  value: unknown;
  origin: Origin;
  quote: string | null;
  start: number | null;
  end: number | null;
  line: number | null;
  column: number | null;
  lineEnd?: number | null;
  sentence?: number | null;
  turn: number | null;
  method: Method;
  rule: string | null;
  model: string | null;
  confidence: number | null;
  reason: string | null;
  /** Original origin when this entry is shown as carried over. */
  carriedFrom?: Origin;
}

export const ORIGIN_META: Record<Origin, { label: string; icon: string; hint: string }> = {
  extracted: { label: 'Extracted', icon: '✓', hint: 'Appears literally in what was said or typed' },
  normalized: { label: 'Normalized', icon: '⇄', hint: 'Literal text transformed deterministically' },
  inferred: { label: 'Inferred', icon: '✦', hint: 'Derived, not literally stated' },
  user_edit: { label: 'Manual edit', icon: '✎', hint: 'Typed by hand' },
  carried: { label: 'Carried over', icon: '↺', hint: 'Set in an earlier turn, unchanged' },
};

export const LOW_CONFIDENCE = 0.6;

export function mapOrigin(raw: unknown): Origin {
  const t = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  if (t === 'manual' || t === 'manual_edit' || t === 'user') return 'user_edit';
  if (t === 'carry' || t === 'carried_over') return 'carried';
  return (ORIGINS as readonly string[]).includes(t) ? (t as Origin) : 'inferred';
}

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

export function normalizeProvenance(raw: unknown): Provenance | null {
  if (!isObj(raw)) return null;
  const origin = mapOrigin(raw['origin']);
  const method = raw['method'];
  const conf = typeof raw['confidence'] === 'number' && Number.isFinite(raw['confidence']) ? Math.min(1, Math.max(0, raw['confidence'])) : null;
  let start = int(raw['start']);
  let end = int(raw['end']);
  if (start === null || end === null || end <= start) start = end = null;
  return {
    value: raw['value'],
    origin,
    quote: str(raw['quote']),
    start,
    end,
    line: int(raw['line']),
    column: int(raw['column']),
    lineEnd: int(raw['lineEnd']),
    sentence: int(raw['sentence']),
    turn: int(raw['turn']),
    method: method === 'llm' || method === 'rules' || method === 'user' || method === 'carry' ? method : origin === 'user_edit' ? 'user' : origin === 'carried' ? 'carry' : 'rules',
    rule: str(raw['rule']),
    model: str(raw['model']),
    confidence: conf,
    reason: str(raw['reason']),
  };
}

export function normalizeProvenanceMap(raw: unknown): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  if (!isObj(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const p = normalizeProvenance(v);
    if (p) out[k] = p;
  }
  return out;
}

// ---------- descriptions ----------

export function describeSpan(p: Provenance): string {
  if (p.start === null || p.end === null) return p.origin === 'inferred' ? 'inferred, no direct source' : p.origin === 'user_edit' ? 'typed by hand, no transcript source' : 'no transcript span';
  const pos = p.line !== null && p.column !== null ? `line ${p.line}, col ${p.column} · ` : '';
  return `${pos}chars ${p.start}–${p.end}`;
}

export function methodLabel(p: Provenance): string {
  switch (p.method) {
    case 'llm':
      return `LLM${p.model ? ' ' + p.model : ''}`;
    case 'rules':
      return `Rules${p.rule ? ' · ' + p.rule : ''}`;
    case 'user':
      return 'You (manual edit)';
    default:
      return 'Carried over';
  }
}

export function confidenceLabel(p: Provenance): string {
  return p.confidence === null ? 'n/a' : `${Math.round(p.confidence * 100)}%`;
}

/** Whether a "carried" entry should still show its original origin in detail views. */
export function originDetail(p: Provenance): string {
  return p.origin === 'carried' && p.carriedFrom ? `${ORIGIN_META.carried.label} (was ${ORIGIN_META[p.carriedFrom].label.toLowerCase()})` : ORIGIN_META[p.origin].label;
}

export function userEditEntry(value: unknown): Provenance {
  return { value, origin: 'user_edit', quote: null, start: null, end: null, line: null, column: null, turn: null, method: 'user', rule: null, model: null, confidence: 1, reason: 'Edited by hand.' };
}

// ---------- paths ----------

/** "history[0]" -> "history"; leaves other paths unchanged. Used to focus the owning control. */
export function controlPathOf(path: string): string {
  return path.replace(/^([A-Za-z_]+)\[\d+\]$/, '$1');
}

/** True when `entryPath` is the active path or an item of the active list path. */
export function pathMatches(active: string | null, entryPath: string): boolean {
  return !!active && (entryPath === active || entryPath.startsWith(active + '['));
}

/** Contract paths of every populated leaf in the form value (list items and medication cells individually). */
export function populatedPaths(def: ScenarioDef, values: unknown): string[] {
  const out: string[] = [];
  for (const section of def.sections) {
    for (const f of section.fields) {
      const v = getPath(values, f.path);
      if (f.kind === 'chips') (Array.isArray(v) ? v : []).forEach((_, i) => out.push(`${f.path}[${i}]`));
      else if (v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === '')) out.push(f.path);
    }
    if (section.medications) {
      const meds = getPath(values, 'medications');
      if (Array.isArray(meds)) {
        meds.forEach((row, i) => {
          for (const mf of MEDICATION_FIELDS) {
            const v = isObj(row) ? row[mf.path] : undefined;
            if (v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === '')) out.push(`medications[${i}].${mf.path}`);
          }
        });
      }
    }
  }
  return out;
}

export function provLabel(def: ScenarioDef, path: string): string {
  const m = /^(\w+)\[(\d+)\]$/.exec(path);
  if (m) {
    const f = allFields(def).find((x) => x.path === m[1]);
    if (f) return `${f.label} #${Number(m[2]) + 1}`;
  }
  return pathLabel(def, path);
}

// ---------- merge across turns ----------

/**
 * Merges this turn's provenance into the accumulated map. Carried entries keep the span of the turn that
 * set the value (so the source viewer can still highlight it) but show as "Carried over".
 */
export function mergeProvenance(prev: Record<string, Provenance>, incoming: Record<string, Provenance>): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  const carry = (old: Provenance, entry?: Provenance): Provenance =>
    old.origin === 'user_edit' ? old : { ...old, value: entry?.value ?? old.value, origin: 'carried', carriedFrom: old.carriedFrom ?? old.origin };
  for (const [path, e] of Object.entries(incoming)) {
    const old = prev[path];
    out[path] = e.origin === 'carried' && old ? carry(old, e) : e;
  }
  for (const [path, old] of Object.entries(prev)) {
    if (!(path in out)) out[path] = carry(old);
  }
  return out;
}

/** Entries for `changedPaths` built from legacy `evidence` quotes (agents without `provenance`). */
export function fallbackProvenance(
  transcript: string,
  evidence: Record<string, string>,
  values: unknown,
  def: ScenarioDef,
  changed: string[],
  info: { turn: number; engine: 'llm' | 'rules'; model: string | null },
): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  const touched = (path: string): boolean => changed.some((c) => c === path || path.startsWith(c + '[') || path.startsWith(c + '.'));
  for (const path of populatedPaths(def, values)) {
    if (!touched(path)) continue;
    const quote = evidence[path] ?? evidence[controlPathOf(path)] ?? null;
    const at = quote ? transcript.toLowerCase().indexOf(quote.toLowerCase()) : -1;
    const found = quote !== null && at >= 0;
    const before = found ? transcript.slice(0, at).split('\n') : [];
    out[path] = {
      value: getPath(values, path),
      origin: found ? 'extracted' : 'inferred',
      quote: found ? transcript.slice(at, at + quote.length) : null,
      start: found ? at : null,
      end: found ? at + quote.length : null,
      line: found ? before.length : null,
      column: found ? before[before.length - 1].length + 1 : null,
      turn: info.turn,
      method: info.engine,
      rule: null,
      model: info.model,
      confidence: null,
      reason: found ? null : quote ? 'Quote not found in the transcript; no direct source.' : 'The agent did not report a source quote.',
    };
  }
  return out;
}

/** Keeps entries only for populated paths; fills gaps (changed this turn -> inferred, otherwise typed by hand). */
export function reconcileProvenance(
  prov: Record<string, Provenance>,
  def: ScenarioDef,
  values: unknown,
  changed: string[] = [],
  turn: number | null = null,
): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  for (const path of populatedPaths(def, values)) {
    const value = getPath(values, path);
    const have = prov[path];
    if (have) {
      out[path] = have;
      continue;
    }
    const wasChanged = changed.some((c) => c === path || path.startsWith(c + '['));
    out[path] = wasChanged
      ? { ...userEditEntry(value), origin: 'inferred', quote: null, turn, method: 'rules', confidence: null, reason: 'The agent set this value without reporting a source.' }
      : userEditEntry(value);
  }
  return out;
}

/** Marks a hand edit locally; lists are re-indexed per item so existing items keep their origin. */
export function markManual(prev: Record<string, Provenance>, def: ScenarioDef, values: unknown, path: string): Record<string, Provenance> {
  const next: Record<string, Provenance> = { ...prev };
  const field = allFields(def).find((f) => f.path === path);
  if (field?.kind === 'chips') {
    const items = (getPath(values, path) as string[] | undefined) ?? [];
    const old = Object.entries(prev).filter(([k]) => k.startsWith(path + '['));
    old.forEach(([k]) => delete next[k]);
    items.forEach((item, i) => {
      const same = old.find(([, p]) => String(p.value).toLowerCase() === item.toLowerCase());
      next[`${path}[${i}]`] = same ? same[1] : userEditEntry(item);
    });
    return next;
  }
  const v = getPath(values, path);
  if (v === null || v === undefined || (typeof v === 'string' && v.trim() === '')) delete next[path];
  else next[path] = userEditEntry(v);
  return next;
}

/** Re-indexes `base[i].x` entries after row `removed` was deleted. */
export function shiftRows(prov: Record<string, Provenance>, base: string, removed: number): Record<string, Provenance> {
  const out: Record<string, Provenance> = {};
  const re = new RegExp(`^${base}\\[(\\d+)\\](.*)$`);
  for (const [k, v] of Object.entries(prov)) {
    const m = re.exec(k);
    if (!m) out[k] = v;
    else {
      const i = Number(m[1]);
      if (i < removed) out[k] = v;
      else if (i > removed) out[`${base}[${i - 1}]${m[2]}`] = v;
    }
  }
  return out;
}

// ---------- summaries ----------

export function originCounts(prov: Record<string, Provenance>): Record<Origin, number> {
  const c: Record<Origin, number> = { extracted: 0, normalized: 0, inferred: 0, user_edit: 0, carried: 0 };
  for (const p of Object.values(prov)) c[p.origin]++;
  return c;
}

export function lowConfidence(prov: Record<string, Provenance>, threshold = LOW_CONFIDENCE): { path: string; entry: Provenance }[] {
  return Object.entries(prov)
    .filter(([, p]) => p.confidence !== null && p.confidence < threshold && p.origin !== 'user_edit')
    .map(([path, entry]) => ({ path, entry }))
    .sort((a, b) => (a.entry.confidence ?? 0) - (b.entry.confidence ?? 0));
}

// ---------- table ----------

export interface ProvRow {
  path: string;
  label: string;
  value: string;
  entry: Provenance;
}

export type SortKey = 'field' | 'origin' | 'confidence';

export function provRows(def: ScenarioDef, prov: Record<string, Provenance>): ProvRow[] {
  return Object.entries(prov).map(([path, entry]) => ({
    path,
    label: provLabel(def, path),
    value: Array.isArray(entry.value) ? entry.value.join(', ') : entry.value === null || entry.value === undefined ? '' : String(entry.value),
    entry,
  }));
}

export function sortRows(rows: ProvRow[], key: SortKey, dir: 'asc' | 'desc'): ProvRow[] {
  const f = dir === 'asc' ? 1 : -1;
  const val = (r: ProvRow): string | number =>
    key === 'field' ? r.label.toLowerCase() : key === 'origin' ? ORIGINS.indexOf(r.entry.origin) : (r.entry.confidence ?? -1);
  return [...rows].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    const c = x < y ? -1 : x > y ? 1 : a.path.localeCompare(b.path, undefined, { numeric: true });
    return c * f;
  });
}

export function filterRows(rows: ProvRow[], origin: Origin | 'all'): ProvRow[] {
  return origin === 'all' ? rows : rows.filter((r) => r.entry.origin === origin);
}

// ---------- export ----------

export interface TurnText {
  id: number;
  text: string;
  source: 'voice' | 'text';
}

export function exportProvenance(def: ScenarioDef, turns: TurnText[], prov: Record<string, Provenance>, values: unknown, now: Date = new Date()): object {
  return {
    scenario: def.id,
    exportedAt: now.toISOString(),
    note: 'start/end are 0-based character offsets (end exclusive) into the transcript of the turn given by `turn`.',
    transcript: turns.map((t) => ({ turn: t.id, source: t.source, text: t.text })),
    values,
    provenance: prov,
  };
}

// ---------- source viewer spans ----------

export interface SpanInput {
  path: string;
  start: number;
  end: number;
  origin: Origin;
}

export interface Piece {
  text: string;
  paths: string[];
  origin: Origin | null;
}

/**
 * Splits a turn's text into pieces by span boundaries. Overlapping spans produce pieces that list every
 * covering path; the piece colour comes from the narrowest covering span. Invalid spans are ignored.
 */
export function buildPieces(text: string, spans: SpanInput[]): Piece[] {
  const valid = spans.filter((s) => Number.isInteger(s.start) && Number.isInteger(s.end) && s.start >= 0 && s.end > s.start && s.start < text.length).map((s) => ({ ...s, end: Math.min(s.end, text.length) }));
  const cuts = new Set<number>([0, text.length]);
  valid.forEach((s) => {
    cuts.add(s.start);
    cuts.add(s.end);
  });
  const points = [...cuts].sort((a, b) => a - b);
  const pieces: Piece[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const cover = valid.filter((s) => s.start <= a && s.end >= b);
    const narrowest = [...cover].sort((x, y) => x.end - x.start - (y.end - y.start))[0];
    pieces.push({ text: text.slice(a, b), paths: cover.map((c) => c.path), origin: narrowest ? narrowest.origin : null });
  }
  return pieces;
}

/** Splits pieces on newlines so each returned line can carry a gutter number. */
export function pieceLines(pieces: Piece[]): Piece[][] {
  const lines: Piece[][] = [[]];
  for (const p of pieces) {
    const parts = p.text.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part !== '') lines[lines.length - 1].push({ ...p, text: part });
    });
  }
  return lines;
}
