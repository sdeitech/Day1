// The structured output: one JSON document per record, with every field's value, status,
// where it came from (exact words, character span, time in the recording) and any problems.
import { allFields, type FieldDef, type UseCaseDef } from "../schemas/index.js";
import { MODEL, PROVIDER } from "../config.js";
import { locate, type InputItem, type Source } from "./provenance.js";
import type { EvidenceItem, Issue, Validation } from "./validate.js";

export type FieldStatus =
  | "extracted" // stated in the input; see source
  | "inferred" // worked out from the input (e.g. hazardous from the commodity); see reasoning
  | "edited" // typed in by a person
  | "needs_review" // has a value, with a warning
  | "invalid" // has a value that fails a check
  | "missing" // required, no value
  | "not_provided"; // optional, no value

export interface DocField {
  key: string;
  /** Path in `record`: "age", "vitals.bp_systolic", "medications[0].dose". */
  path: string;
  label: string;
  type: FieldDef["type"];
  required: boolean;
  status: FieldStatus;
  value: unknown;
  unit: string | null;
  source: Source | null;
  reasoning: string | null;
  issues: { level: Issue["level"]; message: string }[];
  /** Lists and tables: one entry per item. */
  items: DocItem[] | null;
  /** Groups: the sub-fields. */
  fields: DocField[] | null;
}

export interface DocItem {
  index: number;
  path: string;
  status: FieldStatus;
  value: unknown;
  source: Source | null;
  /** Table rows: the cells. */
  fields: DocField[] | null;
}

export interface IntakeDocument {
  schema: string;
  use_case: UseCaseDef["id"];
  version: 1;
  generated_at: string;
  extracted_by: { provider: string; model: string };
  summary: {
    complete: boolean;
    required: number;
    filled: number;
    missing: string[];
    invalid: string[];
    needs_review: string[];
    inferred: string[];
    edited: string[];
    /** Values whose words were found in the input / all values with a quote. */
    sources_verified: number;
    sources_total: number;
  };
  inputs: { index: number; source: string; text: string; segments?: InputItem["segments"] }[];
  /** Plain values, ready to send to another system. */
  record: Record<string, unknown>;
  fields: DocField[];
  notes: string[];
}

const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
const RANK: Record<FieldStatus, number> = { invalid: 6, missing: 5, needs_review: 4, edited: 3, inferred: 2, extracted: 1, not_provided: 0 };
const worst = (list: FieldStatus[], fallback: FieldStatus): FieldStatus =>
  list.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), list.length ? "not_provided" : fallback);

interface Ctx {
  evidence: Map<string, EvidenceItem>;
  issues: Map<string, Issue[]>;
  edited: Set<string>;
  inputs: InputItem[];
}

/** Evidence for a path, or for its nearest parent (a row quote covers its cells). */
function evidenceFor(ctx: Ctx, path: string): EvidenceItem | undefined {
  let p = path;
  for (;;) {
    const e = ctx.evidence.get(p);
    if (e) return e;
    const parent = p.replace(/(\.[^.[\]]+|\[\d+\])$/, "");
    if (parent === p || !/[.[]/.test(p)) return undefined;
    p = parent;
  }
}

function isEdited(ctx: Ctx, path: string): boolean {
  for (const e of ctx.edited) if (path === e || path.startsWith(e + ".") || path.startsWith(e + "[")) return true;
  return false;
}

/** Status, source and reasoning of one value. */
function describe(ctx: Ctx, path: string, value: unknown, required: boolean) {
  const issues = ctx.issues.get(path) ?? [];
  const edited = isEdited(ctx, path);
  let source: Source | null = null;
  let reasoning: string | null = null;
  let inferred = false;
  if (!empty(value) && !edited) {
    const e = evidenceFor(ctx, path);
    if (e) {
      source = e.source ?? locate(e.quote, ctx.inputs);
      inferred = e.inferred;
      reasoning = e.reasoning || null;
    } else if (typeof value === "string" || typeof value === "number") {
      // No quote from the AI: look for the value itself in what was said.
      const s = locate(String(value), ctx.inputs);
      if (s.verified) source = s;
    }
  }
  let status: FieldStatus;
  if (issues.some((i) => i.level === "error")) status = "invalid";
  else if (empty(value)) status = required ? "missing" : "not_provided";
  else if (issues.some((i) => i.level === "warning")) status = "needs_review";
  else if (edited) status = "edited";
  else status = inferred ? "inferred" : "extracted";
  return { status, source, reasoning, issues: issues.map(({ level, message }) => ({ level, message })) };
}

function field(ctx: Ctx, f: FieldDef, path: string, value: unknown): DocField {
  const base = { key: f.key, path, label: f.label, type: f.type, required: !!f.required, unit: f.unit ?? null, value };

  if (f.type === "group") {
    const subs = (f.fields ?? []).map((s) => field(ctx, s, `${path}.${s.key}`, (value as Record<string, unknown> | null)?.[s.key] ?? null));
    const own = describe(ctx, path, null, false);
    const filled = subs.filter((s) => s.status !== "not_provided" && s.status !== "missing");
    return { ...base, ...own, status: worst(filled.map((s) => s.status), f.required ? "missing" : "not_provided"), source: null, items: null, fields: subs };
  }

  if (f.type === "list" || f.type === "table") {
    const rows = Array.isArray(value) ? value : [];
    const items: DocItem[] = rows.map((row, i) => {
      const p = `${path}[${i}]`;
      if (f.type === "list") {
        const d = describe(ctx, p, row, false);
        return { index: i, path: p, status: d.status, value: row, source: d.source, fields: null };
      }
      const cells = (f.fields ?? []).map((c) => field(ctx, c, `${p}.${c.key}`, (row as Record<string, unknown>)[c.key] ?? null));
      const rowSource = evidenceFor(ctx, p);
      return {
        index: i,
        path: p,
        status: worst(cells.map((c) => c.status), "not_provided"),
        value: row,
        source: rowSource ? (rowSource.source ?? locate(rowSource.quote, ctx.inputs)) : null,
        fields: cells,
      };
    });
    const issues = (ctx.issues.get(path) ?? []).map(({ level, message }) => ({ level, message }));
    const status: FieldStatus = rows.length ? worst(items.map((i) => i.status), "extracted") : f.required ? "missing" : "not_provided";
    return { ...base, status: isEdited(ctx, path) && RANK[status] < RANK.edited ? "edited" : status, source: null, reasoning: null, issues, items, fields: null };
  }

  return { ...base, ...describe(ctx, path, value, !!f.required), items: null, fields: null };
}

export function buildDocument(args: {
  def: UseCaseDef;
  record: Record<string, unknown>;
  evidence: EvidenceItem[];
  validation: Validation;
  inputs: InputItem[];
  edited: string[];
  notes: string[];
}): IntakeDocument {
  const { def, record, validation, inputs } = args;
  const issues = new Map<string, Issue[]>();
  for (const i of validation.issues) issues.set(i.field, [...(issues.get(i.field) ?? []), i]);
  const ctx: Ctx = { evidence: new Map(args.evidence.map((e) => [e.field, e])), issues, edited: new Set(args.edited), inputs };

  const fields = allFields(def).map((f) => field(ctx, f, f.key, record[f.key] ?? null));

  // Flatten for the summary: every leaf value with its path
  const leaves: (DocField | DocItem)[] = [];
  const walk = (f: DocField) => {
    if (f.fields) f.fields.forEach(walk);
    else if (f.items) f.items.forEach((it) => (it.fields ? it.fields.forEach(walk) : leaves.push(it)));
    else leaves.push(f);
  };
  fields.forEach(walk);
  const pathsWith = (s: FieldStatus) => leaves.filter((l) => l.status === s).map((l) => l.path);
  const sourced = leaves.filter((l) => l.source);

  return {
    schema: def.id === "medical" ? "medical_consultation" : "freight_booking",
    use_case: def.id,
    version: 1,
    generated_at: new Date().toISOString(),
    extracted_by: { provider: PROVIDER, model: MODEL },
    summary: {
      complete: validation.complete,
      required: validation.required,
      filled: validation.filled,
      missing: validation.issues.filter((i) => i.level === "missing").map((i) => i.field),
      invalid: pathsWith("invalid"),
      needs_review: pathsWith("needs_review"),
      inferred: pathsWith("inferred"),
      edited: pathsWith("edited"),
      sources_verified: sourced.filter((l) => l.source!.verified).length,
      sources_total: sourced.length,
    },
    inputs: inputs.map((i, index) => ({ index, source: i.source ?? "typed", text: i.text, ...(i.segments ? { segments: i.segments } : {}) })),
    record,
    fields,
    notes: args.notes,
  };
}
