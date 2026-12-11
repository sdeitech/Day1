import { HttpContext, HttpContextToken } from '@angular/common/http';

/** When set, the global error interceptor does not show a toast (the caller handles the error inline). */
export const SKIP_ERROR_TOAST = new HttpContextToken<boolean>(() => false);

export function silentErrors(): HttpContext {
  return new HttpContext().set(SKIP_ERROR_TOAST, true);
}
