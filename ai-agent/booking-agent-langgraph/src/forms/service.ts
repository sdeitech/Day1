import type { Logger } from 'pino';
import type { LlmPort } from '../services/llm.js';
import { RuleBasedLlm } from '../services/ruleBased.js';
import { nowIn, safeZone } from '../validators/dates.js';
import { detectInjection } from '../validators/injection.js';
import { sanitizeUserText } from '../validators/sanitize.js';
import { diffValues, mergeValues } from './merge.js';
import { normalizeValues } from './normalize.js';
import { buildProvenance, evidenceFromProvenance } from './provenance.js';
import { rulesExtract } from './rules.js';
import { missingRequired, nextQuestion, validateValues } from './validate.js';
import {
  MAX_TRANSCRIPT_CHARS, type ExtractRequest, type ExtractResponse, type FormExtraction, type FormIssue, type FormStep, type Rec, type StepName,
} from './types.js';

export interface FormServiceOptions {
  /** Absent (or a RuleBasedLlm) means rules-only. */
  llm?: LlmPort | null;
  model?: string | null;
  clock?: () => Date;
  logger?: Logger;
}

const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Drop model output that is not grounded in the transcript (drug names, diagnoses): "only what was said". */
function ground(values: Rec, transcript: string): { values: Rec; dropped: number } {
  const tl = norm(transcript);
  let dropped = 0;
  const out: Rec = { ...values };
  if (Array.isArray(out.medications)) {
    out.medications = (out.medications as unknown[]).filter((m) => {
      const name = isRec(m) && typeof m.name === 'string' ? norm(m.name) : '';
      if (!name) return true;
      const ok = tl.includes(name) || tl.includes(name.split(' ')[0]!.slice(0, 5));
      if (!ok) dropped++;
      return ok;
    });
  }
  if (typeof out.diagnosis === 'string') {
    const toks = norm(out.diagnosis).split(/\W+/).filter((x) => x.length >= 4);
    if (toks.length && !toks.some((x) => tl.includes(x.slice(0, 5)))) { delete out.diagnosis; dropped++; }
  }
  return { values: out, dropped };
}

export class FormService {
  private readonly llm: LlmPort | null;

  constructor(private readonly opts: FormServiceOptions = {}) {
    this.llm = opts.llm && !(opts.llm instanceof RuleBasedLlm) ? opts.llm : null;
  }

  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    const steps: FormStep[] = [];
    const step = async <T>(name: StepName, fn: () => Promise<T> | T, detail?: (r: T) => string | null): Promise<T> => {
      const t0 = performance.now();
      const r = await fn();
      steps.push({ name, status: 'ok', ms: Math.round(performance.now() - t0), detail: detail ? detail(r) : null });
      return r;
    };
    const t0 = performance.now();
    const scenario = req.scenario;
    const now = nowIn((this.opts.clock?.() ?? new Date()).toISOString(), safeZone(req.timeZoneId));
    const nowIso = now.toUTC().toISO()!;
    const tz = safeZone(req.timeZoneId);
    const issues: FormIssue[] = [];

    // 1. sanitize (+ clean the client's current values, injection check)
    const { transcript, current } = await step('sanitize', () => {
      const transcript = sanitizeUserText(req.transcript, MAX_TRANSCRIPT_CHARS);
      const inj = detectInjection(transcript);
      if (inj.flagged) {
        issues.push({ field: 'transcript', code: 'possible_prompt_injection', message: 'The transcript contains text that looks like instructions to the assistant; it was treated as plain data.' });
      }
      return { transcript, current: normalizeValues(scenario, req.current ?? {}, now).values };
    }, (r) => `chars=${r.transcript.length}`);

    // 2. extract
    let raw: FormExtraction = { values: {} };
    let engine: 'llm' | 'rules' = this.llm ? 'llm' : 'rules';
    let degraded = false;
    const te = performance.now();
    let extractStatus: FormStep['status'] = 'ok';
    let extractDetail: string | null = null;
    if (!transcript) {
      extractStatus = 'skipped';
      extractDetail = 'empty transcript';
    } else {
      let done = false;
      if (this.llm) {
        try {
          const r = await this.llm.extractForm(scenario, transcript, current, nowIso, tz);
          const g = ground(isRec(r?.values) ? r.values : {}, transcript);
          raw = { values: g.values, evidence: r?.evidence, hints: r?.hints };
          if (g.dropped) extractDetail = `llm; dropped ${g.dropped} ungrounded value(s)`;
          else extractDetail = 'llm';
          done = true;
        } catch (e) {
          degraded = true;
          engine = 'rules';
          extractStatus = 'failed';
          extractDetail = `llm failed (${e instanceof Error ? e.name : 'error'}); rules fallback used`;
          this.opts.logger?.warn({ err: e instanceof Error ? e.name : 'error' }, 'forms: llm extraction failed, using rules');
        }
      }
      if (!done) {
        try {
          raw = rulesExtract(scenario, transcript, current, now);
          extractDetail ??= 'rules';
        } catch {
          extractStatus = 'failed';
          extractDetail = 'rules extractor error';
        }
      }
    }
    steps.push({ name: 'extract', status: extractStatus, ms: Math.round(performance.now() - te), detail: extractDetail });

    // 3. normalize
    const normalized = await step('normalize', () => normalizeValues(scenario, raw.values, now), (r) => `fields=${Object.keys(r.values).length}`);
    issues.push(...normalized.issues);

    // 4. merge
    const { merged, patch, changed } = await step('merge', () => {
      const merged = mergeValues(scenario, current, normalized.values);
      return { merged, ...diffValues(scenario, current, merged) };
    }, (r) => `changed=${r.changed.length}`);

    // 5. validate
    const today = now.toFormat('yyyy-MM-dd');
    const { missing, valIssues, question } = await step('validate', () => {
      const valIssues = validateValues(scenario, merged, today);
      const missing = missingRequired(scenario, merged);
      return { valIssues, missing, question: nextQuestion(scenario, merged, missing, [...issues, ...valIssues]) };
    }, (r) => `issues=${r.valIssues.length} missing=${r.missing.length}`);
    issues.push(...valIssues);

    const provenance = buildProvenance({
      scenario, transcript: req.transcript, merged, before: current, changed, raw, engine, model: engine === 'llm' ? this.opts.model ?? null : null,
      turn: req.turn ?? 1, tz, now, currentProvenance: req.currentProvenance ?? null,
    });
    const evidence = evidenceFromProvenance(provenance);
    const ms = Math.round(performance.now() - t0);
    // never log transcript or values: lengths, counts and timings only
    this.opts.logger?.info({ scenario, transcriptChars: transcript.length, engine, degraded, ms, changed: changed.length, issues: issues.length, missing: missing.length, steps: steps.map((s) => `${s.name}:${s.status}:${s.ms}`) }, 'forms.extract');

    return {
      scenario, values: merged, patch, missingRequired: missing, issues, evidence, provenance, nextQuestion: question, steps,
      engine, model: engine === 'llm' ? this.opts.model ?? null : null, degraded,
    };
  }

}
