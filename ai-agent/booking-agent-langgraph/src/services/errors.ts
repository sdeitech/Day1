export interface ToolIssue {
  code: string;
  field?: string | null;
  message: string;
}

export type ToolErrorCode =
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'UNAUTHORIZED'
  | 'CONFLICT'
  | 'DUPLICATE'
  | 'UNAVAILABLE'
  | 'NOT_CONFIRMED'
  | 'PAYMENT_FAILED'
  | 'EXPIRED'
  | 'RATE_LIMITED'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'SERVER_ERROR'
  | 'INVALID_RESPONSE'
  | 'UNKNOWN';

/** Typed failure of a backend call (problem+json is mapped onto this). */
export class ToolError extends Error {
  readonly code: ToolErrorCode | string;
  readonly status: number;
  readonly issues: ToolIssue[];
  readonly retryable: boolean;

  constructor(opts: { code: ToolErrorCode | string; message: string; status?: number; issues?: ToolIssue[]; retryable?: boolean }) {
    super(opts.message);
    this.name = 'ToolError';
    this.code = opts.code;
    this.status = opts.status ?? 0;
    this.issues = opts.issues ?? [];
    this.retryable = opts.retryable ?? ['TIMEOUT', 'NETWORK', 'SERVER_ERROR', 'RATE_LIMITED'].includes(String(opts.code));
  }
}

export function isToolError(e: unknown): e is ToolError {
  return e instanceof ToolError;
}

export function toToolError(e: unknown): ToolError {
  if (e instanceof ToolError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  return new ToolError({ code: 'UNKNOWN', message: msg, retryable: false });
}
