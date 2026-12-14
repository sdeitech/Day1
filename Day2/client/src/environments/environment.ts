/**
 * Development environment (`npm run dev:ui`).
 * Angular runs on http://localhost:4200 and proxies /api to the backend on :3001 (see proxy.conf.json).
 */
export const environment = {
  production: false,
  /** Base URL of the backend API (must end with "/"). */
  apiUrl: '/api/',
  /** Wait after a manual edit before re-checking the record. */
  validateDebounceMs: 350,
  /** Largest audio file accepted for upload. */
  maxAudioMb: 14,
};
