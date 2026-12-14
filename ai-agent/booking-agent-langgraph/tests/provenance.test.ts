import { describe, expect, it } from 'vitest';
import { ExtractBodySchema } from '../src/forms/schemas.js';
import { locate, position } from '../src/forms/provenance.js';
import { FormService } from '../src/forms/service.js';
import type { ExtractResponse, Provenance } from '../src/forms/types.js';
import { FakeLlm } from '../src/services/fakeLlm.js';
import * as F from './fixtures/forms.js';

const NOW = new Date('2026-12-14T10:00:00Z'); // Monday
const svc = (llm?: FakeLlm) => new FormService({ llm, model: llm ? 'fake-model' : null, clock: () => NOW });
const run = (s: FormService, scenario: 'CLINICAL' | 'LOGISTICS', transcript: string, extra: Partial<Parameters<FormService['extract']>[0]> = {}) =>
  s.extract({ scenario, transcript, current: null, timeZoneId: 'UTC', ...extra });

function sliceOk(r: ExtractResponse, transcript: string) {
  for (const [path, p] of Object.entries(r.provenance)) {
    if (p.start === null) continue;
    expect(transcript.slice(p.start!, p.end!), path).toBe(p.quote);
  }
}

describe('provenance: offsets', () => {
  it('slices back to the quote exactly (rules and LLM), every field has an entry', async () => {
    const r = await run(svc(), 'CLINICAL', F.CLINICAL_FULL, { timeZoneId: 'Asia/Kolkata' });
    sliceOk(r, F.CLINICAL_FULL);
    expect(r.provenance.patient_id).toMatchObject({ origin: 'extracted', quote: 'P-10234', method: 'rules', turn: 1 });
    expect(r.provenance['medications[1].name']!.quote).toBe('amlodipine');
    for (const path of ['patient_name', 'age', 'sex', 'history[0]', 'history[1]', 'investigations[0]', 'investigations[1]', 'medications[0].dose', 'medications[0].frequency', 'medications[0].action', 'vitals.bp_systolic', 'vitals.bp_diastolic', 'follow_up_date']) {
      expect(r.provenance[path], path).toBeDefined();
    }
    expect(r.evidence['patient_id']).toBe('P-10234');
    expect(r.evidence).toEqual(Object.fromEntries(Object.entries(r.provenance).filter(([, p]) => p.quote).map(([k, p]) => [k, p.quote])));

    const llm = new FakeLlm();
    llm.formRules.push({ when: /./, result: { values: { patient_name: 'Priya Singh', age: 29 }, evidence: { patient_name: 'priya   singh', age: '29 years' } } });
    const t = 'Hello, PRIYA Singh is 29 years old';
    const r2 = await run(svc(llm), 'CLINICAL', t);
    sliceOk(r2, t);
    expect(r2.provenance.patient_name).toMatchObject({ method: 'llm', model: 'fake-model', start: 7, end: 18, origin: 'extracted' });
  });

  it('line/column and sentence index for multi-line input', async () => {
    const t = 'Hello doctor.\nPatient John Mathew, ID P-10234.\n  Age is 45 years old male.';
    const r = await run(svc(), 'CLINICAL', t);
    sliceOk(r, t);
    expect(r.provenance.patient_id).toMatchObject({ line: 2, column: 25, sentence: 1 });
    expect(position(t, t.indexOf('P-10234'), t.indexOf('P-10234') + 7)).toMatchObject({ line: 2, column: 25, sentence: 1 });
    expect(r.provenance.age).toMatchObject({ line: 3, sentence: 2 });
    expect(position('a\nbb\nccc', 5, 8)).toMatchObject({ line: 3, column: 1 });
    expect(position('a\nbb', 0, 4).lineEnd).toBe(2);
  });

  it('spoken numbers map back to offsets in the ORIGINAL text', async () => {
    const t = 'Patient Ann Lee. BP one twenty over eighty. Twelve cartons weighing two tonnes, pincode four one one zero zero one.';
    const r = await run(svc(), 'CLINICAL', t);
    sliceOk(r, t);
    expect(r.provenance['vitals.bp_systolic']).toMatchObject({ origin: 'normalized', quote: 'one twenty over eighty', rule: 'bp_over' });
    expect(r.provenance['vitals.bp_systolic']!.reason).toContain('one twenty over eighty');
    const l = await run(svc(), 'LOGISTICS', t);
    sliceOk(l, t);
    expect(l.provenance.package_count).toMatchObject({ origin: 'normalized', quote: 'Twelve' });
    expect(l.provenance.weight_kg).toMatchObject({ origin: 'normalized', quote: 'two tonnes' });
    expect(l.provenance.weight_kg!.reason).toContain('kilograms');
    expect(l.provenance.origin_pincode).toMatchObject({ origin: 'normalized', quote: 'four one one zero zero one' });
    expect(locate(t, '120/80')).toEqual({ start: t.indexOf('one twenty'), end: t.indexOf('eighty') + 6 });
  });
});

describe('provenance: origin classification', () => {
  it('extracted / normalized / inferred', async () => {
    const t = 'Patient Sam Lee, 40 year old he, BP 130 over 85. Put him on metformin 500 milligrams BD. Review next Monday.';
    const r = await run(svc(), 'CLINICAL', t, { timeZoneId: 'Asia/Kolkata' });
    sliceOk(r, t);
    const p = r.provenance;
    expect(p.patient_name!.origin).toBe('extracted');
    expect(p.age).toMatchObject({ origin: 'extracted', quote: '40' });
    expect(p['vitals.bp_systolic']).toMatchObject({ origin: 'extracted', quote: '130' });
    expect(p['medications[0].dose']).toMatchObject({ origin: 'normalized', quote: '500 milligrams' });
    expect(p['medications[0].frequency']).toMatchObject({ origin: 'normalized', quote: 'BD' });
    expect(p['medications[0].action']).toMatchObject({ origin: 'inferred', quote: 'Put him on' });
    expect(p['medications[0].action']!.reason).toContain('implied');
    expect(p.follow_up_date).toMatchObject({ origin: 'inferred', quote: 'next Monday' });
    expect(p.follow_up_date!.reason).toBe("'next Monday' resolved to 2026-12-21 in Asia/Kolkata (today is Mon 2026-12-14)");
    expect(p.follow_up_date!.rule).toBe('relative_date');
  });

  it('LOGISTICS: package_type inferred, relative pickup date reason names the zone and today, spoken email normalized', async () => {
    const r = await svc().extract({
      scenario: 'LOGISTICS', transcript: F.LOGISTICS_FULL, current: null, timeZoneId: 'Asia/Kolkata',
    });
    sliceOk(r, F.LOGISTICS_FULL);
    expect(r.provenance.package_type).toMatchObject({ origin: 'inferred', quote: 'cartons' });
    expect(r.provenance.pickup_date!.reason).toBe("'tomorrow' resolved to 2026-12-15 in Asia/Kolkata (today is Mon 2026-12-14)");
    expect(r.provenance.contact_email).toMatchObject({ origin: 'normalized', quote: 'rohan at acme dot com' });
    expect(r.provenance.hazardous!.origin).toBe('normalized');
    expect(r.provenance.dimensions).toMatchObject({ origin: 'normalized', quote: '120 x 80 x 60 cm' });
    for (const p of Object.values(r.provenance)) if (p.origin === 'inferred' || p.origin === 'normalized') expect(p.reason).toBeTruthy();
  });

  it('LLM hint inferred=true overrides extracted; model-reported confidence is clamped; offsets from the model are ignored', async () => {
    const llm = new FakeLlm();
    llm.formRules.push({
      when: /./,
      result: { values: { sex: 'male' }, evidence: { sex: 'he' }, hints: { sex: { inferred: true, reason: 'pronoun "he"', confidence: 0.6 } } },
    });
    const r = await run(svc(llm), 'CLINICAL', 'He has a cough, he is male');
    expect(r.provenance.sex).toMatchObject({ origin: 'inferred', reason: 'pronoun "he"', confidence: 0.6, start: 0 });
  });
});

describe('provenance: turns, user_edit and carried', () => {
  it('carried across turns, user_edit when the client changed a value, turn counter', async () => {
    const s = svc();
    const r1 = await run(s, 'CLINICAL', 'Patient Anita Rao, 32 year old female.', { turn: 1 });
    expect(r1.provenance.age!.turn).toBe(1);
    // user hand-edits age to 33 in the form and speaks a new utterance
    const r2 = await run(s, 'CLINICAL', 'She is complaining of fever for two days.', {
      turn: 2, current: { ...r1.values, age: 33 }, currentProvenance: r1.provenance as unknown as Record<string, unknown>,
    });
    expect(r2.provenance.patient_name).toMatchObject({ origin: 'carried', method: 'carry', turn: 1, quote: null, start: null });
    expect(r2.provenance.age).toMatchObject({ origin: 'user_edit', method: 'user', confidence: 1, quote: null, turn: null, value: 33 });
    expect(r2.provenance.chief_complaint).toMatchObject({ origin: 'extracted', turn: 2, method: 'rules' });
    // turn 3: nothing new; chief_complaint is now carried from turn 2
    const r3 = await run(s, 'CLINICAL', 'ok', { turn: 3, current: r2.values, currentProvenance: r2.provenance as unknown as Record<string, unknown> });
    expect(r3.provenance.chief_complaint).toMatchObject({ origin: 'carried', turn: 2 });
    expect(r3.provenance.age!.origin).toBe('carried'); // r2 already recorded the user's 33
  });

  it('list items and medication sub-fields track per item', async () => {
    const s = svc();
    const r1 = await run(s, 'CLINICAL', 'History of diabetes. Start metformin 500 mg OD.', { turn: 1 });
    const r2 = await run(s, 'CLINICAL', 'Also thyroid history of thyroid. Stop metformin.', { turn: 2, current: r1.values, currentProvenance: r1.provenance as unknown as Record<string, unknown> });
    expect(r2.provenance['history[0]']).toMatchObject({ origin: 'carried', turn: 1 });
    expect(r2.provenance['history[1]']).toMatchObject({ origin: 'extracted', turn: 2, quote: 'thyroid' });
    expect(r2.provenance['medications[0].dose']!.origin).toBe('carried');
    expect(r2.provenance['medications[0].action']).toMatchObject({ origin: 'extracted', turn: 2, quote: 'Stop' });
  });

  it('without currentProvenance everything untouched is reported as carried (not user_edit)', async () => {
    const r = await run(svc(), 'CLINICAL', 'ok', { current: { patient_name: 'A B', age: 4 } });
    expect(r.provenance.patient_name!.origin).toBe('carried');
  });
});

describe('provenance: fallback and request schema', () => {
  it('quote that cannot be located becomes inferred with null offsets and an explanatory reason', async () => {
    const llm = new FakeLlm();
    llm.formRules.push({ when: /./, result: { values: { patient_name: 'Zed Roe' }, evidence: { patient_name: 'a phrase never spoken' } } });
    const r = await run(svc(llm), 'CLINICAL', 'something unrelated entirely');
    expect(r.provenance.patient_name).toMatchObject({ origin: 'inferred', quote: null, start: null, end: null, line: null, column: null, sentence: null, method: 'llm' });
    expect(r.provenance.patient_name!.reason).toContain('could not be located');
    expect(r.evidence.patient_name).toBeUndefined();
  });

  it('request accepts turn and currentProvenance (nulls ok), rejects bad turn', () => {
    expect(ExtractBodySchema.parse({ scenario: 'CLINICAL', transcript: 'x' })).toMatchObject({ turn: 1, currentProvenance: null });
    expect(ExtractBodySchema.parse({ scenario: 'CLINICAL', transcript: 'x', turn: 4, currentProvenance: { a: { value: 1 } } }).turn).toBe(4);
    expect(ExtractBodySchema.safeParse({ scenario: 'CLINICAL', transcript: 'x', turn: 0 }).success).toBe(false);
  });

  it('every populated value has provenance with the contract fields', async () => {
    const r = await run(svc(), 'LOGISTICS', F.LOGISTICS_FULL);
    const keys: (keyof Provenance)[] = ['value', 'origin', 'quote', 'start', 'end', 'line', 'column', 'sentence', 'turn', 'method', 'rule', 'model', 'confidence', 'reason'];
    for (const k of Object.keys(r.values)) {
      const p = r.provenance[k]!;
      expect(p, k).toBeDefined();
      for (const f of keys) expect(p, `${k}.${f}`).toHaveProperty(f);
      expect(p.confidence).toBeGreaterThanOrEqual(0);
      expect(p.confidence).toBeLessThanOrEqual(1);
    }
  });
});
