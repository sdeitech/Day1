import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { AuthService } from '../services/auth.service';
import { newCorrelationId } from '../utils/correlation-id';

function isApiRequest(url: string): boolean {
  const base = environment.apiBaseUrl.replace(/\/+$/, '');
  if (base) return url.startsWith(base);
  return url.startsWith('/api') || url.startsWith('/hubs');
}

/** Adds `Authorization: Bearer` and `X-Correlation-ID` to API requests. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiRequest(req.url)) {
    return next(req);
  }
  const token = inject(AuthService).token;
  const headers: Record<string, string> = {};
  if (!req.headers.has('X-Correlation-ID')) {
    headers['X-Correlation-ID'] = newCorrelationId();
  }
  if (token && !req.headers.has('Authorization')) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return next(req.clone({ setHeaders: headers }));
};
