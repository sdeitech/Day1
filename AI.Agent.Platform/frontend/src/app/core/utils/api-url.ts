import { environment } from '../../../environments/environment';

/** Builds an absolute API URL from a path such as `/api/agents`. */
export function apiUrl(path: string): string {
  const base = environment.apiBaseUrl.replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Encodes a single path segment. */
export function seg(value: string | number): string {
  return encodeURIComponent(String(value));
}
