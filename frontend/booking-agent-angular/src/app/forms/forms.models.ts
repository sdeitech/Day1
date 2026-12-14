import type { Provenance } from './provenance';

// Typed mirror of docs/forms-contract.md
export type Scenario = 'CLINICAL' | 'LOGISTICS';

export type JsonObject = Record<string, unknown>;

export interface ExtractRequest {
  scenario: Scenario;
  transcript: string;
  current: JsonObject | null;
  timeZoneId: string | null;
  /** 1-based utterance counter for this form session. */
  turn?: number;
  /** Previous response's provenance (merged across turns), echoed back. */
  currentProvenance?: Record<string, Provenance>;
}

export interface FormIssue {
  field: string;
  code: string;
  message: string;
}

export type StepName = 'sanitize' | 'extract' | 'normalize' | 'merge' | 'validate';
export type StepStatus = 'ok' | 'skipped' | 'failed';

export interface PipelineStep {
  name: StepName | string;
  status: StepStatus;
  ms: number;
  detail: string | null;
}

export interface ExtractResponse {
  scenario: Scenario;
  values: JsonObject;
  patch: JsonObject;
  missingRequired: string[];
  issues: FormIssue[];
  evidence: Record<string, string>;
  /** Per-field (and per-list-item) origin; absent on older agents. */
  provenance?: Record<string, Provenance>;
  nextQuestion: string | null;
  steps: PipelineStep[];
  engine: 'llm' | 'rules';
  model: string | null;
  degraded: boolean;
}

export const PIPELINE_STEPS: readonly StepName[] = ['sanitize', 'extract', 'normalize', 'merge', 'validate'];
