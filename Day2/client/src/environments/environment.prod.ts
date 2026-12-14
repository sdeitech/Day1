/** Production build (`npm start`): the backend serves this app, so the API is on the same origin. */
export const environment = {
  production: true,
  apiUrl: '/api/',
  validateDebounceMs: 350,
  maxAudioMb: 14,
};
