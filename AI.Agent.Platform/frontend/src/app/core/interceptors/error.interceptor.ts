import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { AuthService } from '../services/auth.service';
import { SKIP_ERROR_TOAST } from '../utils/http-context';
import { errorMessage, errorTitle } from '../utils/problem-details';

/** 401 → sign out and redirect to /login. Other errors → toast with ProblemDetails detail/title. */
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const toast = inject(ToastService);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse) {
        if (err.status === 401 && !req.url.includes('/api/auth/')) {
          if (auth.session()) {
            toast.warning('Your session has expired. Please sign in again.', 'Signed out');
          }
          auth.logout(true);
        } else if (!req.context.get(SKIP_ERROR_TOAST)) {
          toast.error(errorMessage(err), errorTitle(err));
        }
      }
      return throwError(() => err);
    }),
  );
};
