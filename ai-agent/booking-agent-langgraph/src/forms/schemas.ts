import { z } from 'zod';
import { MAX_CURRENT_JSON_CHARS, MAX_TRANSCRIPT_CHARS, type FormScenario } from './types.js';

export type FieldType = 'string' | 'int' | 'number' | 'bool' | 'date' | 'sex' | 'phone' | 'email' | 'pincode' | 'pkgtype' | 'dimensions';

export interface FieldSpec {
  /** Public path, e.g. "vitals.bp_systolic". */
  path: string;
  key: string;
  parent?: 'vitals';
  type: FieldType;
  required: boolean;
  question: string;
}

const f = (key: string, type: FieldType, required: boolean, question: string, parent?: 'vitals'): FieldSpec => ({
  key, type, required, question, parent, path: parent ? `${parent}.${key}` : key,
});

/** Order = priority for "most important missing field". */
export const SCALARS: Record<FormScenario, FieldSpec[]> = {
  CLINICAL: [
    f('patient_name', 'string', true, "What is the patient's name?"),
    f('patient_id', 'string', true, "What is the patient's ID?"),
    f('age', 'int', true, "How old is the patient?"),
    f('sex', 'sex', true, "What is the patient's sex?"),
    f('chief_complaint', 'string', true, "What is the patient's main complaint?"),
    f('duration', 'string', true, 'For how long has the patient had this complaint?'),
    f('bp_systolic', 'int', false, "What is the systolic blood pressure?", 'vitals'),
    f('bp_diastolic', 'int', false, "What is the diastolic blood pressure?", 'vitals'),
    f('diagnosis', 'string', false, 'What is the diagnosis?'),
    f('follow_up_date', 'date', false, 'When should the patient come back for follow-up?'),
  ],
  LOGISTICS: [
    f('customer_name', 'string', true, "What is the customer's name?"),
    f('company', 'string', true, 'Which company is this shipment for?'),
    f('contact_phone', 'phone', true, 'What is the best contact phone number?'),
    f('contact_email', 'email', false, 'What is the contact email address?'),
    f('origin_city', 'string', true, 'Which city will the shipment be picked up from?'),
    f('origin_pincode', 'pincode', true, 'What is the 6-digit pincode of the pickup location?'),
    f('destination_city', 'string', true, 'Which city is it being delivered to?'),
    f('destination_pincode', 'pincode', true, 'What is the 6-digit pincode of the delivery location?'),
    f('commodity', 'string', true, 'What are you shipping?'),
    f('package_type', 'pkgtype', false, 'What type of packaging is it (boxes, pallets, bags)?'),
    f('package_count', 'int', true, 'How many packages are there?'),
    f('weight_kg', 'number', true, 'What is the total weight in kilograms?'),
    f('dimensions', 'dimensions', false, 'What are the package dimensions?'),
    f('hazardous', 'bool', true, 'Is the shipment hazardous?'),
    f('pickup_date', 'date', true, 'On what date should we pick it up?'),
    f('vehicle_type', 'string', false, 'Which vehicle type do you need?'),
    f('insurance_required', 'bool', false, 'Do you need insurance for this shipment?'),
  ],
};

export const LIST_FIELDS: Record<FormScenario, string[]> = {
  CLINICAL: ['history', 'investigations'],
  LOGISTICS: [],
};

export const HAS_MEDICATIONS: Record<FormScenario, boolean> = { CLINICAL: true, LOGISTICS: false };

export const MED_FIELDS = ['name', 'dose', 'frequency'] as const;

// ---- request schema (same conventions as /v1/chat: nulls accepted) ----
export const ExtractBodySchema = z.object({
  scenario: z.enum(['CLINICAL', 'LOGISTICS']),
  transcript: z.string().min(1).max(MAX_TRANSCRIPT_CHARS),
  current: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? null)
    .refine((v) => v === null || JSON.stringify(v).length <= MAX_CURRENT_JSON_CHARS, { message: 'current is too large' }),
  turn: z.number().int().min(1).max(100000).nullish().transform((v) => v ?? 1),
  currentProvenance: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? null)
    .refine((v) => v === null || JSON.stringify(v).length <= 4 * MAX_CURRENT_JSON_CHARS, { message: 'currentProvenance is too large' }),
  timeZoneId: z
    .string()
    .max(100)
    .nullish()
    .transform((v) => (v && v.trim() ? v.trim() : 'UTC')),
});

// ---- structured-output schemas handed to the LLM (lenient: everything optional/nullable) ----
const s = z.string().nullish();
const n = z.union([z.number(), z.string()]).nullish();
const b = z.union([z.boolean(), z.string()]).nullish();
const evidence = z
  .array(z.object({ field: z.string(), quote: z.string(), inferred: z.boolean().nullish(), reason: z.string().nullish(), confidence: z.number().nullish() }))
  .nullish();

export const ClinicalLlmSchema = z.object({
  patient_name: s, patient_id: s, age: n, sex: s, chief_complaint: s, duration: s,
  vitals: z.object({ bp_systolic: n, bp_diastolic: n }).nullish(),
  history: z.array(z.string()).nullish(),
  medications: z.array(z.object({ name: s, dose: s, frequency: s, action: s })).nullish(),
  investigations: z.array(z.string()).nullish(),
  diagnosis: s, follow_up_date: s, evidence,
});

export const LogisticsLlmSchema = z.object({
  customer_name: s, company: s, contact_phone: s, contact_email: s, origin_city: s, origin_pincode: s,
  destination_city: s, destination_pincode: s, commodity: s, package_type: s, package_count: n, weight_kg: n,
  dimensions: s, hazardous: b, pickup_date: s, vehicle_type: s, insurance_required: b, evidence,
});

export function llmSchema(scenario: FormScenario) {
  return scenario === 'CLINICAL' ? ClinicalLlmSchema : LogisticsLlmSchema;
}
