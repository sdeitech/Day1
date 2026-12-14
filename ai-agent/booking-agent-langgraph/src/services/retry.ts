import { isToolError } from './errors.js';

export interface RetryOptions {
  retries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Decides whether an error is worth retrying. Defaults to network/5xx/timeouts (ToolError.retryable). */
  isRetryable?: (e: unknown) => boolean;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (e: unknown, attempt: number) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function defaultIsRetryable(e: unknown): boolean {
  if (isToolError(e)) return e.retryable;
  if (e instanceof Error) {
    return /timeout|timed out|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|network|rate limit|overloaded|\b(429|500|502|503|504|529)\b/i.test(e.message);
  }
  return false;
}

/**
 * Retries an idempotent operation with exponential backoff. NEVER wrap state-changing calls
 * (prepare/execute/escalate) with this: only reads and LLM calls.
 */
export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 2;
  const base = opts.baseDelayMs ?? 200;
  const max = opts.maxDelayMs ?? 2000;
  const isRetryable = opts.isRetryable ?? defaultIsRetryable;
  const sleep = opts.sleep ?? defaultSleep;
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || !isRetryable(e)) throw e;
      attempt += 1;
      opts.onRetry?.(e, attempt);
      await sleep(Math.min(max, base * 2 ** (attempt - 1)));
    }
  }
}

export async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number, label = 'operation'): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await Promise.race([
      fn(ctrl.signal),
      new Promise<never>((_, reject) => {
        ctrl.signal.addEventListener('abort', () => reject(new Error(`${label} timed out after ${ms}ms`)));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
