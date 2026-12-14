import { INTENT_DOMAIN, type Entities, type Intent, type IntentResult, type Turn } from '../state/schema.js';
import type { LlmContext, LlmPort } from './llm.js';
import type { FormExtraction, FormScenario } from '../forms/types.js';

export interface FakeFormRule {
  when: string | RegExp | ((transcript: string) => boolean);
  result: Record<string, unknown> | FormExtraction;
}

export interface FakeRule {
  when: string | RegExp | ((ctx: LlmContext) => boolean);
  intent?: Intent;
  entities?: Entities;
  confidence?: number;
}

export type FakeCall = { method: 'classifyIntent' | 'extractEntities' | 'answerGeneral' | 'summarize' | 'extractForm'; ctx?: LlmContext };

/** Scripted LLM for tests: first matching rule wins. Records every call so tests can assert on what the model saw. */
export class FakeLlm implements LlmPort {
  readonly calls: FakeCall[] = [];
  /** When true every method rejects, simulating a provider outage. */
  failing = false;
  generalAnswer = 'Our service lets you book clinic appointments, reserve tables and order food or products.';
  /** Scripted form extraction (first matching rule wins; no match -> nothing extracted). */
  formRules: FakeFormRule[] = [];
  readonly formCalls: { scenario: FormScenario; transcript: string; current: Record<string, unknown> }[] = [];

  constructor(private readonly rules: FakeRule[] = []) {}

  count(method: FakeCall['method']): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  private matches(rule: FakeRule, ctx: LlmContext): boolean {
    const w = rule.when;
    if (typeof w === 'string') return ctx.userMessage.toLowerCase().includes(w.toLowerCase());
    if (w instanceof RegExp) return w.test(ctx.userMessage);
    return w(ctx);
  }

  private guard(): void {
    if (this.failing) throw new Error('FakeLlm: provider unavailable (503)');
  }

  async classifyIntent(ctx: LlmContext): Promise<IntentResult> {
    this.calls.push({ method: 'classifyIntent', ctx });
    this.guard();
    const rule = this.rules.find((r) => r.intent && this.matches(r, ctx));
    const intent: Intent = rule?.intent ?? 'UNKNOWN';
    return {
      intent,
      confidence: rule?.confidence ?? (rule ? 0.9 : 0.1),
      domain: INTENT_DOMAIN[intent],
      entities: rule?.entities ?? {},
      missingFields: [],
      requiresClarification: !rule,
      requiresConfirmation: false,
    };
  }

  async extractEntities(ctx: LlmContext): Promise<Entities> {
    this.calls.push({ method: 'extractEntities', ctx });
    this.guard();
    const rule = this.rules.find((r) => r.entities && this.matches(r, ctx));
    return rule?.entities ?? {};
  }

  async answerGeneral(ctx: LlmContext): Promise<string> {
    this.calls.push({ method: 'answerGeneral', ctx });
    this.guard();
    return this.generalAnswer;
  }

  async summarize(input: { previousSummary: string; messages: Turn[] }): Promise<string> {
    this.calls.push({ method: 'summarize' });
    this.guard();
    return `${input.previousSummary ? input.previousSummary + ' ' : ''}[summary of ${input.messages.length} turns]`.slice(-600);
  }
  async extractForm(scenario: FormScenario, transcript: string, current: Record<string, unknown>): Promise<FormExtraction> {
    this.calls.push({ method: 'extractForm' });
    this.formCalls.push({ scenario, transcript, current });
    this.guard();
    const rule = this.formRules.find((r) => (typeof r.when === 'string' ? transcript.toLowerCase().includes(r.when.toLowerCase()) : r.when instanceof RegExp ? r.when.test(transcript) : r.when(transcript)));
    if (!rule) return { values: {} };
    const res = rule.result as FormExtraction;
    return 'values' in res && typeof res.values === 'object' ? res : { values: rule.result as Record<string, unknown> };
  }
}
