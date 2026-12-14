import type { Logger } from 'pino';
import type { Entities, IntentResult, Turn } from '../state/schema.js';
import type { FormExtraction, FormScenario } from '../forms/types.js';
import type { LlmContext, LlmPort } from './llm.js';
import { RuleBasedLlm, naiveSummary, SAFE_FALLBACK_ANSWER } from './ruleBased.js';
import { withRetry, type RetryOptions } from './retry.js';

export interface ResilientOptions {
  logger?: Logger;
  retry?: RetryOptions;
}

/**
 * Wraps a primary LLM: retries transient failures, and when the provider still fails falls back to the
 * deterministic rule-based classifier/extractor. Business flow therefore keeps working (read-only guidance,
 * confirm-gated writes) even during a provider outage.
 */
export class ResilientLlm implements LlmPort {
  degradedCalls = 0;
  private readonly fallback = new RuleBasedLlm();

  constructor(private readonly primary: LlmPort, private readonly opts: ResilientOptions = {}) {}

  private async run<T>(op: string, call: () => Promise<T>, fb: () => Promise<T> | T): Promise<T> {
    try {
      return await withRetry(call, { retries: 1, baseDelayMs: 150, ...this.opts.retry });
    } catch (e) {
      this.degradedCalls += 1;
      this.opts.logger?.warn({ op, err: e instanceof Error ? e.message : String(e) }, 'llm call failed, using rule-based fallback');
      return fb();
    }
  }

  classifyIntent(ctx: LlmContext): Promise<IntentResult> {
    return this.run('classifyIntent', () => this.primary.classifyIntent(ctx), () => this.fallback.classifyIntent(ctx));
  }
  extractEntities(ctx: LlmContext): Promise<Entities> {
    return this.run('extractEntities', () => this.primary.extractEntities(ctx), () => this.fallback.extractEntities(ctx));
  }
  answerGeneral(ctx: LlmContext): Promise<string> {
    return this.run('answerGeneral', () => this.primary.answerGeneral(ctx), () => SAFE_FALLBACK_ANSWER);
  }
  summarize(input: { previousSummary: string; messages: Turn[] }): Promise<string> {
    return this.run('summarize', () => this.primary.summarize(input), () => naiveSummary(input.previousSummary, input.messages));
  }
  /** Retries transient failures, then throws: the forms service owns its fallback (it must report `degraded`). */
  extractForm(scenario: FormScenario, transcript: string, current: Record<string, unknown>, nowIso: string, timeZoneId: string): Promise<FormExtraction> {
    return withRetry(() => this.primary.extractForm(scenario, transcript, current, nowIso, timeZoneId), { retries: 1, baseDelayMs: 150, ...this.opts.retry });
  }
}
