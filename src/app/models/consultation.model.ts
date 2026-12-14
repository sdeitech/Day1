// Three core classification categories required across all extracted clinical data.
export type ExtractionStatus = 'extracted' | 'inferred' | 'missing';

// Represents a single clinical field with its value, classification status, and source quote.
export interface ExtractedField<T> {
  value: T | null;
  status: ExtractionStatus;
  source: string | null;
  // Used during doctor review when confirming inferred/ambiguous items or editing values.
  confirmed?: boolean;
  needs_review?: boolean;
}

export type MedicationAction = 'start' | 'continue' | 'stop';

export interface MedicationItem {
  name: ExtractedField<string>;
  dose: ExtractedField<string>;
  frequency: ExtractedField<string>;
  action: ExtractedField<MedicationAction>;
}

export interface HistoryItem {
  condition: string;
  status: ExtractionStatus;
  source: string | null;
  confirmed?: boolean;
  needs_review?: boolean;
}

export interface InvestigationItem {
  name: string;
  status: ExtractionStatus;
  source: string | null;
  confirmed?: boolean;
  needs_review?: boolean;
}

export type DiagnosisCertainty = 'suspected' | 'confirmed';

export interface DiagnosisItem {
  name: string;
  certainty: DiagnosisCertainty;
  status: ExtractionStatus;
  source: string | null;
  confirmed?: boolean;
  needs_review?: boolean;
}

export interface FollowUpDateField {
  original_phrase: string | null;
  start_date: string | null;
  end_date: string | null;
  actual_date: string | null;
  status: ExtractionStatus;
  source: string | null;
  confirmed?: boolean;
  needs_review?: boolean;
}

export interface VitalsData {
  bp_systolic: ExtractedField<number>;
  bp_diastolic: ExtractedField<number>;
}

export interface ExtractionSummary {
  extracted: string[];
  inferred: string[];
  missing: string[];
}

// Complete structured JSON output for a clinical consultation.
export interface ConsultationExtraction {
  patient_name: ExtractedField<string>;
  patient_id: ExtractedField<string>;
  age: ExtractedField<number>;
  sex: ExtractedField<string>;
  chief_complaint: ExtractedField<string>;
  duration: ExtractedField<string>;
  follow_up_date: FollowUpDateField;
  medications: MedicationItem[];
  history: HistoryItem[];
  investigations: InvestigationItem[];
  diagnosis: DiagnosisItem[];
  vitals: VitalsData;
  extraction_summary: ExtractionSummary;
}

// Configuration for the AI provider (supports mock mode or live browser API testing).
export type AiProviderMode = 'mock' | 'gemini' | 'openai';

export interface AiProviderConfig {
  mode: AiProviderMode;
  apiKey?: string;
  model?: string;
}

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface ConsultationReviewState {
  approved: boolean;
  approvedAt: string | null;
  doctorNotes: string;
}
