import { defaultIsRetryable, withRetry } from '../../src/services/retry.js';

export const defaultRetryable = defaultIsRetryable;

export async function retryProbe(retries: number, err: Error): Promise<{ attempts: number }> {
  let attempts = 0;
  await withRetry(async () => { attempts += 1; throw err; }, { retries, sleep: async () => undefined }).catch(() => undefined);
  return { attempts };
}
