import { FormArray, FormControl, FormGroup } from '@angular/forms';
import {
  applyPatch,
  cleanValues,
  computeCompletion,
  fieldId,
  getPath,
  mergeUnique,
  splitHighlight,
  toBool,
  toControlPath,
  toDateString,
  toNumber,
} from './form-logic';
import { CLINICAL, LOGISTICS, buildForm, createMedicationGroup, todayIso } from './form-schemas';

describe('form-logic', () => {
  describe('coercion', () => {
    it('coerces numbers, booleans and dates', () => {
      expect(toNumber('54')).toBe(54);
      expect(toNumber('1,250.5')).toBe(1250.5);
      expect(toNumber('abc')).toBeUndefined();
      expect(toNumber(NaN)).toBeUndefined();
      expect(toBool('Yes')).toBeTrue();
      expect(toBool('no')).toBeFalse();
      expect(toBool(1)).toBeTrue();
      expect(toBool('maybe')).toBeUndefined();
      expect(toDateString('2026-03-05')).toBe('2026-03-05');
      expect(toDateString('2026-03-05T10:00:00Z')).toBe('2026-03-05');
      expect(toDateString('next monday')).toBeUndefined();
    });
    it('merges lists case-insensitively without duplicates', () => {
      expect(mergeUnique(['Diabetes'], ['diabetes', 'Asthma'])).toEqual(['Diabetes', 'Asthma']);
    });
    it('translates paths', () => {
      expect(toControlPath('medications[1].dose')).toBe('medications.1.dose');
      expect(fieldId('medications[1].dose')).toBe('f-medications-1-dose');
      expect(getPath({ vitals: { bp_systolic: 120 }, medications: [{ name: 'a' }] }, 'medications[0].name')).toBe('a');
    });
  });

  describe('applyPatch (clinical)', () => {
    let form: FormGroup;
    beforeEach(() => (form = buildForm(CLINICAL)));

    it('sets scalar fields with coercion and reports changed paths', () => {
      const changed = applyPatch(form, CLINICAL, { patient_name: ' Ravi ', age: '54', sex: 'Male', follow_up_date: '2026-05-01T00:00:00Z' });
      expect(changed.sort()).toEqual(['age', 'follow_up_date', 'patient_name', 'sex']);
      expect(form.value.age).toBe(54);
      expect(form.value.patient_name).toBe('Ravi');
      expect(form.value.sex).toBe('male');
      expect(form.value.follow_up_date).toBe('2026-05-01');
    });

    it('applies nested vitals without clobbering siblings', () => {
      applyPatch(form, CLINICAL, { vitals: { bp_systolic: 150 } });
      const changed = applyPatch(form, CLINICAL, { vitals: { bp_diastolic: 95 } });
      expect(changed).toEqual(['vitals.bp_diastolic']);
      expect(form.value.vitals).toEqual({ bp_systolic: 150, bp_diastolic: 95 });
    });

    it('ignores unknown keys, nulls, invalid selects and unchanged values', () => {
      applyPatch(form, CLINICAL, { age: 40 });
      const changed = applyPatch(form, CLINICAL, { age: 40, sex: 'robot', bogus: 1, diagnosis: null, vitals: null });
      expect(changed).toEqual([]);
      expect(form.value.sex).toBeNull();
    });

    it('union-merges chip arrays', () => {
      applyPatch(form, CLINICAL, { history: ['Diabetes'] });
      const changed = applyPatch(form, CLINICAL, { history: ['diabetes', 'Hypertension'], investigations: ['ECG'] });
      expect(changed.sort()).toEqual(['history', 'investigations']);
      expect(form.value.history).toEqual(['Diabetes', 'Hypertension']);
      expect(form.value.investigations).toEqual(['ECG']);
      expect(applyPatch(form, CLINICAL, { history: ['Diabetes'] })).toEqual([]);
    });

    it('appends new medications and merges into an existing one by name', () => {
      let changed = applyPatch(form, CLINICAL, { medications: [{ name: 'Metformin', dose: '500 mg', frequency: 'twice daily', action: 'start' }] });
      expect(changed).toContain('medications[0].dose');
      applyPatch(form, CLINICAL, { medications: [{ name: 'Amlodipine', dose: '5 mg' }] });
      changed = applyPatch(form, CLINICAL, { medications: [{ name: 'metformin', action: 'stop' }] });
      expect(changed).toEqual(['medications[0].action']);
      const meds = form.get('medications') as FormArray;
      expect(meds.length).toBe(2);
      expect(meds.at(0).value).toEqual({ name: 'Metformin', dose: '500 mg', frequency: 'twice daily', action: 'stop' });
      expect(meds.at(1).value.name).toBe('Amlodipine');
    });

    it('merges a nameless medication entry into the last row and reuses blank rows', () => {
      applyPatch(form, CLINICAL, { medications: [{ name: 'Aspirin' }] });
      applyPatch(form, CLINICAL, { medications: [{ frequency: 'once daily' }] });
      expect((form.get('medications') as FormArray).at(0).value.frequency).toBe('once daily');

      const f2 = buildForm(CLINICAL);
      (f2.get('medications') as FormArray).push(createMedicationGroup());
      applyPatch(f2, CLINICAL, { medications: [{ name: 'Statin', dose: '10 mg' }] });
      expect((f2.get('medications') as FormArray).length).toBe(1);
    });
  });

  describe('applyPatch (logistics)', () => {
    it('coerces booleans, numbers and strings', () => {
      const form = buildForm(LOGISTICS);
      const changed = applyPatch(form, LOGISTICS, { hazardous: 'no', insurance_required: true, weight_kg: '850', package_count: 40, origin_pincode: 395003 });
      expect(changed.length).toBe(5);
      expect(form.value.hazardous).toBeFalse();
      expect(form.value.insurance_required).toBeTrue();
      expect(form.value.weight_kg).toBe(850);
      expect(form.value.origin_pincode).toBe('395003');
    });
  });

  describe('validation', () => {
    it('validates pincode, phone, email and past dates', () => {
      const form = buildForm(LOGISTICS);
      form.patchValue({ origin_pincode: '12345', contact_phone: '12ab', contact_email: 'nope', pickup_date: '2000-01-01' });
      expect(form.get('origin_pincode')?.errors?.['pattern']).toBeTruthy();
      expect(form.get('contact_phone')?.errors?.['pattern']).toBeTruthy();
      expect(form.get('contact_email')?.errors?.['email']).toBeTruthy();
      expect(form.get('pickup_date')?.errors?.['notPast']).toBeTruthy();
      form.patchValue({ origin_pincode: '395003', contact_phone: '+919876543210', contact_email: 'a@b.co', pickup_date: todayIso() });
      expect(form.get('origin_pincode')?.valid).toBeTrue();
      expect(form.get('contact_phone')?.valid).toBeTrue();
      expect(form.get('pickup_date')?.valid).toBeTrue();
    });

    it('rejects systolic <= diastolic and out-of-range values', () => {
      const form = buildForm(CLINICAL);
      form.patchValue({ age: 200, vitals: { bp_systolic: 80, bp_diastolic: 90 } });
      expect(form.get('age')?.errors?.['max']).toBeTruthy();
      expect(form.get('vitals')?.errors?.['bpOrder']).toBeTrue();
    });
  });

  describe('completion', () => {
    it('counts required fields, including each medication row', () => {
      const form = buildForm(CLINICAL);
      expect(computeCompletion(CLINICAL, form.getRawValue())).toEqual(jasmine.objectContaining({ filled: 0, total: 6 }));
      applyPatch(form, CLINICAL, { patient_name: 'A', patient_id: 'P1', age: 30, medications: [{ name: 'X' }] });
      const c = computeCompletion(CLINICAL, form.getRawValue());
      expect(c.total).toBe(9);
      expect(c.filled).toBe(4);
      expect(c.percent).toBe(44);
      expect(c.missing.map((m) => m.path)).toContain('medications[0].dose');
      expect(c.missing.map((m) => m.path)).toContain('sex');
    });

    it('treats a false boolean as filled and null as missing', () => {
      const form = buildForm(LOGISTICS);
      expect(computeCompletion(LOGISTICS, form.getRawValue()).total).toBe(12);
      expect(computeCompletion(LOGISTICS, form.getRawValue()).missing.some((m) => m.path === 'hazardous')).toBeTrue();
      form.get('hazardous')?.setValue(false);
      expect(computeCompletion(LOGISTICS, form.getRawValue()).missing.some((m) => m.path === 'hazardous')).toBeFalse();
    });
  });

  it('cleanValues drops empties but keeps false and 0', () => {
    expect(cleanValues({ a: '', b: null, c: [], d: { e: null }, f: false, g: 0, h: ' x ', i: [{ n: '' }, { n: 'y' }] })).toEqual({ f: false, g: 0, h: 'x', i: [{ n: 'y' }] });
    const c = new FormControl<string | null>(null);
    expect(cleanValues(new FormGroup({ c }).getRawValue())).toEqual({});
  });

  it('splitHighlight marks the quote case-insensitively and tolerates whitespace', () => {
    expect(splitHighlight('Patient has Chest  Pain today', 'chest pain')).toEqual([
      { text: 'Patient has ', hit: false },
      { text: 'Chest  Pain', hit: true },
      { text: ' today', hit: false },
    ]);
    expect(splitHighlight('abc', 'zzz')).toEqual([{ text: 'abc', hit: false }]);
    expect(splitHighlight('abc', null)).toEqual([{ text: 'abc', hit: false }]);
    expect(splitHighlight('a (b) c', '(b)')[1]).toEqual({ text: '(b)', hit: true });
  });
});
