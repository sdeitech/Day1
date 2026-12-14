import { HAS_MEDICATIONS, MED_FIELDS, SCALARS, type FieldSpec } from './schemas.js';
import type { MedEntry } from './normalize.js';
import type { FormIssue, FormScenario, Rec } from './types.js';

const label = (p: string) => p.replace(/_/g, ' ');

function get(values: Rec, spec: FieldSpec): unknown {
  return spec.parent ? (values[spec.parent] as Rec | undefined)?.[spec.key] : values[spec.key];
}

export function missingRequired(scenario: FormScenario, values: Rec): string[] {
  const out: string[] = [];
  for (const spec of SCALARS[scenario]) {
    if (!spec.required) continue;
    const v = get(values, spec);
    if (v === undefined || v === null || v === '') out.push(spec.path);
  }
  if (HAS_MEDICATIONS[scenario]) {
    ((values.medications as MedEntry[] | undefined) ?? []).forEach((m, i) => {
      for (const k of MED_FIELDS) if (!m[k]) out.push(`medications[${i}].${k}`);
    });
  }
  return out;
}

export function validateValues(scenario: FormScenario, values: Rec, todayIso: string): FormIssue[] {
  const issues: FormIssue[] = [];
  const add = (field: string, code: string, message: string) => issues.push({ field, code, message });
  const range = (path: string, v: unknown, lo: number, hi: number, what: string) => {
    if (typeof v === 'number' && (v < lo || v > hi)) add(path, 'out_of_range', `${what} ${v} is outside the expected range ${lo}-${hi}.`);
  };
  const datePast = (path: string, v: unknown, what: string) => {
    if (typeof v === 'string' && v < todayIso) add(path, 'date_in_past', `${what} ${v} is in the past.`);
  };
  if (scenario === 'CLINICAL') {
    range('age', values.age, 0, 130, 'Age');
    const vit = (values.vitals as Rec | undefined) ?? {};
    range('vitals.bp_systolic', vit.bp_systolic, 50, 300, 'Systolic BP');
    range('vitals.bp_diastolic', vit.bp_diastolic, 30, 200, 'Diastolic BP');
    if (typeof vit.bp_systolic === 'number' && typeof vit.bp_diastolic === 'number' && vit.bp_systolic <= vit.bp_diastolic) {
      add('vitals.bp_systolic', 'bp_order', `Systolic (${vit.bp_systolic}) must be higher than diastolic (${vit.bp_diastolic}).`);
    }
    datePast('follow_up_date', values.follow_up_date, 'Follow-up date');
  } else {
    const phone = values.contact_phone;
    if (typeof phone === 'string') {
      const d = phone.replace(/\D/g, '').length;
      if (d < 7 || d > 15) add('contact_phone', 'invalid_phone', 'Phone number must have 7 to 15 digits.');
    }
    const email = values.contact_email;
    if (typeof email === 'string' && !/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(email)) add('contact_email', 'invalid_email', 'That email address does not look valid.');
    for (const k of ['origin_pincode', 'destination_pincode']) {
      const v = values[k];
      if (typeof v === 'string' && !/^[1-9]\d{5}$/.test(v)) add(k, 'invalid_pincode', `${label(k)} must be exactly 6 digits (got ${v.length}).`);
    }
    if (typeof values.package_count === 'number' && values.package_count < 1) add('package_count', 'out_of_range', 'Package count must be at least 1.');
    if (typeof values.weight_kg === 'number' && values.weight_kg <= 0) add('weight_kg', 'out_of_range', 'Weight must be greater than 0 kg.');
    datePast('pickup_date', values.pickup_date, 'Pickup date');
  }
  return issues;
}

const REASK: Record<string, string> = {
  invalid_pincode: 'That pincode does not look right. Please say the 6-digit pincode again.',
  invalid_phone: 'That phone number does not look right. Please say it again, digits only.',
  invalid_email: 'That email address does not look right. Could you repeat it?',
  date_in_past: 'That date is already in the past. Which date would you like instead?',
  bp_order: 'The systolic blood pressure should be higher than the diastolic. Could you repeat the blood pressure?',
  out_of_range: 'That value looks out of range. Could you repeat it?',
};

/** One deterministic question: the most important missing required field, else the first thing to re-ask. */
export function nextQuestion(scenario: FormScenario, values: Rec, missing: string[], issues: FormIssue[]): string | null {
  const first = missing[0];
  if (first) {
    const med = /^medications\[(\d+)\]\.(name|dose|frequency)$/.exec(first);
    if (med) {
      const m = ((values.medications as MedEntry[] | undefined) ?? [])[Number(med[1])];
      const who = m?.name ? ` ${m.name}` : '';
      if (med[2] === 'name') return 'What is the name of the medication?';
      if (med[2] === 'dose') return `What dose of${who || ' the medication'}?`;
      return `How often should${who || ' the medication'} be taken?`;
    }
    return SCALARS[scenario].find((s) => s.path === first)?.question ?? null;
  }
  const blocking = issues.find((i) => REASK[i.code]);
  return blocking ? REASK[blocking.code]! : null;
}
