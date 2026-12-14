import { AbstractControl, FormArray, FormControl, FormGroup, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { Scenario } from './forms.models';

export type FieldKind = 'text' | 'number' | 'select' | 'date' | 'tel' | 'email' | 'switch' | 'chips';

export interface Option {
  value: string;
  label: string;
}

export interface FieldDef {
  /** Dot path as in the contract, e.g. "vitals.bp_systolic". */
  path: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  positive?: boolean;
  notPast?: boolean;
  pattern?: string;
  patternMessage?: string;
  maxLength?: number;
  options?: readonly Option[];
  hint?: string;
  placeholder?: string;
  autocomplete?: string;
  inputMode?: 'numeric' | 'decimal' | 'tel' | 'email' | 'text';
}

export interface SectionDef {
  id: string;
  title: string;
  fields: FieldDef[];
  /** Renders the medications FormArray in this section. */
  medications?: boolean;
  /** Group whose cross-field errors are shown under the section. */
  groupPath?: string;
}

export interface ScenarioDef {
  id: Scenario;
  label: string;
  description: string;
  sections: SectionDef[];
  samples: string[];
}

export const MEDICATION_ACTIONS: readonly Option[] = [
  { value: 'start', label: 'Start' },
  { value: 'continue', label: 'Continue' },
  { value: 'stop', label: 'Stop' },
];

export const MEDICATION_FIELDS: readonly FieldDef[] = [
  { path: 'name', label: 'Medication name', kind: 'text', required: true, autocomplete: 'off' },
  { path: 'dose', label: 'Dose', kind: 'text', required: true, placeholder: 'e.g. 500 mg' },
  { path: 'frequency', label: 'Frequency', kind: 'text', required: true, placeholder: 'e.g. twice daily' },
  { path: 'action', label: 'Action', kind: 'select', options: MEDICATION_ACTIONS },
];

const PINCODE = { pattern: '^\\d{6}$', patternMessage: 'Enter exactly 6 digits.', inputMode: 'numeric', maxLength: 6 } as const;

export const CLINICAL: ScenarioDef = {
  id: 'CLINICAL',
  label: 'Clinical encounter',
  description: 'Dictate a patient encounter. The agent only extracts what you say; it never diagnoses or suggests drugs.',
  sections: [
    {
      id: 'patient',
      title: 'Patient',
      fields: [
        { path: 'patient_name', label: 'Patient name', kind: 'text', required: true, autocomplete: 'off' },
        { path: 'patient_id', label: 'Patient ID', kind: 'text', required: true, autocomplete: 'off' },
        { path: 'age', label: 'Age (years)', kind: 'number', required: true, min: 0, max: 130, integer: true, inputMode: 'numeric' },
        {
          path: 'sex',
          label: 'Sex',
          kind: 'select',
          required: true,
          options: [
            { value: 'male', label: 'Male' },
            { value: 'female', label: 'Female' },
            { value: 'other', label: 'Other' },
          ],
        },
      ],
    },
    {
      id: 'presentation',
      title: 'Presentation',
      fields: [
        { path: 'chief_complaint', label: 'Chief complaint', kind: 'text', required: true },
        { path: 'duration', label: 'Duration', kind: 'text', required: true, placeholder: 'e.g. 3 days' },
      ],
    },
    {
      id: 'vitals',
      title: 'Vitals',
      groupPath: 'vitals',
      fields: [
        { path: 'vitals.bp_systolic', label: 'BP systolic (mmHg)', kind: 'number', min: 50, max: 300, integer: true, inputMode: 'numeric' },
        { path: 'vitals.bp_diastolic', label: 'BP diastolic (mmHg)', kind: 'number', min: 30, max: 200, integer: true, inputMode: 'numeric' },
      ],
    },
    {
      id: 'history',
      title: 'History',
      fields: [{ path: 'history', label: 'Past medical history', kind: 'chips', placeholder: 'Add an item and press Enter' }],
    },
    { id: 'medications', title: 'Medications', fields: [], medications: true },
    {
      id: 'plan',
      title: 'Investigations and plan',
      fields: [
        { path: 'investigations', label: 'Investigations', kind: 'chips', placeholder: 'Add an investigation and press Enter' },
        { path: 'diagnosis', label: 'Diagnosis (only if stated by the clinician)', kind: 'text' },
        { path: 'follow_up_date', label: 'Follow-up date', kind: 'date' },
      ],
    },
  ],
  samples: [
    'Patient Ravi Kumar, ID P-10234, 54 year old male, complaining of chest pain for 3 days. BP 150 over 95. History of diabetes and hypertension.',
    'Start Metformin 500 mg twice daily. Continue Amlodipine 5 mg once daily. Order ECG and HbA1c. Follow up after 2 weeks.',
    'Correction: the age is 56, not 54, and stop Metformin.',
  ],
};

export const LOGISTICS: ScenarioDef = {
  id: 'LOGISTICS',
  label: 'Freight booking',
  description: 'Dictate a freight booking. Anything you do not say stays empty.',
  sections: [
    {
      id: 'customer',
      title: 'Customer',
      fields: [
        { path: 'customer_name', label: 'Customer name', kind: 'text', required: true, autocomplete: 'name' },
        { path: 'company', label: 'Company', kind: 'text', required: true, autocomplete: 'organization' },
        {
          path: 'contact_phone',
          label: 'Contact phone',
          kind: 'tel',
          required: true,
          pattern: '^\\+?\\d{7,15}$',
          patternMessage: 'Enter 7 to 15 digits, with an optional leading +.',
          inputMode: 'tel',
          autocomplete: 'tel',
          hint: '7 to 15 digits, optional +',
        },
        { path: 'contact_email', label: 'Contact email', kind: 'email', autocomplete: 'email', inputMode: 'email' },
      ],
    },
    {
      id: 'route',
      title: 'Route',
      fields: [
        { path: 'origin_city', label: 'Origin city', kind: 'text', required: true },
        { path: 'origin_pincode', label: 'Origin pincode', kind: 'text', required: true, hint: '6 digits', ...PINCODE },
        { path: 'destination_city', label: 'Destination city', kind: 'text', required: true },
        { path: 'destination_pincode', label: 'Destination pincode', kind: 'text', required: true, hint: '6 digits', ...PINCODE },
      ],
    },
    {
      id: 'cargo',
      title: 'Cargo',
      fields: [
        { path: 'commodity', label: 'Commodity', kind: 'text', required: true },
        { path: 'package_type', label: 'Package type', kind: 'text', placeholder: 'e.g. cartons' },
        { path: 'package_count', label: 'Package count', kind: 'number', required: true, min: 1, integer: true, inputMode: 'numeric' },
        { path: 'weight_kg', label: 'Weight (kg)', kind: 'number', required: true, positive: true, step: 0.01, inputMode: 'decimal' },
        { path: 'dimensions', label: 'Dimensions', kind: 'text', placeholder: '120x80x60 cm' },
        { path: 'hazardous', label: 'Hazardous goods', kind: 'switch', required: true },
      ],
    },
    {
      id: 'pickup',
      title: 'Pickup and options',
      fields: [
        { path: 'pickup_date', label: 'Pickup date', kind: 'date', required: true, notPast: true },
        { path: 'vehicle_type', label: 'Vehicle type', kind: 'text', placeholder: 'e.g. 14 ft truck' },
        { path: 'insurance_required', label: 'Insurance required', kind: 'switch' },
      ],
    },
  ],
  samples: [
    'Booking for Anita Sharma from Sharma Textiles, phone 98765 43210. Pickup from Surat pincode 395003, deliver to Delhi pincode 110020.',
    'Shipping 40 cartons of cotton fabric, total weight 850 kg, not hazardous. Pickup next Monday, needs insurance.',
    'Change the destination to Jaipur, pincode 302001, and use a 14 foot truck.',
  ],
};

export const SCENARIOS: readonly ScenarioDef[] = [CLINICAL, LOGISTICS];

export function scenarioDef(id: Scenario): ScenarioDef {
  return id === 'CLINICAL' ? CLINICAL : LOGISTICS;
}

export function allFields(def: ScenarioDef): FieldDef[] {
  return def.sections.flatMap((s) => s.fields);
}

export function findField(def: ScenarioDef, path: string): FieldDef | undefined {
  return allFields(def).find((f) => f.path === path);
}

export function hasMedications(def: ScenarioDef): boolean {
  return def.sections.some((s) => s.medications);
}

// ---- validators ----

function isEmpty(v: unknown): boolean {
  return v === null || v === undefined || v === '';
}

const requiredValue: ValidatorFn = (c) => (c.value === null || c.value === undefined || (typeof c.value === 'string' && c.value.trim() === '') ? { required: true } : null);

const integerValidator: ValidatorFn = (c) => (isEmpty(c.value) || Number.isInteger(c.value) ? null : { integer: true });
const positiveValidator: ValidatorFn = (c) => (isEmpty(c.value) || Number(c.value) > 0 ? null : { positive: true });

/** YYYY-MM-DD in the browser's local zone. */
export function todayIso(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const notPastValidator: ValidatorFn = (c) => (isEmpty(c.value) || String(c.value) >= todayIso() ? null : { notPast: true });

const bpOrderValidator: ValidatorFn = (g) => {
  const s = g.get('bp_systolic')?.value as unknown;
  const d = g.get('bp_diastolic')?.value as unknown;
  return typeof s === 'number' && typeof d === 'number' && s <= d ? { bpOrder: true } : null;
};

function validatorsFor(f: FieldDef): ValidatorFn[] {
  const v: ValidatorFn[] = [];
  if (f.required && f.kind !== 'chips') v.push(requiredValue);
  if (f.min !== undefined) v.push(Validators.min(f.min));
  if (f.max !== undefined) v.push(Validators.max(f.max));
  if (f.integer) v.push(integerValidator);
  if (f.positive) v.push(positiveValidator);
  if (f.pattern) v.push(Validators.pattern(new RegExp(f.pattern)));
  if (f.kind === 'email') v.push(Validators.email);
  if (f.notPast) v.push(notPastValidator);
  return v;
}

export function createMedicationGroup(): FormGroup {
  const g = new FormGroup({});
  for (const f of MEDICATION_FIELDS) g.addControl(f.path, new FormControl<string | null>(null, validatorsFor(f)));
  return g;
}

function controlFor(f: FieldDef): AbstractControl {
  if (f.kind === 'chips') return new FormControl<string[]>([], { nonNullable: true });
  if (f.kind === 'switch') return new FormControl<boolean | null>(null, validatorsFor(f));
  if (f.kind === 'number') return new FormControl<number | null>(null, validatorsFor(f));
  return new FormControl<string | null>(null, validatorsFor(f));
}

/** Builds the reactive form for a scenario; nested paths become nested groups. */
export function buildForm(def: ScenarioDef): FormGroup {
  const root = new FormGroup({});
  for (const section of def.sections) {
    for (const f of section.fields) {
      const parts = f.path.split('.');
      let group = root;
      for (const part of parts.slice(0, -1)) {
        let next = group.get(part) as FormGroup | null;
        if (!next) {
          next = new FormGroup({});
          group.addControl(part, next);
        }
        group = next;
      }
      group.addControl(parts[parts.length - 1], controlFor(f));
    }
    if (section.groupPath === 'vitals') root.get('vitals')?.addValidators(bpOrderValidator);
    if (section.medications) root.addControl('medications', new FormArray<FormGroup>([]));
  }
  return root;
}

/** Resets the form back to its pristine empty state (chips to [], medications cleared). */
export function resetForm(form: FormGroup): void {
  const meds = form.get('medications');
  if (meds instanceof FormArray) meds.clear();
  form.reset();
}

const MESSAGES: Record<string, (f: FieldDef, e: ValidationErrors) => string> = {
  required: (f) => `${f.label} is required.`,
  min: (f, e) => `${f.label} must be at least ${(e['min'] as { min: number }).min}.`,
  max: (f, e) => `${f.label} must be at most ${(e['max'] as { max: number }).max}.`,
  integer: (f) => `${f.label} must be a whole number.`,
  positive: (f) => `${f.label} must be greater than 0.`,
  pattern: (f) => f.patternMessage ?? `${f.label} is not in the expected format.`,
  email: () => 'Enter a valid email address.',
  notPast: () => 'Pickup date cannot be in the past.',
};

export function errorMessages(f: FieldDef, errors: ValidationErrors | null): string[] {
  if (!errors) return [];
  return Object.keys(errors).map((k) => (MESSAGES[k] ? MESSAGES[k](f, errors) : `${f.label} is not valid.`));
}

export const GROUP_MESSAGES: Record<string, string> = {
  bpOrder: 'Systolic pressure must be higher than diastolic.',
};
