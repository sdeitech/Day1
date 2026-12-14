import { ChatAnthropic } from '@langchain/anthropic';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { ChatOpenAI } from '@langchain/openai';
import {
  EntitiesSchema, IntentResultSchema, cleanEntities,
  type Entities, type IntentResult, type Turn,
} from '../state/schema.js';
import { EXTRACT_SYSTEM, GENERAL_SYSTEM, INTENT_SYSTEM, SUMMARY_SYSTEM, renderContext } from '../prompts/index.js';
import { wrapUntrusted } from '../validators/sanitize.js';
import type { LlmContext, LlmPort } from './llm.js';
import { JSON_ONLY_SUFFIX, formSystemPrompt, formUserPrompt } from '../forms/prompts.js';
import { parseLenientJson } from '../forms/json.js';
import { llmSchema } from '../forms/schemas.js';
import { missingRequired } from '../forms/validate.js';
import { normalizeValues } from '../forms/normalize.js';
import { nowIn } from '../validators/dates.js';
import { defaultIsRetryable } from './retry.js';
import type { FormExtraction, FormScenario } from '../forms/types.js';

export type LlmProvider = 'anthropic' | 'openai';

/** The tiny surface of a LangChain chat model that the adapter needs (keeps tests provider-free). */
export interface ChatModelLike {
  withStructuredOutput(schema: unknown, config?: Record<string, unknown>): { invoke(input: unknown): Promise<unknown> };
  invoke(input: unknown): Promise<{ content: unknown }>;
}

export interface LangChainLlmOptions {
  provider: LlmProvider;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  /** OpenAI-compatible endpoint (Ollama, Groq, vLLM...). Only used with provider 'openai'. */
  baseUrl?: string;
  temperature?: number;
  /** Injected model (tests). */
  chatModel?: ChatModelLike;
}

export function createChatModel(o: LangChainLlmOptions): ChatModelLike {
  if (o.chatModel) return o.chatModel;
  if (o.provider === 'anthropic') {
    return new ChatAnthropic({
      model: o.model,
      apiKey: o.apiKey,
      maxTokens: 2048,
      maxRetries: 0,
      ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
      clientOptions: { timeout: o.timeoutMs ?? 20_000 },
    }) as unknown as ChatModelLike;
  }
  return new ChatOpenAI({
    model: o.model,
    apiKey: o.apiKey,
    maxRetries: 0,
    timeout: o.timeoutMs ?? 20_000,
    ...(o.baseUrl ? { configuration: { baseURL: o.baseUrl } } : {}),
    ...(o.temperature !== undefined ? { temperature: o.temperature } : {}),
  }) as unknown as ChatModelLike;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' && 'text' in p ? String((p as { text: unknown }).text) : ''))
      .join('')
      .trim();
  }
  return '';
}

/** LlmPort implementation backed by LangChain chat models (Claude or OpenAI) with zod structured output. */
export class LangChainLlm implements LlmPort {
  private readonly model: ChatModelLike;
  private readonly structuredCfg: (name: string) => Record<string, unknown>;

  constructor(opts: LangChainLlmOptions) {
    this.model = createChatModel(opts);
    this.structuredCfg = (name) => (opts.provider === 'openai' ? { name, method: 'functionCalling' } : { name });
  }

  async classifyIntent(ctx: LlmContext): Promise<IntentResult> {
    const runnable = this.model.withStructuredOutput(IntentResultSchema, this.structuredCfg('classify_intent'));
    const raw = await runnable.invoke([new SystemMessage(INTENT_SYSTEM), new HumanMessage(renderContext(ctx))]);
    const parsed = IntentResultSchema.parse(raw);
    return { ...parsed, entities: cleanEntities(parsed.entities) };
  }

  async extractEntities(ctx: LlmContext): Promise<Entities> {
    const runnable = this.model.withStructuredOutput(EntitiesSchema, this.structuredCfg('extract_entities'));
    const raw = await runnable.invoke([new SystemMessage(EXTRACT_SYSTEM), new HumanMessage(renderContext(ctx))]);
    return cleanEntities(EntitiesSchema.parse(raw));
  }

  async answerGeneral(ctx: LlmContext): Promise<string> {
    const res = await this.model.invoke([new SystemMessage(GENERAL_SYSTEM), new HumanMessage(renderContext(ctx))]);
    const text = textOf(res.content).trim();
    if (!text) throw new Error('empty LLM answer');
    return text.slice(0, 1200);
  }

  async summarize(input: { previousSummary: string; messages: Turn[] }): Promise<string> {
    const body = [
      input.previousSummary ? wrapUntrusted('conversation_summary', input.previousSummary) : '',
      wrapUntrusted('recent_turns', input.messages.map((t) => `${t.role}: ${t.content}`).join('\n')),
    ].join('\n\n');
    const res = await this.model.invoke([new SystemMessage(SUMMARY_SYSTEM), new HumanMessage(body)]);
    const text = textOf(res.content).trim();
    if (!text) throw new Error('empty summary');
    return text.slice(0, 900);
  }

  /**
   * Structured form extraction. Order: provider structured output; if that fails for a non-transient reason (small local
   * models without tool support, malformed tool args) plain JSON with lenient parsing; then ONE repair retry. Throws only
   * when nothing usable came back (the forms service then falls back to rules).
   */
  async extractForm(scenario: FormScenario, transcript: string, current: Record<string, unknown>, nowIso: string, timeZoneId: string): Promise<FormExtraction> {
    const now = nowIn(nowIso, timeZoneId);
    const focus = missingRequired(scenario, normalizeValues(scenario, current, now).values)[0] ?? null;
    const system = formSystemPrompt(scenario);
    const human = formUserPrompt(transcript, current, nowIso, timeZoneId, focus);
    try {
      const runnable = this.model.withStructuredOutput(llmSchema(scenario), this.structuredCfg('extract_form'));
      const ex = toExtraction(await runnable.invoke([new SystemMessage(system), new HumanMessage(human)]));
      if (ex) return ex;
    } catch (e) {
      if (defaultIsRetryable(e)) throw e; // outage/timeout: do not triple the latency
    }
    const msgs = [new SystemMessage(system + JSON_ONLY_SUFFIX), new HumanMessage(human)];
    const first = textOf((await this.model.invoke(msgs)).content);
    const ex1 = toExtraction(parseLenientJson(first));
    if (ex1) return ex1;
    const second = textOf((await this.model.invoke([...msgs, new AIMessage(first.slice(0, 4000)), new HumanMessage('That was not a valid JSON object. Reply again with ONLY the JSON object and nothing else.')])).content);
    const ex2 = toExtraction(parseLenientJson(second));
    if (!ex2) throw new Error('form extraction: model returned no valid JSON');
    return ex2;
  }
}

/** Accepts {fields..., evidence:[{field,quote}]} (or a {values:{...}} wrapper) and returns the internal shape. */
export function toExtraction(raw: unknown): FormExtraction | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let obj = raw as Record<string, unknown>;
  if (obj.values && typeof obj.values === 'object' && !Array.isArray(obj.values)) obj = { ...(obj.values as Record<string, unknown>), evidence: obj.evidence ?? (obj.values as Record<string, unknown>).evidence };
  const { evidence, ...values } = obj;
  const ev: Record<string, string> = {};
  const hints: NonNullable<FormExtraction['hints']> = {};
  if (Array.isArray(evidence)) {
    for (const e of evidence) {
      if (e && typeof e === 'object' && typeof (e as { field?: unknown }).field === 'string' && typeof (e as { quote?: unknown }).quote === 'string') {
        const x = e as { field: string; quote: string; inferred?: unknown; reason?: unknown; confidence?: unknown };
        ev[x.field] = x.quote;
        hints[x.field] = {
          ...(x.inferred === true ? { inferred: true } : {}),
          ...(typeof x.reason === 'string' ? { reason: x.reason.slice(0, 200) } : {}),
          ...(typeof x.confidence === 'number' && Number.isFinite(x.confidence) ? { confidence: Math.min(1, Math.max(0, x.confidence)) } : {}),
        };
      }
    }
  } else if (evidence && typeof evidence === 'object') {
    for (const [k, v] of Object.entries(evidence)) if (typeof v === 'string') ev[k] = v;
  }
  return { values, evidence: ev, hints };
}
