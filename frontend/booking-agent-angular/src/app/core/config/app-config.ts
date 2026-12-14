import { environment } from '../../../environments/environment';

declare global {
  interface Window {
    __APP_CONFIG__?: { apiBaseUrl?: string; anonymous?: boolean };
  }
}

/** Resolved API base URL: runtime /config.js wins over the build-time environment. No trailing slash. */
export function apiBaseUrl(): string {
  const runtime = typeof window !== 'undefined' ? window.__APP_CONFIG__?.apiBaseUrl : undefined;
  return (runtime ?? environment.apiBaseUrl).replace(/\/+$/, '');
}

export function apiUrl(path: string): string {
  return `${apiBaseUrl()}${path}`;
}

/** Demo mode: no sign-in; the app obtains a token for the shared demo user from the API. */
export function anonymousMode(): boolean {
  return typeof window !== 'undefined' && window.__APP_CONFIG__?.anonymous === true;
}
