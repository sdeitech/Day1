import { vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ChatProvider } from './chat.jsx';
import { SessionProvider } from './session.jsx';

export const PEOPLE = [
  { label: 'Alex Morgan', token: 'demo-token-1' },
  { label: 'Sam Rivera', token: 'demo-token-2' },
];

// A stand-in for the server. `handlers` maps "METHOD /path" (query string ignored) to a body, or to a function
// of the recorded call that returns one. Return `{ __status: 409, error, message }` for a refusal, or an Error
// to make the network fail. Every request is recorded in `calls`.
export function mockServer(handlers = {}) {
  const calls = [];
  const all = {
    'GET /dev/info': { mode: 'local', model: null, limits: null, identities: PEOPLE },
    ...handlers,
  };
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET';
    const path = String(url).split('?')[0];
    const call = { url: String(url), path, method, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined };
    calls.push(call);
    const handler = all[`${method} ${path}`];
    if (handler === undefined) return { ok: false, status: 404, json: async () => ({}) };
    const out = typeof handler === 'function' ? handler(call, calls) : handler;
    if (out instanceof Error) throw out;
    if (out && out.__status) {
      const { __status, ...body } = out;
      return { ok: false, status: __status, json: async () => body };
    }
    return { ok: true, status: 200, json: async () => out };
  }));
  return calls;
}

export const callsTo = (calls, method, path) => calls.filter((c) => c.method === method && c.path === path);

// Everything a screen needs around it: a router, the sign-in state and the assistant's state.
export function renderApp(ui, { route = '/', token = '' } = {}) {
  if (token) sessionStorage.setItem('prj1.token', token);
  return render(
    <MemoryRouter initialEntries={[route]}>
      <SessionProvider>
        <ChatProvider>{ui}</ChatProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
}
