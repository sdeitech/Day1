import type { Domain, Entities, Intent, IntentResult, Turn } from '../state/schema.js';
import type { FormExtraction, FormScenario } from '../forms/types.js';

/** Slot values safe to show to a model: booleans instead of phone/address, no ids that carry user data. */
export interface LlmTaskView {
  intent: Intent | null;
  domain: Domain | null;
  stage: string;
  awaiting: string | null;
  slots: Record<string, unknown>;
  options: { id: string; title: string }[];
}

export interface LlmContext {
  /** Already sanitised and redacted (phones/e-mails/saved profile values masked). Untrusted data. */
  userMessage: string;
  summary: string;
  recent: Turn[];
  nowIso: string;
  timeZoneId: string;
  profile: { hasName: boolean; hasPhone: boolean; hasDefaultAddress: boolean };
  task: LlmTaskView;
  injectionFlagged: boolean;
  /** Intent already decided (extraction/answering stages). */
  intent?: Intent | null;
  /** Field the assistant asked about last, if any. */
  focusField?: string | null;
}

/**
 * The only way business code talks to a model. No provider SDK is imported outside the adapter that implements this.
 * Confidence values are advisory: they never authorise a write.
 */
export interface LlmPort {
  classifyIntent(ctx: LlmContext): Promise<IntentResult>;
  extractEntities(ctx: LlmContext): Promise<Entities>;
  answerGeneral(ctx: LlmContext): Promise<string>;
  summarize(input: { previousSummary: string; messages: Turn[] }): Promise<string>;
  /**
   * Voice/text -> form extraction with structured output. Returns loosely typed raw values (normalised and validated
   * deterministically by the caller). May throw: the forms service falls back to its rules extractor.
   */
  extractForm(scenario: FormScenario, transcript: string, current: Record<string, unknown>, nowIso: string, timeZoneId: string): Promise<FormExtraction>;
}
