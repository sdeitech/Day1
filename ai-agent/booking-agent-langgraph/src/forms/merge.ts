import { HAS_MEDICATIONS, LIST_FIELDS, SCALARS } from './schemas.js';
import type { MedEntry } from './normalize.js';
import type { FormScenario, Rec } from './types.js';

const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const complete = (m: MedEntry) => !!(m.name && m.dose && m.frequency);

/**
 * Merge a normalised utterance into the current (normalised) form. New non-empty values overwrite, lists append with
 * case-insensitive dedupe, medications merge by name (action updates), and nothing is ever erased.
 */
export function mergeValues(scenario: FormScenario, current: Rec, incoming: Rec): Rec {
  const out: Rec = JSON.parse(JSON.stringify(current)) as Rec;
  for (const spec of SCALARS[scenario]) {
    if (spec.parent) {
      const inP = incoming[spec.parent];
      if (!isRec(inP) || inP[spec.key] === undefined || inP[spec.key] === null) continue;
      const p = isRec(out[spec.parent]) ? (out[spec.parent] as Rec) : {};
      p[spec.key] = inP[spec.key];
      out[spec.parent] = p;
    } else if (incoming[spec.key] !== undefined && incoming[spec.key] !== null) {
      out[spec.key] = incoming[spec.key];
    }
  }
  for (const key of LIST_FIELDS[scenario]) {
    const inc = incoming[key];
    if (!Array.isArray(inc) || inc.length === 0) continue;
    const list = Array.isArray(out[key]) ? [...(out[key] as string[])] : [];
    for (const item of inc as string[]) if (!list.some((x) => x.toLowerCase() === item.toLowerCase())) list.push(item);
    out[key] = list;
  }
  if (HAS_MEDICATIONS[scenario] && Array.isArray(incoming.medications)) {
    const meds: MedEntry[] = Array.isArray(out.medications) ? (out.medications as MedEntry[]) : [];
    for (const m of incoming.medications as MedEntry[]) {
      let target: MedEntry | undefined = m.name ? meds.find((x) => x.name === m.name) : undefined;
      if (!target && !m.name) {
        // "500 mg twice daily" with no drug name: attach to the latest incomplete medication
        for (let i = meds.length - 1; i >= 0; i--) if (!complete(meds[i]!)) { target = meds[i]; break; }
        if (!target) continue;
      }
      if (target) Object.assign(target, m, m.name ? {} : { name: target.name });
      else meds.push({ ...m });
    }
    out.medications = meds;
  }
  return out;
}

export interface Diff { patch: Rec; changed: string[] }

/** Only what differs between two merged values. Arrays are reported whole (full new list) when they changed. */
export function diffValues(scenario: FormScenario, before: Rec, after: Rec): Diff {
  const patch: Rec = {};
  const changed: string[] = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const spec of SCALARS[scenario]) {
    const a = spec.parent ? (before[spec.parent] as Rec | undefined)?.[spec.key] : before[spec.key];
    const b = spec.parent ? (after[spec.parent] as Rec | undefined)?.[spec.key] : after[spec.key];
    if (b === undefined || same(a, b)) continue;
    if (spec.parent) {
      const p = isRec(patch[spec.parent]) ? (patch[spec.parent] as Rec) : {};
      p[spec.key] = b;
      patch[spec.parent] = p;
    } else patch[spec.key] = b;
    changed.push(spec.path);
  }
  for (const key of LIST_FIELDS[scenario]) {
    if (after[key] !== undefined && !same(before[key], after[key])) { patch[key] = after[key]; changed.push(key); }
  }
  if (HAS_MEDICATIONS[scenario] && after.medications !== undefined && !same(before.medications, after.medications)) {
    patch.medications = after.medications;
    const b = (before.medications as MedEntry[] | undefined) ?? [];
    (after.medications as MedEntry[]).forEach((m, i) => {
      for (const k of ['name', 'dose', 'frequency', 'action'] as const) if (m[k] !== undefined && m[k] !== b[i]?.[k]) changed.push(`medications[${i}].${k}`);
    });
  }
  return { patch, changed };
}
