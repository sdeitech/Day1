import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { world } from './helpers.js';

let server, base, w;
const T1 = { 'x-session-token': 'demo-token-1' };
const T2 = { 'x-session-token': 'demo-token-2' };
const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const get = (path, headers = {}) => fetch(base + path, { headers });

before(async () => {
  w = world();
  const app = createApp({ agent: w.agent, sessions: w.sessions, audit: w.audit, stores: w.stores, config: w.config, now: w.now });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('health', async () => assert.deepEqual(await (await get('/health')).json(), { ok: true }));

test('without a token the clinic asks the person to sign in', async () => {
  const r = await (await post('/chat', { message: 'I need a check-up tomorrow', page: 'clinic' })).json();
  assert.equal(r.status, 'signin');
});

test('chat, confirm, done: a booking over HTTP, and who can see the session', async () => {
  const first = await (await post('/chat', { message: 'Can I see someone Thursday morning for a check-up?', page: 'clinic' }, T1)).json();
  assert.equal(first.status, 'reply');
  assert.match(first.reply, /Which one would you like/);
  const chat = await (await post('/chat', { sessionId: first.sessionId, message: 'the first one' }, T1)).json();
  assert.equal(chat.status, 'confirm');
  assert.ok(chat.sessionId && chat.pendingConfirmation.summary);

  const view = await get(`/sessions/${chat.sessionId}`, T1);
  assert.equal(view.status, 200);
  assert.equal((await view.json()).pendingConfirmation.summary, chat.pendingConfirmation.summary);

  const done = await (await post(`/chat/${chat.sessionId}/confirm`, { approve: true }, T1)).json();
  assert.equal(done.status, 'done');
  assert.equal(w.stores.clinic.listFor('pat_demo1').length, 1);

  // Another person, no token, and an id that does not exist all get the same answer.
  const other = await get(`/sessions/${chat.sessionId}`, T2);
  const anon = await get(`/sessions/${chat.sessionId}`);
  const missing = await get('/sessions/00000000-0000-4000-8000-000000000000', T1);
  for (const res of [other, anon, missing]) assert.equal(res.status, 404);
  assert.deepEqual(await other.json(), await missing.json());

  const audit = await (await get(`/sessions/${chat.sessionId}/audit`, T1)).json();
  assert.ok(audit.rows.length > 5);
  assert.doesNotMatch(JSON.stringify(audit), /Thursday morning/);
});

test("someone else's token cannot confirm or continue the session", async () => {
  const first = await (await post('/chat', { message: 'Can I see someone Thursday morning for a check-up?', page: 'clinic' }, T1)).json();
  const chat = await (await post('/chat', { sessionId: first.sessionId, message: 'the first one' }, T1)).json();
  assert.equal((await post(`/chat/${chat.sessionId}/confirm`, { approve: true }, T2)).status, 404);
  assert.equal((await post('/chat', { sessionId: chat.sessionId, message: 'yes' }, T2)).status, 404);
  assert.equal(w.stores.clinic.listFor('pat_demo2').length, 0);
});

test('confirming when nothing is pending is a conflict', async () => {
  const chat = await (await post('/chat', { message: 'weather today?', page: 'other' }, T1)).json();
  assert.equal((await post(`/chat/${chat.sessionId}/confirm`, { approve: true }, T1)).status, 409);
});

test('bad requests are refused cleanly', async () => {
  assert.equal((await post('/chat', { message: '' }, T1)).status, 400);
  assert.equal((await post('/chat', { message: 'hi', patientId: 'pat_demo2' }, T1)).status, 400, 'extra keys are refused');
  assert.equal((await post('/chat', { message: 'x'.repeat(1001) }, T1)).status, 400);
  assert.equal((await post('/chat', '{not json', T1)).status, 400);
  assert.equal((await post('/chat', { message: 'x'.repeat(30_000) }, T1)).status, 400, 'oversized body');
  const bad = await post('/chat', { message: '' }, T1);
  assert.deepEqual(await bad.json(), { error: 'bad_request' });
});

test('the payment stand-in only knows real payment refs', async () => {
  assert.equal((await post('/dev/pay', { paymentRef: 'pay_nope' })).status, 404);
});

test('the payment stand-in is not mounted in production', async () => {
  const app = createApp({ agent: w.agent, sessions: w.sessions, audit: w.audit, stores: w.stores, allowDevRoutes: false });
  const s = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
  try {
    const res = await fetch(`http://127.0.0.1:${s.address().port}/dev/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"paymentRef":"pay_1"}' });
    assert.equal(res.status, 404);
  } finally { s.close(); }
});
