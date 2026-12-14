// Minimal Google Gemini REST client (free-tier friendly). Uses global fetch — no SDK needed.
import { config } from './config.js';

const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

export class GeminiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function retryDelayMs(body) {
  const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

const versionOf = (name) => Number(/^gemini-(\d+(?:\.\d+)?)-/.exec(name)?.[1] ?? 0);

/** Client-safe message (raw Google errors are only logged, never returned to users). */
function publicError(status, body) {
  let raw = '';
  try { raw = JSON.parse(body).error?.message ?? ''; } catch { raw = String(body).slice(0, 200); }
  if (status === 400 && /api key/i.test(raw)) return { message: 'Invalid GEMINI_API_KEY. Create a free key at https://aistudio.google.com/apikey', raw };
  if (status === 401 || status === 403) return { message: 'The AI service rejected the API key. Check GEMINI_API_KEY.', raw };
  if (status === 429) return { message: 'The AI service is busy (free-tier rate limit). Please wait a minute and try again.', raw };
  if (status >= 500) return { message: 'The AI service is temporarily unavailable. Please try again shortly.', raw };
  return { message: 'The AI service could not process this request.', raw };
}

export class GeminiClient {
  constructor({ apiKey = config.geminiApiKey, model = config.geminiModel, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
    if (!apiKey) throw new GeminiError('GEMINI_API_KEY is not set. Copy .env.example to .env and add a free key from https://aistudio.google.com/apikey', 401);
    this.apiKey = apiKey;
    this.fixedModel = model || null;
    this.fetch = fetchImpl;
    this.log = log;
    this.candidates = null;
    this.model = model || null;
  }

  /** Ordered candidate models: GEMINI_MODEL if set, else newest stable flash, then flash-lite, then defaults. */
  async candidateModels() {
    if (this.fixedModel) return [this.fixedModel];
    if (this.candidates) return this.candidates;
    let names = [];
    try {
      const res = await this.fetch(`${BASE}/models?pageSize=1000`, {
        headers: { 'x-goog-api-key': this.apiKey },
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });
      if (res.ok) {
        names = ((await res.json()).models ?? [])
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m) => m.name.replace(/^models\//, ''));
      } else if ([400, 401, 403].includes(res.status)) {
        const { message, raw } = publicError(res.status, await res.text());
        this.log(`List models failed ${res.status}: ${raw}`);
        throw new GeminiError(message, res.status);
      }
    } catch (err) {
      if (err instanceof GeminiError) throw err;
      this.log(`Could not list models (${err.message}); using defaults.`);
    }
    const byVersion = (re) => names.filter((n) => re.test(n)).sort((a, b) => versionOf(b) - versionOf(a));
    this.candidates = [...new Set([...byVersion(/^gemini-\d+(\.\d+)?-flash$/), ...byVersion(/^gemini-\d+(\.\d+)?-flash-lite$/), ...FALLBACK_MODELS])];
    return this.candidates;
  }

  /**
   * One generateContent call → the model's raw `content` ({ role: 'model', parts }).
   * - 429/5xx/network errors: retried with the server's retryDelay (or backoff).
   * - 404, zero quota, or a long (daily) quota wait: moves on to the next model.
   * - `deadline` (epoch ms) caps the total time, including retries.
   */
  async generate({ systemInstruction, contents, tools = [], deadline = Date.now() + config.turnTimeoutMs }) {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      ...(tools.length && { tools: [{ functionDeclarations: tools }] }),
    });
    const models = await this.candidateModels();
    const start = this.model && models.includes(this.model) ? models.indexOf(this.model) : 0;
    const timeLeft = () => deadline - Date.now();
    const timedOut = () => new GeminiError('The AI service took too long to respond. Please try again.', 504);
    let lastError;

    for (const model of models.slice(start)) {
      for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
        if (timeLeft() < 1000) throw timedOut();
        let res;
        try {
          res = await this.fetch(`${BASE}/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
            body,
            signal: AbortSignal.timeout(Math.min(config.requestTimeoutMs, timeLeft())),
          });
        } catch (err) {
          const why = err.name === 'TimeoutError' ? 'timed out' : err.message;
          this.log(`Gemini request failed on ${model} (${why}).`);
          lastError = err.name === 'TimeoutError' ? timedOut() : new GeminiError('Could not reach the AI service. Please try again.', 503);
          const wait = 1000 * 2 ** attempt;
          if (attempt === config.maxRetries || wait >= timeLeft()) throw lastError;
          await sleep(wait);
          continue;
        }

        if (res.ok) {
          this.model = model;
          const json = await res.json();
          const candidate = json.candidates?.[0];
          if (!candidate) return { role: 'model', parts: [], blocked: json.promptFeedback?.blockReason || 'NO_CANDIDATE' };
          return { role: 'model', parts: candidate.content?.parts ?? [], finishReason: candidate.finishReason };
        }

        const text = await res.text();
        const { message, raw } = publicError(res.status, text);
        this.log(`Gemini ${res.status} on ${model}: ${raw}`);
        lastError = new GeminiError(message, res.status);
        const wait = retryDelayMs(text) ?? 1000 * 2 ** attempt;
        const quotaGone = res.status === 429 && (/limit:\s*0\b/.test(text) || wait > config.maxRetryWaitMs || /per\s*day|daily/i.test(raw));
        if (res.status === 404 || quotaGone) break; // try the next model (each has its own quota)
        const retryable = res.status === 429 || res.status >= 500;
        if (!retryable || attempt === config.maxRetries || wait >= timeLeft()) throw lastError;
        await sleep(wait);
      }
    }
    throw lastError ?? new GeminiError('No AI model is available for this API key.', 503);
  }
}
