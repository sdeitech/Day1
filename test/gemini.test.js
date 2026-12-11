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

test('auto-picks the newest stable flash model and sends key in a header', async () => {
  const fetch = fakeFetch([LIST, ok([{ text: 'hello' }])]);
  const client = new GeminiClient({ apiKey: 'k', model: '', fetchImpl: fetch });
  const content = await client.generate(req);
  assert.equal(content.parts[0].text, 'hello');
  assert.equal(client.model, 'gemini-3.1-flash');
  assert.match(fetch.calls[1].url, /models\/gemini-3\.1-flash:generateContent$/);
  assert.equal(fetch.calls[1].init.headers['x-goog-api-key'], 'k');
  assert.ok(!fetch.calls[1].url.includes('key='), 'key must not be in the URL');
  assert.ok(fetch.calls[1].init.signal, 'request must have a timeout signal');
});

test('retries 429 using the server retryDelay, then succeeds', async () => {
  const rateLimited = json(429, { error: { message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.01s' }] } });
  const fetch = fakeFetch([rateLimited, ok([{ text: 'after retry' }])]);
  const client = new GeminiClient({ apiKey: 'k', model: 'gemini-x-flash', fetchImpl: fetch });
  assert.equal((await client.generate(req)).parts[0].text, 'after retry');
  assert.equal(fetch.calls.length, 2);
});

test('falls back to the next model on 404 or zero quota', async () => {
  const fetch = fakeFetch([
    LIST,
    json(404, { error: { message: 'not found' } }),
    json(429, { error: { message: 'Quota exceeded, limit: 0' } }),
    ok([{ text: 'from lite' }]),
  ]);
  const client = new GeminiClient({ apiKey: 'k', model: '', fetchImpl: fetch });
  assert.equal((await client.generate(req)).parts[0].text, 'from lite');
  assert.equal(client.model, 'gemini-3.1-flash-lite');
});

test('network errors are retried, and an invalid key fails fast with a friendly message', async () => {
  const net = fakeFetch([new TypeError('fetch failed'), ok([{ text: 'recovered' }])]);
  assert.equal((await new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: net }).generate(req)).parts[0].text, 'recovered');

  const bad = fakeFetch([json(400, { error: { message: 'API key not valid. Please pass a valid API key.' } })]);
  await assert.rejects(new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: bad }).generate(req), /Invalid GEMINI_API_KEY/);
  assert.equal(bad.calls.length, 1, 'no retries on 400');
});

test('a blocked prompt returns empty parts instead of throwing', async () => {
  const fetch = fakeFetch([json(200, { promptFeedback: { blockReason: 'SAFETY' } })]);
  const content = await new GeminiClient({ apiKey: 'k', model: 'm', fetchImpl: fetch }).generate(req);
  assert.deepEqual(content.parts, []);
  assert.equal(content.blocked, 'SAFETY');
});
