import { HttpErrorResponse } from '@angular/common/http';
import { AffectedAppointment, ApiProblem } from './models';

export interface UserFacingError {
  /** Safe to show to the user. Never contains raw backend output. */
  message: string;
  /** Stable code from the API (e.g. ACTION_PENDING), or a client-side code (NETWORK, TIMEOUT). */
  code: string;
  /** True when sending the same request again is reasonable. */
  retryable: boolean;
}

/** Converts any failure from an API call into a message the user can act on. */
export function toUserFacingError(err: unknown): UserFacingError {
  if (err instanceof Error && err.name === 'TimeoutError') {
    return { message: 'That took too long. Please try again.', code: 'TIMEOUT', retryable: true };
  }
  if (!(err instanceof HttpErrorResponse)) {
    return { message: 'Something went wrong. Please try again.', code: 'UNKNOWN', retryable: true };
  }

  const problem = (typeof err.error === 'object' && err.error !== null ? err.error : {}) as ApiProblem;
  const code = typeof problem.code === 'string' ? problem.code : `HTTP_${err.status}`;
  // The API builds `title` itself for expected failures, so it is safe to display.
  const title = typeof problem.title === 'string' && problem.code ? problem.title : undefined;

  switch (err.status) {
    case 0:
      return { message: 'Cannot reach the server. Check your connection and try again.', code: 'NETWORK', retryable: true };
    case 400:
      return { message: title ?? 'That message could not be sent. Please check it and try again.', code, retryable: false };
    case 401:
      return { message: 'Your session has expired. Please sign in again.', code: 'UNAUTHENTICATED', retryable: false };
    case 403:
      return { message: title ?? 'You are not allowed to do that.', code, retryable: false };
    case 404:
      return { message: title ?? 'We could not find that. Please start a new conversation.', code, retryable: false };
    case 409:
      return { message: title ?? 'That was already handled. Refreshing…', code, retryable: false };
    case 422:
      // BUSINESS_RULE: the API writes these messages for end users (limits reached, rule not met).
      return { message: title ?? 'That could not be done. Please check it and try again.', code, retryable: false };
    case 429:
      return { message: 'You are sending messages too quickly. Please wait a moment.', code: 'RATE_LIMITED', retryable: true };
    case 503:
      return { message: title ?? 'The assistant is unavailable right now. Please try again shortly.', code, retryable: true };
    default:
      return { message: 'Something went wrong on our side. Please try again.', code, retryable: err.status >= 500 };
  }
}

const MAX_AFFECTED = 50;
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * Reads the list of bookings a schedule change would strand, from a SCHEDULE_HAS_BOOKINGS response. The body is
 * validated item by item: anything that is not the expected shape is dropped, and the list is capped.
 */
export function affectedAppointments(err: unknown): AffectedAppointment[] {
  if (!(err instanceof HttpErrorResponse) || typeof err.error !== 'object' || err.error === null) {
    return [];
  }
  const raw = (err.error as ApiProblem).affectedAppointments;
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: AffectedAppointment[] = [];
  for (const item of raw) {
    if (result.length >= MAX_AFFECTED) {
      break;
    }
    const candidate = item as Partial<AffectedAppointment> | null;
    if (
      candidate !== null &&
      typeof candidate === 'object' &&
      typeof candidate.reference === 'string' &&
      candidate.reference.length > 0 &&
      candidate.reference.length <= 40 &&
      typeof candidate.start === 'string' &&
      LOCAL_DATE_TIME.test(candidate.start)
    ) {
      result.push({ reference: candidate.reference, start: candidate.start });
    }
  }
  return result;
}
