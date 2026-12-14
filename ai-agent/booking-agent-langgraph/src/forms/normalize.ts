import type { DateTime } from 'luxon';
import { resolveDate } from '../validators/dates.js';
import { numberFromText } from './spoken.js';
import { HAS_MEDICATIONS, LIST_FIELDS, SCALARS, type FieldSpec } from './schemas.js';
import type { FormIssue, FormScenario, Rec } from './types.js';

const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const NULL_WORDS = new Set(['null', 'none', 'n/a', 'na', 'unknown', 'not mentioned', 'not specified', 'not stated', 'undefined', 'nil', '-', 'unspecified']);

export function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === 'string') return v.trim() === '' || NULL_WORDS.has(v.trim().toLowerCase());
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

const clean = (v: unknown, max = 300): string | undefined => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, max);
  return t && !NULL_WORDS.has(t.toLowerCase()) ? t : undefined;
};

const SEX: Record<string, 'male' | 'female' | 'other'> = {
  male: 'male', m: 'male', man: 'male', boy: 'male', gentleman: 'male', gent: 'male', he: 'male', mr: 'male',
  female: 'female', f: 'female', woman: 'female', girl: 'female', lady: 'female', she: 'female', mrs: 'female', ms: 'female',
  other: 'other', 'non-binary': 'other', nonbinary: 'other', 'non binary': 'other', transgender: 'other', intersex: 'other',
};
export function normSex(v: unknown): 'male' | 'female' | 'other' | undefined {
  const s = clean(v)?.toLowerCase().replace(/[.]/g, '');
  return s ? SEX[s] : undefined;
}

const TRUE_W = new Set(['yes', 'y', 'yeah', 'yep', 'yup', 'true', 'sure', 'correct', 'affirmative', 'hazardous', 'required', 'needed', 'please', 'ok', 'okay', 'definitely', 'of course']);
const FALSE_W = new Set(['no', 'n', 'nope', 'nah', 'false', 'negative', 'not hazardous', 'non-hazardous', 'non hazardous', 'nonhazardous', 'not required', 'not needed', 'none']);
export function normBool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  const s = clean(v)?.toLowerCase().replace(/[.!,]+$/g, '');
  if (!s) return undefined;
  if (TRUE_W.has(s)) return true;
  if (FALSE_W.has(s)) return false;
  return undefined;
}

export function normInt(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? numberFromText(v) : null;
  return n !== null && Number.isFinite(n) ? Math.round(n) : undefined;
}

export function normWeightKg(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  const s = clean(v)?.toLowerCase();
  if (!s) return undefined;
  const n = numberFromText(s);
  if (n === null || !Number.isFinite(n)) return undefined;
  let k = 1;
  if (/\b(tonnes?|tons?|mt|metric)\b|\d\s*t\b/.test(s)) k = 1000;
  else if (/\bquintals?\b/.test(s)) k = 100;
  else if (/\b(grams?|gms?|g)\b/.test(s) && !/\bkg|kilo/.test(s)) k = 0.001;
  else if (/\b(lbs?|pounds?)\b/.test(s)) k = 0.45359237;
  return Math.round(n * k * 1000) / 1000;
}

export function normPhone(v: unknown): string | undefined {
  const s = clean(v);
  if (!s) return undefined;
  const plus = s.trim().startsWith('+');
  const digits = s.replace(/\D/g, '');
  return digits ? (plus ? '+' : '') + digits : undefined;
}

export function normEmail(v: unknown): string | undefined {
  let s = clean(v)?.toLowerCase();
  if (!s) return undefined;
  if (!s.includes('@')) s = s.replace(/\s+at\s+/, '@');
  s = s.replace(/\s+dot\s+/g, '.').replace(/\s+/g, '');
  return s || undefined;
}

export function normPincode(v: unknown): string | undefined {
  const s = typeof v === 'number' ? String(v) : clean(v);
  const d = s?.replace(/\D/g, '');
  return d ? d : undefined;
}

export function normPackageType(v: unknown): string | undefined {
  const s = clean(v, 60)?.toLowerCase();
  if (!s) return undefined;
  if (/ies$/.test(s)) return s.replace(/ies$/, 'y');
  if (/(x|ch|sh|ss)es$/.test(s)) return s.replace(/es$/, '');
  return /[^s]s$/.test(s) ? s.slice(0, -1) : s;
}

export function normDimensions(v: unknown): string | undefined {
  const s = clean(v, 80);
  if (!s) return undefined;
  const m = /(\d+(?:\.\d+)?)\s*(?:x|\*|by|×)\s*(\d+(?:\.\d+)?)\s*(?:x|\*|by|×)\s*(\d+(?:\.\d+)?)\s*(cm|mm|m|meters?|metres?|inch(?:es)?|in|feet|foot|ft)?/i.exec(s);
  if (!m) return s;
  const u = m[4]?.toLowerCase();
  const unit = !u ? '' : /^met/.test(u) ? 'm' : /^inch|^in$/.test(u) ? 'in' : /^fe|^fo|^ft/.test(u) ? 'ft' : u;
  return `${m[1]}x${m[2]}x${m[3]}${unit ? ' ' + unit : ''}`;
}

/** Date from ISO or a spoken phrase, in the user's zone. Past dates are kept (validation reports them). */
export function normDate(v: unknown, now: DateTime): string | undefined {
  let s = clean(v)?.toLowerCase().replace(/[.,]+$/g, '');
  if (!s) return undefined;
  s = s
    .replace(/^(?:after|in|within)\s+(a|an|\d+)\s+(day|days|week|weeks|month|months)\b.*$/, (_m, n: string, u: string) => `in ${n} ${u}`)
    .replace(/^(\d+|a|an)\s+(days?|weeks?|months?)\s+from\s+(?:now|today)$/, 'in $1 $2')
    .replace(/^(?:after|in)\s+a\s+fortnight$/, 'in 2 weeks')
    .replace(/^(?:after|in)\s+(?:a\s+)?(?:couple of|two)\s+(days?|weeks?|months?)$/, 'in 2 $1');
  const r = resolveDate(s, now);
  if (r.ok) return r.date;
  if ((r.reason === 'PAST' || r.reason === 'TOO_FAR') && r.detail) return r.detail;
  return undefined;
}

export function normFrequency(v: unknown): string | undefined {
  const s = clean(v, 80)?.toLowerCase();
  if (!s) return undefined;
  if (/\b(sos|prn|as needed|when required|when needed)\b/.test(s)) return 'as needed';
  if (/\b(qid|qds)\b|\b(four|4)\s*(times|x)\b/.test(s)) return 'four times daily';
  if (/\b(tds|tid|thrice)\b|\b(three|3)\s*(times|x)\b/.test(s)) return 'three times daily';
  if (/\b(bd|bid)\b|\btwice\b|\b(two|2)\s*(times|x)\b/.test(s)) return 'twice daily';
  if (/\b(hs|nocte)\b|\bat (night|bedtime)\b|\bnightly\b|\bevery night\b/.test(s)) return 'at night';
  if (/\bweekly\b|\bonce a week\b/.test(s)) return 'once weekly';
  if (/\b(od|qd|once)\b|\bdaily\b|\bevery day\b|\b(1|one) time\b/.test(s)) return 'once daily';
  const h = /every\s+(\d+)\s*hours?/.exec(s);
  if (h) return `every ${h[1]} hours`;
  return s;
}

export function normDose(v: unknown): string | undefined {
  const s = clean(v, 60)?.toLowerCase();
  if (!s) return undefined;
  const m = /(\d+(?:\.\d+)?)\s*(mg|milligrams?|mcg|micrograms?|µg|ug|g|gm|grams?|ml|millilitres?|milliliters?|iu|units?)\b/.exec(s);
  if (!m) return s;
  const u = m[2]!;
  const unit = /^milligram|^mg/.test(u) ? 'mg' : /^microgram|^mcg|^µg|^ug/.test(u) ? 'mcg' : /^g(m|ram)?s?$/.test(u) ? 'g' : /^milli?l/.test(u) || u === 'ml' ? 'ml' : u === 'iu' ? 'IU' : 'units';
  return `${m[1]} ${unit}`;
}

export function normAction(v: unknown): 'start' | 'continue' | 'stop' | undefined {
  const s = clean(v)?.toLowerCase();
  if (!s) return undefined;
  if (/^(start|started|starting|begin|new|prescribe|prescribed|add|added|initiate|commence|restart|give|put)/.test(s)) return 'start';
  if (/^(continue|continuing|continued|resume|ongoing|maintain|same|keep)/.test(s)) return 'continue';
  if (/^(stop|stopped|discontinue|discontinued|hold|withdraw|cease|ceased|omit)/.test(s)) return 'stop';
  return undefined;
}

function coerce(spec: FieldSpec, v: unknown, now: DateTime): unknown {
  switch (spec.type) {
    case 'string': return clean(v);
    case 'int': return normInt(v);
    case 'number': return normWeightKg(v);
    case 'bool': return normBool(v);
    case 'date': return normDate(v, now);
    case 'sex': return normSex(v);
    case 'phone': return normPhone(v);
    case 'email': return normEmail(v);
    case 'pincode': return normPincode(v);
    case 'pkgtype': return normPackageType(v);
    case 'dimensions': return normDimensions(v);
  }
}

export function normalizeList(v: unknown, max = 50): string[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]| and /) : [];
  const out: string[] = [];
  for (const x of arr) {
    const t = clean(x, 120);
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

export interface MedEntry { name?: string; dose?: string; frequency?: string; action?: 'start' | 'continue' | 'stop' }

export function normalizeMeds(v: unknown, max = 30): MedEntry[] {
  const arr = Array.isArray(v) ? v : [];
  const out: MedEntry[] = [];
  for (const x of arr) {
    const o: Rec = isRec(x) ? x : typeof x === 'string' ? { name: x } : {};
    const e: MedEntry = {};
    const name = clean(o.name ?? o.drug ?? o.medication, 80)?.toLowerCase();
    if (name) e.name = name;
    const dose = normDose(o.dose);
    if (dose) e.dose = dose;
    const fr = normFrequency(o.frequency);
    if (fr) e.frequency = fr;
    const ac = normAction(o.action);
    if (ac) e.action = ac;
    if (Object.keys(e).length === 0) continue;
    const dup = e.name ? out.find((m) => m.name === e.name) : undefined;
    if (dup) Object.assign(dup, e);
    else out.push(e);
    if (out.length >= max) break;
  }
  return out;
}

/** Typed, cleaned, partial values from loosely typed raw input (LLM output, rules output or a client's `current`). */
export function normalizeValues(scenario: FormScenario, raw: unknown, now: DateTime): { values: Rec; issues: FormIssue[] } {
  const src: Rec = isRec(raw) ? raw : {};
  const out: Rec = {};
  const issues: FormIssue[] = [];
  for (const spec of SCALARS[scenario]) {
    const holder = spec.parent ? (isRec(src[spec.parent]) ? (src[spec.parent] as Rec) : {}) : src;
    const v = holder[spec.key] ?? (spec.parent ? src[spec.key] : undefined);
    if (isEmpty(v)) continue;
    const c = coerce(spec, v, now);
    if (c === undefined) {
      issues.push({ field: spec.path, code: 'unrecognised_value', message: `Could not understand the value given for ${spec.path.replace(/_/g, ' ')}.` });
      continue;
    }
    if (spec.parent) {
      const p = (out[spec.parent] as Rec | undefined) ?? {};
      p[spec.key] = c;
      out[spec.parent] = p;
    } else out[spec.key] = c;
  }
  for (const key of LIST_FIELDS[scenario]) {
    const l = normalizeList(src[key]);
    if (l.length) out[key] = l;
  }
  if (HAS_MEDICATIONS[scenario]) {
    const m = normalizeMeds(src.medications);
    if (m.length) out.medications = m;
  }
  return { values: out, issues };
}
