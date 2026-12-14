import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from '../auth/auth.service';
import { apiBaseUrl } from '../config/app-config';

function isApiRequest(url: string): boolean {
  const base = apiBaseUrl();
  return base ? url.startsWith(base + '/api/') : url.startsWith('/api/');
}

function isPublicAuthCall(url: string): boolean {
  return /\/api\/auth\/(login|register)(\?|$)/.test(url);
}

/** Adds the bearer token and an X-Correlation-Id to every API request. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!isApiRequest(req.url)) return next(req);
  const headers: Record<string, string> = {
    'X-Correlation-Id': req.headers.get('X-Correlation-Id') ?? crypto.randomUUID(),
  };
  const token = inject(AuthService).token();
  if (token && !isPublicAuthCall(req.url)) headers['Authorization'] = `Bearer ${token}`;
  return next(req.clone({ setHeaders: headers }));
};
