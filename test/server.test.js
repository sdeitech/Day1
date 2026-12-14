// HTTP server tests: real server process, temp data dir, fake key (no model call is made).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hotel-server-test-'));
let child;
let base;

before(async () => {
  child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, GEMINI_API_KEY: 'test-key', GEMINI_MODEL: 'test-model', HOST: '127.0.0.1', PORT: '0', DATA_DIR: dataDir, RATE_LIMIT_PER_MINUTE: '3', TRUST_PROXY: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
    child.stdout.on('data', (d) => {
      const m = /127\.0\.0\.1:(\d+)/.exec(String(d));
      if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); }
    });
    child.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
  });
});

after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const post = (p, body, headers = {}) => fetch(base + p, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('serves the UI with security headers', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Hotel &amp; Restaurant/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

test('health endpoint', async () => {
  assert.deepEqual(await (await fetch(base + '/api/health')).json(), { ok: true, model: 'test-model' });
});

test('rejects bad input, wrong content type, unknown routes and path traversal', async () => {
  assert.equal((await post('/api/reset', 'not json')).status, 400);
  assert.equal((await post('/api/reset', { session_id: 'a' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('/api/reset', { session_id: '../../etc/passwd' })).status, 400);
  assert.equal((await post('/api/reset', { session_id: ['victim'] })).status, 400);
  assert.equal((await post('/api/reset', '{"session_id":"a"}' + ' '.repeat(20_000))).status, 413);
  const nf = await fetch(base + '/nope');
  assert.equal(nf.status, 404);
  assert.deepEqual(await nf.json(), { error: 'Not found' });
});

test('emergency guardrail over HTTP, then a rate limit that spoofed X-Forwarded-For cannot bypass', async () => {
  const r1 = await post('/api/chat', { session_id: 'srv-test', message: 'someone collapsed in the lobby' });
  assert.equal(r1.status, 200);
  const body = await r1.json();
  assert.equal(body.blocked, true);
  assert.equal(body.agent, 'Safety Guardrail');

  assert.equal((await post('/api/chat', { session_id: 'srv-test', message: '' })).status, 400);
  assert.equal((await post('/api/chat', { session_id: 'srv-test', message: 'x'.repeat(2001) })).status, 400);
  const limited = await post('/api/chat', { session_id: 'srv-test', message: 'he collapsed' }, { 'x-forwarded-for': '6.6.6.6' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
});
