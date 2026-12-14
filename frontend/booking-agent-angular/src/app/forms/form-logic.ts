import { AbstractControl, FormArray, FormGroup } from '@angular/forms';
import { FieldDef, MEDICATION_FIELDS, ScenarioDef, allFields, createMedicationGroup, findField, hasMedications } from './form-schemas';

type Obj = Record<string, unknown>;

export function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// ---------- paths ----------

/** "medications[0].dose" -> "medications.0.dose" (usable with AbstractControl.get). */
export function toControlPath(path: string): string {
  return path.replace(/\[(\d+)\]/g, '.$1');
}

/** Reads a contract path ("vitals.bp_systolic", "medications[1].dose") from a plain object. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of toControlPath(path).split('.')) {
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Stable DOM id for a field path. */
export function fieldId(path: string): string {
  return 'f-' + path.replace(/\[(\d+)\]/g, '-$1').replace(/\./g, '-');
}

// ---------- coercion ----------

export function toText(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? undefined : t;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return undefined;
}

export function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim().replace(/,/g, ''));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function toBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase();
    if (['true', 'yes', 'y', '1'].includes(t)) return true;
    if (['false', 'no', 'n', '0'].includes(t)) return false;
  }
  if (v === 1) return true;
  if (v === 0) return false;
  return undefined;
}

/** Accepts "YYYY-MM-DD" or an ISO timestamp; returns "YYYY-MM-DD". */
export function toDateString(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(v.trim());
  return m ? m[1] : undefined;
}

export function toStringList(v: unknown): string[] {
  const raw = Array.isArray(v) ? v : [v];
  return raw.map(toText).filter((s): s is string => s !== undefined);
}

export function mergeUnique(existing: readonly string[], incoming: readonly string[]): string[] {
  const out = [...existing];
  const seen = new Set(out.map((s) => s.toLowerCase()));
  for (const s of incoming) {
    if (!seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

function coerce(f: FieldDef, v: unknown): string | number | boolean | undefined {
  switch (f.kind) {
    case 'number':
      return toNumber(v);
    case 'switch':
      return toBool(v);
    case 'date':
      return toDateString(v);
    case 'select': {
      const t = toText(v)?.toLowerCase();
      return f.options?.find((o) => o.value === t)?.value;
    }
    default:
      return toText(v);
  }
}

// ---------- patch application ----------

function setIfChanged(ctl: AbstractControl | null, value: unknown): boolean {
  if (!ctl || ctl.value === value) return false;
  ctl.setValue(value);
  ctl.markAsDirty();
  ctl.markAsTouched();
  return true;
}

function isBlankRow(g: AbstractControl): boolean {
  return MEDICATION_FIELDS.every((f) => {
    const v = g.get(f.path)?.value as unknown;
    return v === null || v === undefined || v === '';
  });
}

function applyMedications(form: FormGroup, value: unknown, changed: string[]): void {
  const arr = form.get('medications');
  if (!(arr instanceof FormArray) || !Array.isArray(value)) return;
  for (const raw of value) {
    if (!isObj(raw)) continue;
    const fields: Record<string, string> = {};
    for (const f of MEDICATION_FIELDS) {
      if (raw[f.path] === null || raw[f.path] === undefined) continue;
      const c = coerce(f, raw[f.path]);
      if (c !== undefined) fields[f.path] = String(c);
    }
    if (Object.keys(fields).length === 0) continue;

    let idx = -1;
    const name = fields['name']?.toLowerCase();
    if (name) idx = arr.controls.findIndex((g) => String(g.get('name')?.value ?? '').trim().toLowerCase() === name);
    // A patch without a name refers to the most recently mentioned medication.
    else if (arr.length > 0) idx = arr.length - 1;
    // Otherwise reuse an empty row the user added before creating a new one.
    if (idx < 0) idx = arr.controls.findIndex(isBlankRow);
    if (idx < 0) {
      arr.push(createMedicationGroup());
      idx = arr.length - 1;
    }
    const row = arr.at(idx);
    for (const [k, v] of Object.entries(fields)) {
      // Matched by name: keep the existing spelling/casing.
      if (k === 'name' && String(row.get('name')?.value ?? '').trim().toLowerCase() === v.toLowerCase()) continue;
      if (setIfChanged(row.get(k), v)) changed.push(`medications[${idx}].${k}`);
    }
  }
}

/**
 * Applies the server `patch` (deep partial) to the form. Returns the contract paths of the controls that
 * actually changed. Unknown keys and null/blank values are ignored; lists are union-merged and de-duplicated.
 */
export function applyPatch(form: FormGroup, def: ScenarioDef, patch: unknown): string[] {
  const changed: string[] = [];
  if (!isObj(patch)) return changed;

  const walk = (obj: Obj, prefix: string): void => {
    for (const [key, val] of Object.entries(obj)) {
      if (val === null || val === undefined) continue;
      const path = prefix ? `${prefix}.${key}` : key;
      if (path === 'medications' && hasMedications(def)) {
        applyMedications(form, val, changed);
        continue;
      }
      const field = findField(def, path);
      if (field) {
        const ctl = form.get(path);
        if (!ctl) continue;
        if (field.kind === 'chips') {
          const cur = (ctl.value as string[] | null) ?? [];
          const merged = mergeUnique(cur, toStringList(val));
          if (merged.length !== cur.length) {
            ctl.setValue(merged);
            ctl.markAsDirty();
            changed.push(path);
          }
        } else {
          const c = coerce(field, val);
          if (c !== undefined && setIfChanged(ctl, c)) changed.push(path);
        }
      } else if (isObj(val)) {
        walk(val, path);
      }
    }
  };
  walk(patch, '');
  return changed;
}

// ---------- values ----------

function clean(v: unknown): unknown {
  if (Array.isArray(v)) {
    const items = v.map(clean).filter((x) => x !== undefined);
    return items.length ? items : undefined;
  }
  if (isObj(v)) {
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      const c = clean(x);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string') return v.trim() === '' ? undefined : v.trim();
  if (typeof v === 'number' && !Number.isFinite(v)) return undefined;
  return v;
}

/** Form value without empty strings/nulls/empty lists/objects; false and 0 are kept. */
export function cleanValues(raw: unknown): Obj {
  const c = clean(raw);
  return isObj(c) ? c : {};
}

// ---------- completion ----------

export interface MissingField {
  path: string;
  label: string;
}

export interface Completion {
  filled: number;
  total: number;
  percent: number;
  missing: MissingField[];
  /** Every required item, in form order, with its filled state. */
  items: (MissingField & { done: boolean })[];
}

function isFilled(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (typeof v === 'number') return Number.isFinite(v);
  return true;
}

/** Required-field progress computed from the (raw or cleaned) form value. */
export function computeCompletion(def: ScenarioDef, values: unknown): Completion {
  const items: Completion['items'] = [];
  for (const section of def.sections) {
    for (const f of section.fields) {
      if (f.required) items.push({ path: f.path, label: f.label, done: isFilled(getPath(values, f.path)) });
    }
    if (section.medications) {
      const meds = getPath(values, 'medications');
      if (Array.isArray(meds)) {
        meds.forEach((_, i) => {
          for (const f of MEDICATION_FIELDS) {
            if (!f.required) continue;
            const path = `medications[${i}].${f.path}`;
            items.push({ path, label: `Medication ${i + 1}: ${f.label.replace('Medication ', '').toLowerCase()}`, done: isFilled(getPath(values, path)) });
          }
        });
      }
    }
  }
  const filled = items.filter((i) => i.done).length;
  const total = items.length;
  return {
    filled,
    total,
    percent: total === 0 ? 100 : Math.round((filled / total) * 100),
    missing: items.filter((i) => !i.done).map(({ path, label }) => ({ path, label })),
    items,
  };
}

/** Human label for a contract path. */
export function pathLabel(def: ScenarioDef, path: string): string {
  const f = allFields(def).find((x) => x.path === path);
  if (f) return f.label;
  const m = /^medications\[(\d+)\]\.(\w+)$/.exec(path);
  if (m) {
    const mf = MEDICATION_FIELDS.find((x) => x.path === m[2]);
    return `Medication ${Number(m[1]) + 1}: ${(mf?.label ?? m[2]).replace('Medication ', '').toLowerCase()}`;
  }
  return path;
}

export function formatValue(v: unknown): string {
  if (Array.isArray(v)) return v.map(formatValue).join(', ');
  if (isObj(v)) return Object.entries(v).map(([k, x]) => `${k}: ${formatValue(x)}`).join(', ');
  if (v === null || v === undefined) return '';
  return String(v);
}

// ---------- evidence highlighting ----------

export interface Segment {
  text: string;
  hit: boolean;
}

/** Splits text around the first case-insensitive occurrence of quote (whitespace-tolerant). */
export function splitHighlight(text: string, quote: string | null | undefined): Segment[] {
  const q = (quote ?? '').trim();
  if (!q) return [{ text, hit: false }];
  const pattern = q
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  const m = new RegExp(pattern, 'i').exec(text);
  if (!m) return [{ text, hit: false }];
  const segs: Segment[] = [];
  if (m.index > 0) segs.push({ text: text.slice(0, m.index), hit: false });
  segs.push({ text: m[0], hit: true });
  if (m.index + m[0].length < text.length) segs.push({ text: text.slice(m.index + m[0].length), hit: false });
  return segs;
}
