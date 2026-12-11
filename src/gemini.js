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

function versionOf(name) {
  const m = /^gemini-(\d+(?:\.\d+)?)-/.exec(name);
  return m ? Number(m[1]) : 0;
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

  /** Ordered candidate models: GEMINI_MODEL if set, else newest stable flash models first. */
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
        const json = await res.json();
        names = (json.models ?? [])
          .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
          .map((m) => m.name.replace(/^models\//, ''));
      } else if (res.status === 400 || res.status === 401 || res.status === 403) {
        throw new GeminiError(friendlyError(res.status, await res.text()), res.status);
      }
    } catch (err) {
      if (err instanceof GeminiError) throw err;
      this.log(`Could not list models (${err.message}); using defaults.`);
    }
    const stable = names.filter((n) => /^gemini-\d+(\.\d+)?-flash$/.test(n)).sort((a, b) => versionOf(b) - versionOf(a));
    const lite = names.filter((n) => /^gemini-\d+(\.\d+)?-flash-lite$/.test(n)).sort((a, b) => versionOf(b) - versionOf(a));
    this.candidates = [...new Set([...stable, ...lite, ...FALLBACK_MODELS])];
    return this.candidates;
  }

  /**
   * One generateContent call. Returns the model's raw `content` ({ role: 'model', parts }).
   * Retries 429/5xx with the server's retryDelay; moves to the next model on 404 or zero quota.
   */
  async generate({ systemInstruction, contents, tools = [] }) {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      ...(tools.length && { tools: [{ functionDeclarations: tools }] }),
    });
    const models = await this.candidateModels();
    const start = this.model && models.includes(this.model) ? models.indexOf(this.model) : 0;
    let lastError;

    for (const model of models.slice(start)) {
      for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
        let res;
        try {
          res = await this.fetch(`${BASE}/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
            body,
            signal: AbortSignal.timeout(config.requestTimeoutMs),
          });
        } catch (err) {
          // Network failure or timeout: retry with backoff, then give up with a clear error.
          const why = err.name === 'TimeoutError' ? `timed out after ${config.requestTimeoutMs / 1000}s` : err.message;
          lastError = new GeminiError(`Could not reach Gemini (${why}). Please try again.`, 504);
          if (attempt === config.maxRetries) throw lastError;
          this.log(`Gemini request failed (${why}); retrying…`);
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        if (res.ok) {
          this.model = model;
          const json = await res.json();
          const candidate = json.candidates?.[0];
          if (!candidate) {
            const reason = json.promptFeedback?.blockReason;
            return { role: 'model', parts: [], blocked: reason || 'NO_CANDIDATE' };
          }
          return { role: 'model', parts: candidate.content?.parts ?? [], finishReason: candidate.finishReason };
        }
        const text = await res.text();
        lastError = new GeminiError(friendlyError(res.status, text), res.status);
        const zeroQuota = res.status === 429 && /limit:\s*0\b/.test(text);
        if (res.status === 404 || zeroQuota) {
          this.log(`Model ${model} unavailable (${res.status}); trying next model.`);
          break; // next model
        }
        const retryable = res.status === 429 || res.status >= 500;
        const wait = retryDelayMs(text) ?? 1000 * 2 ** attempt;
        if (!retryable || attempt === config.maxRetries || wait > config.maxRetryWaitMs) throw lastError;
        this.log(`Gemini ${res.status} on ${model}; retrying in ${Math.round(wait / 1000)}s…`);
        await sleep(wait);
      }
    }
    throw lastError ?? new GeminiError('No Gemini model available for this key.', 503);
  }
}

function friendlyError(status, body) {
  let msg = '';
  try { msg = JSON.parse(body).error?.message ?? ''; } catch { msg = body.slice(0, 200); }
  if (status === 400 && /api key/i.test(msg)) return 'Invalid GEMINI_API_KEY. Create a free key at https://aistudio.google.com/apikey';
  if (status === 401 || status === 403) return `Gemini rejected the API key (${status}): ${msg}`;
  if (status === 429) return 'Gemini free-tier rate limit reached. Please wait a minute and try again.';
  return `Gemini API error ${status}: ${msg}`;
}
