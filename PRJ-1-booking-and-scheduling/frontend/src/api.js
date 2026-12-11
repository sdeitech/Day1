// One place that talks to the backend. The demo sign-in token lives in sessionStorage and goes out as a header.
const KEY = 'prj1.token';

export const getToken = () => sessionStorage.getItem(KEY) || '';
export const setToken = (token) => (token ? sessionStorage.setItem(KEY, token) : sessionStorage.removeItem(KEY));

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const FRIENDLY = {
  0: 'Could not reach the server. Check that it is running, then try again.',
  400: 'Some details are missing or not valid.',
  401: 'Please sign in first.',
  404: 'That could not be found.',
  409: 'That could not be done right now.',
  429: 'Too many requests. Please wait a moment.',
};

export async function api(path, { method = 'GET', body, token = getToken() } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers['x-session-token'] = token;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'network', FRIENDLY[0]);
  }
  let data = null;
  try { data = await res.json(); } catch { /* an empty or non-JSON body */ }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? FRIENDLY[res.status] ?? 'Something went wrong. Please try again.');
  return data;
}
