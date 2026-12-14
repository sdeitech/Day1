import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { catchError, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';

/** Set on requests whose failures the caller handles quietly (e.g. background polling). */
export const SILENT_ERRORS = new HttpContextToken<boolean>(() => false);

/** Shows a toast with the backend's message when an API call fails. */
export const apiErrorInterceptor: HttpInterceptorFn = (req, next) => {
  const toastr = inject(ToastrService);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && req.url.startsWith(environment.apiUrl) && !req.context.get(SILENT_ERRORS)) {
        const message =
          err.status === 0
            ? "Can't reach the app. Is `npm start` still running in the Day2 folder?"
            : (err.error as { error?: string } | null)?.error ?? `Request failed (${err.status}).`;
        toastr.error(message);
      }
      return throwError(() => err);
    }),
  );
};
