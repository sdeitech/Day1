// HTTP server: web chat UI + JSON API. Zero dependencies.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { config, ROOT_DIR } from './src/config.js';
import { BookingAssistant } from './src/assistant.js';
import { isValidSessionId } from './src/sessions.js';

let assistant;
try {
  assistant = new BookingAssistant({ log: (m) => console.log(`[gemini] ${m}`) });
} catch (err) {
  console.error(`❌ ${err.message}`);
  process.exit(1);
}

const INDEX_HTML = fs.readFileSync(path.join(ROOT_DIR, 'public', 'index.html'), 'utf8');

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, body, type = 'application/json', extra = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', ...extra });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

async function readJson(req, limit = 16_384) {
  // Requiring JSON blocks simple cross-site form/text POSTs (they can't set this header without CORS preflight).
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Content-Type must be application/json');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new HttpError(400, 'Body must be a JSON object');
  }
}

// ── Per-IP fixed-window rate limit: protects the (free-tier) Gemini quota from abuse ──
const hits = new Map();
function clientIp(req) {
  if (config.trustProxy) {
    // The RIGHTMOST entry is added by our own proxy; entries to its left are client-controlled.
    const chain = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (chain.length) return chain.at(-1);
  }
  return req.socket.remoteAddress || 'unknown';
}
function rateLimited(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now >= entry.reset) {
    hits.set(ip, { count: 1, reset: now + 60_000 });
    return 0;
  }
  entry.count += 1;
  return entry.count > config.rateLimitPerMinute ? Math.ceil((entry.reset - now) / 1000) : 0;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, e] of hits) if (now >= e.reset) hits.delete(ip);
}, 60_000).unref();

/** Map errors to safe client responses: never leak internal messages or stack traces. */
function errorResponse(err) {
  if (err instanceof HttpError) return [err.status, err.message];
  if (err.name === 'GeminiError') return [err.status === 429 ? 429 : 502, err.message]; // GeminiError messages are client-safe
  return [500, 'Internal server error. Please try again.'];
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/') return send(res, 200, INDEX_HTML, 'text/html');
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, model: assistant.model });

    if (req.method === 'POST' && url.pathname === '/api/chat') {
      const retryAfter = rateLimited(req);
      if (retryAfter) return send(res, 429, { error: `Too many messages. Please wait ${retryAfter}s.` }, 'application/json', { 'retry-after': String(retryAfter) });
      const { session_id: sessionId, message } = await readJson(req);
      if (!isValidSessionId(sessionId)) throw new HttpError(400, 'session_id must be 1-64 letters, digits, - or _');
      if (typeof message !== 'string' || !message.trim()) throw new HttpError(400, 'message is required');
      if (message.length > 2000) throw new HttpError(400, 'message is too long (max 2000 characters)');
      const events = [];
      const result = await assistant.chat(sessionId, message, {
        onEvent: (e) => {
          if (e.type === 'tool') events.push({ type: 'tool', name: e.name, ok: e.ok });
          if (e.type === 'handoff') events.push({ type: 'handoff', from: e.from, to: e.to });
          if (e.type === 'error') console.error(`[tool ${e.tool}]`, e.error);
          if (e.type === 'degraded') console.error('[degraded] model failed after a booking was saved:', e.error?.message);
          if (config.debug && e.type === 'tool') console.log('[tool]', e.name, JSON.stringify(e.args), '→', e.ok ? 'ok' : e.response.error);
        },
      });
      return send(res, 200, { ...result, events, model: assistant.model });
    }

    if (req.method === 'POST' && url.pathname === '/api/reset') {
      const { session_id: sessionId } = await readJson(req);
      if (!isValidSessionId(sessionId)) throw new HttpError(400, 'invalid session_id');
      await assistant.reset(sessionId);
      return send(res, 200, { ok: true });
    }

    throw new HttpError(404, 'Not found');
  } catch (err) {
    const [status, message] = errorResponse(err);
    if (status >= 500 || err.name === 'GeminiError') console.error(err.name === 'GeminiError' ? `[gemini] ${err.message}` : err);
    if (!res.headersSent) send(res, status, { error: message });
  }
});

server.listen(config.port, config.host, () => {
  console.log(`Hotel booking agent running → http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${server.address().port}`);
});

// Graceful shutdown: stop accepting connections, let in-flight requests finish (max 15s).
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    console.log(`\n${signal} received, shutting down…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 15_000).unref();
  });
}
