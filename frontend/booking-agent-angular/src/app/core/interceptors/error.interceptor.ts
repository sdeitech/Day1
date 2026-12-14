import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { mapHttpError } from '../errors/api-error';

/** Maps HttpErrorResponse to a friendly ApiError; on 401 (outside login/register) signs out and redirects. */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse)) return throwError(() => err);
      const mapped = mapHttpError(err);
      const isCredentialCall = /\/api\/auth\/(login|register)(\?|$)/.test(req.url);
      if (err.status === 401 && !isCredentialCall) {
        auth.handleUnauthorized(router.url);
      } else if (err.status === 401 && isCredentialCall) {
        return throwError(
          () => Object.assign(mapped, { message: 'The email or password is incorrect.' }),
        );
      }
      return throwError(() => mapped);
    }),
  );
};
