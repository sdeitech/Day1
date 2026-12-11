import { afterEach, describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { api, ApiError, getToken, setToken } from './api.js';
import { callsTo, mockServer } from './test-utils.jsx';

afterEach(() => vi.unstubAllGlobals());

describe('sign-in token', () => {
  it('is kept for the browser tab and can be cleared', () => {
    expect(getToken()).toBe('');
    setToken('demo-token-1');
    expect(getToken()).toBe('demo-token-1');
    setToken('');
    expect(getToken()).toBe('');
  });
});

describe('api()', () => {
  it('sends the token and a JSON body, and returns the answer', async () => {
    const calls = mockServer({ 'POST /api/x': { ok: 1 } });
    const out = await api('/api/x', { method: 'POST', body: { a: 1 }, token: 'demo-token-1' });
    expect(out).toEqual({ ok: 1 });
    const [c] = callsTo(calls, 'POST', '/api/x');
    expect(c.headers['x-session-token']).toBe('demo-token-1');
    expect(c.headers['content-type']).toBe('application/json');
    expect(c.body).toEqual({ a: 1 });
  });

  it('sends no token header when signed out, and reads the stored token by default', async () => {
    const calls = mockServer({ 'GET /api/x': {} });
    await api('/api/x', { token: '' });
    expect(calls[0].headers['x-session-token']).toBeUndefined();
    setToken('demo-token-2');
    await api('/api/x');
    expect(calls[1].headers['x-session-token']).toBe('demo-token-2');
  });

  it('turns a refusal into an ApiError with the server\'s code and message', async () => {
    mockServer({ 'POST /api/x': { __status: 409, error: 'OUT_OF_AREA', message: 'We do not deliver to that postcode.' } });
    await expect(api('/api/x', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 409, code: 'OUT_OF_AREA', message: 'We do not deliver to that postcode.' });
  });

  it('uses a friendly message when the server sends none', async () => {
    mockServer({ 'GET /api/x': { __status: 409 }, 'GET /api/y': { __status: 500 } });
    await expect(api('/api/x')).rejects.toMatchObject({ message: 'That could not be done right now.' });
    await expect(api('/api/y')).rejects.toMatchObject({ message: 'Something went wrong. Please try again.' });
  });

  it('reports an unreachable server as status 0', async () => {
    mockServer({ 'GET /api/x': new Error('offline') });
    const err = await api('/api/x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/Could not reach the server/);
  });
});
