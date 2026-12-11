import { HttpErrorResponse } from '@angular/common/http';
import { ProblemDetails } from '../models';

function isProblem(value: unknown): value is ProblemDetails {
  return typeof value === 'object' && value !== null && ('title' in value || 'detail' in value);
}

/** Extracts a human readable message from an HTTP error (ProblemDetails `detail` → `title` → fallback). */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) {
      return 'Cannot reach the server. Check your connection and try again.';
    }
    let body: unknown = error.error;
    if (typeof body === 'string') {
      const raw = body;
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        return raw.trim() || error.statusText || fallback;
      }
    }
    if (isProblem(body)) {
      const validation = body.errors ? Object.values(body.errors).flat().join(' ') : '';
      return body.detail || validation || body.title || fallback;
    }
    return error.statusText || fallback;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export function errorTitle(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    const body: unknown = error.error;
    if (isProblem(body) && body.title && body.detail) {
      return body.title;
    }
    if (error.status >= 500) return 'Server error';
    if (error.status === 403) return 'Access denied';
    if (error.status === 404) return 'Not found';
    if (error.status === 409) return 'Conflict';
  }
  return 'Error';
}
