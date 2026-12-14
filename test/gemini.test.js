// Gemini client tests with a fake fetch — no network or real key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GeminiClient, GeminiError } from '../src/gemini.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (parts) => json(200, { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] });
const LIST = () => json(200, {
  models: [
    { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.1-flash', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-3.1-pro', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
  ],
});

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  };
  fn.calls = calls;
  return fn;
}

const req = { systemInstruction: 'sys', contents: [{ role: 'user', parts: [{ text: 'hi' }] }] };

test('requires an API key', () => {
  assert.throws(() => new GeminiClient({ apiKey: '' }), GeminiError);
});

test('auto-picks the newest stable flash model; key only in header; request has a timeout', async () => {
  const fetch = fakeFetch([LIST, ok([{ text: 'hello' }])]);
  const client = new GeminiClient({ apiKey: 'k', model: '', fetchImpl: fetch });
  assert.equal((await client.generate(req)).parts[0].text, 'hello');
  assert.equal(client.model, 'gemini-3.1-flash');
  assert.match(fetch.calls[1].url, /models\/gemini-3\.1-flash:generateContent$/);
  assert.equal(fetch.calls[1].init.headers['x-goog-api-key'], 'k');
  assert.ok(!fetch.calls[1].url.includes('key='));
  assert.ok(fetch.calls[1].init.signal);
});

test('retries a short 429 using retryDelay', async () => {
  const busy = json(429, { error: { message: 'busy', details: [{ retryDelay: '0.01s' }] } });
  const fetch = fakeFetch([busy, ok([{ text: 'after retry' }])]);
  assert.equal((await new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: fetch }).generate(req)).parts[0].text, 'after retry');
});

test('moves to the next model on 404, zero quota, or exhausted daily quota', async () => {
  const fetch = fakeFetch([
    LIST,
    json(404, { error: { message: 'not found' } }),
    json(429, { error: { message: 'Quota exceeded: requests per day, limit: 250', details: [{ retryDelay: '3600s' }] } }),
    ok([{ text: 'from lite' }]),
  ]);
  const client = new GeminiClient({ apiKey: 'k', model: '', fetchImpl: fetch });
  assert.equal((await client.generate(req)).parts[0].text, 'from lite');
  assert.equal(client.model, 'gemini-3.1-flash-lite');
});

test('network errors retry; bad key fails fast; raw Google errors are never exposed', async () => {
  const net = fakeFetch([new TypeError('fetch failed'), ok([{ text: 'recovered' }])]);
  assert.equal((await new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: net }).generate(req)).parts[0].text, 'recovered');

  const bad = fakeFetch([json(400, { error: { message: 'API key not valid. Please pass a valid API key.' } })]);
  await assert.rejects(new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: bad }).generate(req), /Invalid GEMINI_API_KEY/);
  assert.equal(bad.calls.length, 1);

  const logs = [];
  const odd = fakeFetch([json(400, { error: { message: 'Internal detail: project 1234 schema mismatch' } })]);
  await assert.rejects(
    new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: odd, log: (m) => logs.push(m) }).generate(req),
    (err) => err.message === 'The AI service could not process this request.' && !err.message.includes('1234'),
  );
  assert.match(logs.join(' '), /schema mismatch/); // details go to the server log only
});

test('respects the overall turn deadline', async () => {
  const fetch = fakeFetch([ok([{ text: 'never' }])]);
  await assert.rejects(new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: fetch }).generate({ ...req, deadline: Date.now() + 500 }), /took too long/);
  assert.equal(fetch.calls.length, 0);
});

test('a blocked prompt returns empty parts instead of throwing', async () => {
  const fetch = fakeFetch([json(200, { promptFeedback: { blockReason: 'SAFETY' } })]);
  const content = await new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: fetch }).generate(req);
  assert.deepEqual(content.parts, []);
  assert.equal(content.blocked, 'SAFETY');
});
