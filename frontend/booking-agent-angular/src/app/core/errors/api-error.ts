import { HttpErrorResponse } from '@angular/common/http';
import { ProblemDetails, ProblemIssue } from '../models/api.models';

export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'rate-limit'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'validation'
  | 'conflict'
  | 'expired'
  | 'payment'
  | 'server'
  | 'unknown';

/** Normalised error thrown by the HTTP layer; `message` is always safe to show to the user. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly status: number,
    readonly code: string | null = null,
    readonly issues: ProblemIssue[] = [],
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function isProblem(body: unknown): body is ProblemDetails {
  return typeof body === 'object' && body !== null && ('status' in body || 'title' in body || 'code' in body);
}

export function mapHttpError(err: HttpErrorResponse): ApiError {
  const problem = isProblem(err.error) ? err.error : null;
  const code = problem?.code ?? null;
  const issues = problem?.issues ?? [];
  const detail = problem?.detail ?? problem?.title ?? null;

  switch (err.status) {
    case 0:
      return new ApiError(
        'We could not reach the server. Check your connection and try again.',
        'network',
        0,
        null,
        [],
        true,
      );
    case 400:
    case 422: {
      const msg = issues.length ? issues.map((i) => i.message).join(' ') : (detail ?? 'Some of the information provided is not valid.');
      return new ApiError(msg, 'validation', err.status, code ?? 'VALIDATION_FAILED', issues, false);
    }
    case 401:
      return new ApiError('Your session has expired. Please sign in again.', 'unauthorized', 401, code ?? 'UNAUTHORIZED');
    case 402:
      return new ApiError(detail ?? 'The payment could not be processed.', 'payment', 402, code ?? 'PAYMENT_FAILED');
    case 403:
      return new ApiError('You do not have permission to do that.', 'forbidden', 403, code ?? 'FORBIDDEN');
    case 404:
      return new ApiError(detail ?? 'We could not find what you were looking for.', 'not-found', 404, code ?? 'NOT_FOUND');
    case 409:
      return new ApiError(
        detail ?? 'That is no longer possible, for example the time slot was just taken. Please try again.',
        'conflict',
        409,
        code ?? 'CONFLICT',
        issues,
      );
    case 410:
      return new ApiError('This has expired. Please start the request again.', 'expired', 410, code ?? 'EXPIRED');
    case 429: {
      const retryAfter = err.headers?.get('Retry-After');
      const wait = retryAfter && /^\d+$/.test(retryAfter) ? ` Please wait about ${retryAfter} seconds and try again.` : ' Please wait a moment and try again.';
      return new ApiError(`You are sending requests too quickly.${wait}`, 'rate-limit', 429, code ?? 'RATE_LIMITED', [], true);
    }
    default:
      if (err.status >= 500) {
        return new ApiError('Something went wrong on our side. Please try again shortly.', 'server', err.status, code, [], true);
      }
      return new ApiError(detail ?? 'Something unexpected happened.', 'unknown', err.status, code);
  }
}

/** Converts anything thrown into an ApiError (timeouts, plain errors, already-mapped errors). */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof HttpErrorResponse) return mapHttpError(err);
  if (err instanceof Error && err.name === 'TimeoutError') {
    return new ApiError('The request took too long. Please try again.', 'timeout', 0, null, [], true);
  }
  return new ApiError('Something unexpected happened. Please try again.', 'unknown', 0, null, [], true);
}
