export type FormScenario = 'CLINICAL' | 'LOGISTICS';
export type Rec = Record<string, unknown>;

export interface FormIssue {
  field: string;
  code: string;
  message: string;
}

export type StepName = 'sanitize' | 'extract' | 'normalize' | 'merge' | 'validate';
export interface FormStep {
  name: StepName;
  status: 'ok' | 'skipped' | 'failed';
  ms: number;
  detail: string | null;
}

/** What an extractor (LLM or rules) hands back: loosely typed raw values plus optional evidence quotes. */
export interface FormExtraction {
  values: Rec;
  evidence?: Record<string, string>;
  /** Optional per-field hints from the LLM next to the quote (never offsets). */
  hints?: Record<string, { inferred?: boolean; reason?: string; confidence?: number }>;
}

export interface ExtractRequest {
  scenario: FormScenario;
  transcript: string;
  current: Rec | null | undefined;
  timeZoneId: string;
  turn?: number;
  currentProvenance?: Record<string, unknown> | null;
}

export type Origin = 'extracted' | 'inferred' | 'normalized' | 'user_edit' | 'carried';
export interface Provenance {
  value: unknown;
  origin: Origin;
  quote: string | null;
  start: number | null;
  end: number | null;
  line: number | null;
  column: number | null;
  lineEnd?: number | null;
  sentence: number | null;
  turn: number | null;
  method: 'llm' | 'rules' | 'user' | 'carry';
  rule: string | null;
  model: string | null;
  confidence: number;
  reason: string | null;
}

export interface ExtractResponse {
  scenario: FormScenario;
  values: Rec;
  patch: Rec;
  missingRequired: string[];
  issues: FormIssue[];
  evidence: Record<string, string>;
  provenance: Record<string, Provenance>;
  nextQuestion: string | null;
  steps: FormStep[];
  engine: 'llm' | 'rules';
  model: string | null;
  degraded: boolean;
}

export const MAX_TRANSCRIPT_CHARS = 8000;
export const MAX_CURRENT_JSON_CHARS = 50_000;
