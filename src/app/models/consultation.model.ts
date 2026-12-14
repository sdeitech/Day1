/**
 * Classification status required for every extracted clinical field.
 * - extracted: Explicitly stated in the conversation.
 * - inferred: Reliably derived from context or deterministic calculations (requires doctor confirmation).
 * - missing: Neither stated nor reliably derivable.
 */
export type FieldStatus = 'extracted' | 'inferred' | 'missing';

/**
 * Allowed medication actions in a clinical consultation.
 */
export type MedicationAction = 'start' | 'continue' | 'stop';

/**
 * Diagnosis certainty level.
 */
export type DiagnosisCertainty = 'suspected' | 'confirmed';

/**
 * Generic wrapper for any clinical field so every value carries
 * its classification status, evidence source, and review flags.
 */
export interface ClassifiedField<T> {
  value: T | null;
  status: FieldStatus;
  source: string | null;
  ambiguous?: boolean;
  review_note?: string | null;
  confirmed?: boolean;
}

/**
 * Blood pressure vitals structure.
 */
export interface VitalsInfo {
  bp_systolic: ClassifiedField<number>;
  bp_diastolic: ClassifiedField<number>;
}

/**
 * Medication entry where each sub-field is independently classified.
 * For example, "Continue your existing medication" has action='continue' (extracted)
 * while name, dose, and frequency remain missing.
 */
export interface MedicationItem {
  name: ClassifiedField<string>;
  dose: ClassifiedField<string>;
  frequency: ClassifiedField<string>;
  action: ClassifiedField<MedicationAction>;
}

/**
 * Diagnosis entry distinguishing suspected vs. confirmed diagnoses.
 */
export interface DiagnosisItem {
  name: ClassifiedField<string>;
  certainty: DiagnosisCertainty;
}

/**
 * Follow-up date structure supporting exact dates and inferred date ranges.
 * Date ranges (e.g. "next week") keep actual_date as null.
 */
export interface FollowUpDateField {
  original_phrase: string | null;
  start_date: string | null;
  end_date: string | null;
  actual_date: string | null;
  status: FieldStatus;
  source: string | null;
  ambiguous?: boolean;
  review_note?: string | null;
  confirmed?: boolean;
}

/**
 * Summary lists of field paths grouped by their classification status.
 */
export interface ExtractionSummary {
  extracted: string[];
  inferred: string[];
  missing: string[];
}

/**
 * Complete structured JSON output produced by the Clinical Consultation AI Agent.
 */
export interface ConsultationExtraction {
  patient_name: ClassifiedField<string>;
  patient_id: ClassifiedField<string>;
  age: ClassifiedField<number>;
  sex: ClassifiedField<string>;
  chief_complaint: ClassifiedField<string>;
  duration: ClassifiedField<string>;
  follow_up_date: FollowUpDateField;
  medications: MedicationItem[];
  history: ClassifiedField<string>[];
  investigations: ClassifiedField<string>[];
  diagnosis: DiagnosisItem[];
  vitals: VitalsInfo;
  extraction_summary: ExtractionSummary;
}

/**
 * Configuration options for the AI extraction provider.
 */
export type AIProviderMode = 'mock' | 'openai' | 'gemini';

export interface AIExtractionConfig {
  mode: AIProviderMode;
  apiKey: string;
  model: string;
  endpoint?: string;
}

/**
 * Result returned after validating and normalizing an AI response.
 */
export interface ValidationResult {
  valid: boolean;
  data: ConsultationExtraction;
  errors: string[];
  warnings: string[];
  missingRequiredFields: string[];
}

/**
 * Metadata for doctor review and final consultation approval.
 */
export interface ConsultationReviewState {
  consultationDate: string;
  approved: boolean;
  approvedAt: string | null;
  doctorNotes: string;
}
