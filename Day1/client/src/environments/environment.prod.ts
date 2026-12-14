/** Production build (`npm start`): served by the agent backend itself, so the API is on the same origin. */
export const environment = {
  production: true,
  apiUrl: '/api/',
  statePollMs: 10_000,
  maxStoredMessages: 200,
};
