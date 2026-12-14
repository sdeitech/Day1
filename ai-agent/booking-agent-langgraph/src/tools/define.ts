import { z } from 'zod';
import { ToolError, toToolError } from '../services/errors.js';
import { withRetry, type RetryOptions } from '../services/retry.js';

export interface Tool<I, O> {
  readonly name: string;
  readonly description: string;
  readonly kind: 'read' | 'write';
  readonly inputSchema: z.ZodType<I>;
  run(input: I): Promise<O>;
}

export interface ToolRuntime {
  retry?: RetryOptions;
}

function parseInput<I>(name: string, schema: z.ZodType<I>, input: unknown): I {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new ToolError({
      code: 'VALIDATION_FAILED',
      message: `Invalid arguments for ${name}.`,
      issues: r.error.issues.map((i) => ({ code: 'INVALID', field: i.path.join('.'), message: i.message })),
      retryable: false,
    });
  }
  return r.data;
}

/** Idempotent GET-style tool: validated input, retried on network/5xx/timeouts. */
export function readTool<I, O>(
  rt: ToolRuntime,
  name: string,
  description: string,
  inputSchema: z.ZodType<I>,
  fn: (input: I) => Promise<O>,
): Tool<I, O> {
  return {
    name,
    description,
    kind: 'read',
    inputSchema,
    async run(input: I) {
      const parsed = parseInput(name, inputSchema, input);
      try {
        return await withRetry(() => fn(parsed), { retries: 2, ...rt.retry });
      } catch (e) {
        throw toToolError(e);
      }
    },
  };
}

/** State-changing tool: validated input, NEVER retried automatically. */
export function writeTool<I, O>(
  name: string,
  description: string,
  inputSchema: z.ZodType<I>,
  fn: (input: I) => Promise<O>,
): Tool<I, O> {
  return {
    name,
    description,
    kind: 'write',
    inputSchema,
    async run(input: I) {
      const parsed = parseInput(name, inputSchema, input);
      try {
        return await fn(parsed);
      } catch (e) {
        throw toToolError(e);
      }
    },
  };
}
