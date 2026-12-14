/**
 * Development environment (`npm run dev:ui`).
 * Angular runs on http://localhost:4200 and proxies /api to the agent backend on :3000 (see proxy.conf.json).
 */
export const environment = {
  production: false,
  /** Base URL of the agent backend API (must end with "/"). */
  apiUrl: '/api/',
  /** How often the sidebar refreshes watches, approvals, memory and activity. */
  statePollMs: 10_000,
  /** How many chat messages are kept in the browser between visits. */
  maxStoredMessages: 200,
};
