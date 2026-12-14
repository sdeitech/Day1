import { UseCaseId } from './config.interface';

export type IntakeRecord = Record<string, unknown>;

export interface Issue {
  /** "age", "vitals.bp_systolic", "medications[1].dose" */
  field: string;
  level: 'missing' | 'error' | 'warning';
  message: string;
}

export interface Suggestion {
  field: string;
  value: unknown;
  reason: string;
}

export interface Validation {
  issues: Issue[];
  suggestions: Suggestion[];
  filled: number;
  required: number;
  complete: boolean;
  questions: string[];
}

/** A timed piece of speech, in seconds from the start of the recording. */
export interface Segment {
  text: string;
  start: number;
  end: number;
}

/** Where a value came from: the exact words, their character span, and (for speech) the time. */
export interface Source {
  /** Which input (0-based, in conversation order). */
  input: number;
  text: string;
  /** text === inputs[input].text.slice(start, end); -1 when not found. */
  start: number;
  end: number;
  verified: boolean;
  match: 'exact' | 'case_insensitive' | 'fuzzy' | 'none';
  time?: { start: number; end: number };
}

export interface Evidence {
  field: string;
  quote: string;
  inferred: boolean;
  reasoning?: string;
  source?: Source;
}

export type FieldStatus = 'extracted' | 'inferred' | 'edited' | 'needs_review' | 'invalid' | 'missing' | 'not_provided';

/** One field of the structured output document. */
export interface DocField {
  key: string;
  path: string;
  label: string;
  type: string;
  required: boolean;
  status: FieldStatus;
  value: unknown;
  unit: string | null;
  source: Source | null;
  reasoning: string | null;
  issues: { level: Issue['level']; message: string }[];
  items: { index: number; path: string; status: FieldStatus; value: unknown; source: Source | null; fields: DocField[] | null }[] | null;
  fields: DocField[] | null;
}

/** The structured output: values, statuses, sources and issues (built by the backend). */
export interface IntakeDocument {
  schema: string;
  use_case: UseCaseId;
  version: number;
  generated_at: string;
  extracted_by: { provider: string; model: string };
  summary: {
    complete: boolean;
    required: number;
    filled: number;
    missing: string[];
    invalid: string[];
    needs_review: string[];
    inferred: string[];
    edited: string[];
    sources_verified: number;
    sources_total: number;
  };
  inputs: { index: number; source: string; text: string; segments?: Segment[] }[];
  record: IntakeRecord;
  fields: DocField[];
  notes: string[];
}

/** One thing said or typed, sent to the backend in conversation order. */
export interface InputItem {
  text: string;
  source: InputSource;
  segments?: Segment[];
}

export interface Step {
  id: 'detect' | 'extract' | 'validate';
  label: string;
  detail: string;
  ms: number;
}

/** POST /api/extract */
export interface IntakeResult {
  useCase: UseCaseId;
  detection: { useCase: UseCaseId | null; method: 'chosen' | 'keywords' | 'ai' | 'previous'; reason: string };
  record: IntakeRecord;
  evidence: Evidence[];
  notes: string[];
  changed: string[];
  edited: string[];
  validation: Validation;
  message: string;
  steps: Step[];
  ms: number;
  document: IntakeDocument;
}

export type InputSource = 'typed' | 'voice' | 'audio' | 'sample';

/** One entry in the conversation with the agent. */
export interface Turn {
  id: string;
  role: 'user' | 'agent';
  text: string;
  at: number;
  source?: InputSource;
  /** Speech timings for this input. */
  segments?: Segment[];
  steps?: Step[];
  notes?: string[];
  ms?: number;
  /** The agent's turn failed; `retryText` is what to send again. */
  error?: boolean;
  retryText?: string;
}

/** A record saved on the server (GET /api/records). */
export interface SavedRecord {
  id: string;
  useCase: UseCaseId;
  record: IntakeRecord;
  inputs: InputItem[];
  evidence: Evidence[];
  edited: string[];
  notes: string[];
  document: IntakeDocument;
  complete: boolean;
  created_at: string;
  updated_at: string;
}
