/** Development environment. `apiBaseUrl` points at the local Agent.API backend. */
export const environment = {
  production: false,
  apiBaseUrl: 'http://localhost:5080',
  /** Use SignalR streaming when available; REST is always used as fallback. */
  useSignalR: true,
};
