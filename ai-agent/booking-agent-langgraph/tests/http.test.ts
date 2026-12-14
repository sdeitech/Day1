import { afterEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import { Writable } from 'node:stream';
import { buildApp } from '../src/app.js';
import { createAgent } from '../src/graphs/agent.js';
import { HttpBackendClient } from '../src/services/backendClient.js';
import { createLogger } from '../src/logger.js';
import { loadConfig } from '../src/config.js';
import { FakeLlm } from '../src/services/fakeLlm.js';
import { FakeBackend } from './helpers/fakeBackend.js';

const KEY = 'test-agent-key-123';
const TOKEN = 'jwt-super-secret-value';

const open: { close: () => Promise<unknown> }[] = [];
afterEach(async () => { while (open.length) await open.pop()!.close(); });

async function makeApp() {
  const backend = new FakeBackend();
  const agent = createAgent({
    llm: new FakeLlm([{ when: /dentist/i, intent: 'BOOK_CLINIC_APPOINTMENT', entities: { specialty: 'dentist' } }]),
    backendFactory: () => backend,
    clock: () => new Date('2026-12-11T10:00:00Z'),
    toolRuntime: { retry: { sleep: async () => undefined } },
  });
  const app = buildApp({ agent, agentApiKey: KEY, logger: pino({ level: 'silent' }) });
  await app.listen({ port: 0, host: '127.0.0.1' });
  open.push(app);
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  const inject = async (o: { method: string; url: string; headers?: Record<string, string>; payload?: unknown }) => {
    const res = await fetch(base + o.url, {
      method: o.method,
      headers: { 'content-type': 'application/json', ...(o.headers ?? {}) },
      body: o.payload === undefined ? undefined : JSON.stringify(o.payload),
    });
    const text = await res.text();
    return { statusCode: res.status, json: () => JSON.parse(text) as any };
  };
  return { app: { inject }, backend };
}

const body = (extra: Record<string, unknown> = {}) => ({
  sessionId: 'sess-1', message: 'I need a dentist', accessToken: TOKEN, timeZoneId: 'UTC',
  profile: { fullName: 'Dana Demo', phone: null, defaultAddress: null, defaultPostalCode: null },
  idleExpired: false, history: null, confirmation: null, selectionId: null, ...extra,
});

describe('POST /v1/chat', () => {
  it('GET /health is 200', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });

  it('requires the X-Agent-Key header', async () => {
    const { app } = await makeApp();
    expect((await app.inject({ method: 'POST', url: '/v1/chat', payload: body() })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/chat', headers: { 'x-agent-key': 'wrong' }, payload: body() })).statusCode).toBe(401);
  });

  it('validates the body', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/v1/chat', headers: { 'x-agent-key': KEY }, payload: { message: 'hi' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('invalid_request');
  });

  it('returns {reply, ui?} per the contract and accepts the nulls the .NET API sends', async () => {
    const { app } = await makeApp();
    const res = await app.inject({ method: 'POST', url: '/v1/chat', headers: { 'x-agent-key': KEY }, payload: body() });
    expect(res.statusCode).toBe(200);
    const json = res.json() as { reply: string; ui?: unknown };
    expect(Object.keys(json)).toEqual(['reply']);
    expect(json.reply).toMatch(/which date/i);
  });

  it('serves a full confirmation round trip through HTTP with the exact UiPayload shapes', async () => {
    const { app, backend } = await makeApp();
    const post = async (payload: Record<string, unknown>) =>
      (await app.inject({ method: 'POST', url: '/v1/chat', headers: { 'x-agent-key': KEY }, payload })).json() as { reply: string; ui?: Record<string, unknown> };
    await post(body());
    // supply date by explicit ISO so no model rule is needed
    const r3 = await post(body({ message: '2026-12-12' }));
    const r4 = await post(body({ message: 'any time' }));
    const opts = (r4.ui ?? r3.ui) as { type: string; kind: string; title: string; selectable: boolean; items: { id: string; title: string }[] };
    expect(opts).toMatchObject({ type: 'options', kind: 'APPOINTMENT_SLOTS', selectable: true });
    expect(Object.keys(opts).sort()).toEqual(['items', 'kind', 'selectable', 'title', 'type']);

    const conf = await post(body({ message: null, selectionId: opts.items[0]!.id }));
    const ui = conf.ui as { type: string; actionId: string; kind: string; summary: string; details: unknown; expiresAtUtc: string };
    expect(Object.keys(ui).sort()).toEqual(['actionId', 'details', 'expiresAtUtc', 'kind', 'summary', 'type']);
    backend.confirm(ui.actionId);
    const done = await post(body({ message: null, confirmation: { actionId: ui.actionId, approved: true } }));
    expect(done.ui).toMatchObject({ type: 'result', kind: 'APPOINTMENT' });
    expect(Object.keys(done.ui!).sort()).toEqual(['details', 'kind', 'message', 'reference', 'type']);
  });
});

describe('logging and config', () => {
  it('redacts tokens and personal data from log lines', () => {
    const lines: string[] = [];
    const sink = new Writable({ write(chunk, _e, cb) { lines.push(String(chunk)); cb(); } });
    const log = createLogger('info', sink);
    log.info({ accessToken: TOKEN, headers: { authorization: `Bearer ${TOKEN}` }, profile: { phone: '+15551234567' }, req: { headers: { authorization: 'Bearer x' } } }, 'x');
    const out = lines.join('');
    expect(out).not.toContain(TOKEN);
    expect(out).not.toContain('+15551234567');
    expect(out).toContain('[redacted]');
  });

  it('requires AGENT_API_KEY and applies defaults', () => {
    expect(() => loadConfig({})).toThrow(/AGENT_API_KEY/);
    const c = loadConfig({ AGENT_API_KEY: 'abcdefgh' });
    expect(c).toMatchObject({ port: 4000, backendUrl: 'http://localhost:5080', llmProvider: 'anthropic' });
  });
});

describe('HttpBackendClient', () => {
  const mk = (handler: (url: URL, init: RequestInit) => Response | Promise<Response>, timeoutMs = 50) =>
    new HttpBackendClient(
      { baseUrl: 'http://backend.test/', timeoutMs, fetchImpl: (async (u: URL | string, init?: RequestInit) => handler(new URL(u), init ?? {})) as typeof fetch },
      { accessToken: TOKEN, sessionId: 'sess-9' },
    );
  const json = (data: unknown, status = 200, type = 'application/json') => new Response(JSON.stringify(data), { status, headers: { 'content-type': type } });

  it('forwards the bearer token and session id and builds the documented URLs', async () => {
    let seen: { url: URL; init: RequestInit } | undefined;
    const c = mk((url, init) => { seen = { url, init }; return json([]); });
    await c.searchDoctors({ specialty: 'dentist', name: 'lee' });
    expect(seen!.url.toString()).toBe('http://backend.test/api/catalog/doctors?specialty=dentist&name=lee');
    const h = seen!.init.headers as Record<string, string>;
    expect(h.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(h['X-Session-Id']).toBe('sess-9');
  });

  it('posts availability searches and execute with an idempotency key', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const c = mk((url, init) => {
      calls.push({ url: url.pathname, init });
      return url.pathname.includes('execute') ? json({ kind: 'APPOINTMENT', reference: 'APT-1', message: 'ok' }) : json({ slots: [], date: '2026-12-12' });
    });
    await c.searchClinicSlots({ domain: 'CLINIC', specialty: 'dentist', date: '2026-12-12' });
    const res = await c.executeAction('abc');
    expect(res.reference).toBe('APT-1');
    expect(calls[0]!.url).toBe('/api/availability/search');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ domain: 'CLINIC', specialty: 'dentist', date: '2026-12-12' });
    expect(calls[1]!.url).toBe('/api/tools/execute/abc');
    expect((calls[1]!.init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
  });

  it('maps problem+json to ToolError with code and issues', async () => {
    const c = mk(() => json({ status: 400, title: 'Validation failed', detail: 'Bad.', code: 'VALIDATION_FAILED', issues: [{ code: 'OUT_OF_STOCK', field: 'items[0]', message: 'Only 2 left.' }] }, 400, 'application/problem+json'));
    const err = await c.quoteOrder({ kind: 'Product', items: [], fulfillment: 'Pickup', paymentMethod: 'Online' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ name: 'ToolError', code: 'VALIDATION_FAILED', status: 400, retryable: false, issues: [{ code: 'OUT_OF_STOCK', field: 'items[0]', message: 'Only 2 left.' }] });
  });

  it.each([[409, 'NOT_CONFIRMED'], [402, 'PAYMENT_FAILED'], [410, 'EXPIRED'], [404, 'NOT_FOUND'], [401, 'UNAUTHORIZED']])('status %i keeps code %s', async (status, code) => {
    const c = mk(() => json({ status, code, title: 't' }, status, 'application/problem+json'));
    await expect(c.executeAction('x')).rejects.toMatchObject({ code, status, retryable: false });
  });

  it('derives codes from status when the body is not problem+json, and marks 5xx/429 retryable', async () => {
    await expect(mk(() => new Response('boom', { status: 503 })).listOrders()).rejects.toMatchObject({ code: 'SERVER_ERROR', retryable: true });
    await expect(mk(() => new Response('', { status: 429 })).listOrders()).rejects.toMatchObject({ code: 'RATE_LIMITED', retryable: true });
  });

  it('times out with TIMEOUT and reports unreachable hosts as NETWORK', async () => {
    const slow = mk((_u, init) => new Promise<Response>((_res, rej) => { (init.signal as AbortSignal).addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); }), 30);
    await expect(slow.listOrders()).rejects.toMatchObject({ code: 'TIMEOUT', retryable: true });
    const down = mk(() => { throw new TypeError('fetch failed'); });
    await expect(down.listOrders()).rejects.toMatchObject({ code: 'NETWORK', retryable: true });
  });

  it('validates responses it depends on', async () => {
    const c = mk(() => json({ unexpected: true }));
    await expect(c.executeAction('x')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    await expect(mk(() => json([{ id: 1 }])).listOrders()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('never exposes the token when serialised or inspected', () => {
    const c = mk(() => json([]));
    expect(JSON.stringify(c)).not.toContain(TOKEN);
    expect(JSON.stringify(Object.entries(c))).not.toContain(TOKEN);
  });
});
