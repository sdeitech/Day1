import express from 'express';
import { z } from 'zod';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { makeConfig } from './config.js';
import { createAudit } from './audit.js';
import { createStores } from './data/stores.js';
import { resolveIdentity as demoIdentity, demoIdentities } from './data/identity.js';
import { createAgent } from './agent/agent.js';
import { createSessionStore, sessionView } from './agent/session.js';
import { createAnthropicLlm } from './agent/llm.js';
import { createLocalLlm } from './agent/localBrain.js';
import { PAGES } from './agent/schemas.js';
import { createUiApi } from './api/uiApi.js';

const ChatBody = z.object({ sessionId: z.string().uuid().optional(), message: z.string().trim().min(1).max(1000), page: z.enum(PAGES).optional() }).strict();
const ConfirmBody = z.object({ approve: z.boolean() }).strict();
const PayBody = z.object({ paymentRef: z.string().min(1).max(40) }).strict();

// The built React app (`npm run ui:build`). Served only in demo mode, and only if it has been built.
const DEFAULT_UI_DIR = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));

const sameIdentity = (a, b) => Boolean(a && b && a.patientId === b.patientId && a.customerId === b.customerId);

export function createApp({
  agent, sessions, audit, stores, resolveIdentity = demoIdentity, allowDevRoutes = process.env.NODE_ENV !== 'production',
  info = { mode: 'unknown', model: null, limits: null }, config = makeConfig(), now = () => new Date(), uiDir = DEFAULT_UI_DIR,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));
  app.use((req, _res, next) => { req.identity = resolveIdentity(req.get('x-session-token')); next(); });

  // "Not yours" and "does not exist" give the same answer, so session ids cannot be probed.
  const ownSession = (req) => {
    const s = sessions.get(req.params.sessionId);
    if (!s) return null;
    if (!s.identity && req.identity) s.identity = req.identity; // signed in part-way through the chat
    return sameIdentity(s.identity, req.identity) ? s : null;
  };
  const notFound = (res) => res.status(404).json({ error: 'not_found' });
  // One message at a time per session, so two quick requests cannot interleave a booking.
  const locked = (s, fn) => { const run = s.busy.then(fn, fn); s.busy = run.catch(() => {}); return run; };

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // The REST API the booking screens use. Same rules as the agent, see api/uiApi.js.
  app.use('/api', createUiApi({ stores, audit, config, now }));

  app.post('/chat', async (req, res) => {
    const body = ChatBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request' });
    let session;
    if (body.data.sessionId) {
      req.params.sessionId = body.data.sessionId;
      session = ownSession(req);
      if (!session) return notFound(res);
    } else {
      session = sessions.create(req.identity);
    }
    const result = await locked(session, () => agent.handleMessage(session, body.data.message, body.data.page ?? 'other'));
    res.json({ sessionId: session.id, ...result });
  });

  app.post('/chat/:sessionId/confirm', async (req, res) => {
    const body = ConfirmBody.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'bad_request' });
    const session = ownSession(req);
    if (!session) return notFound(res);
    const result = await locked(session, () => agent.resolveConfirmation(session, body.data.approve));
    if (!result) return res.status(409).json({ error: 'nothing_to_confirm' });
    res.json({ sessionId: session.id, ...result });
  });

  app.get('/sessions/:sessionId', (req, res) => {
    const s = ownSession(req);
    return s ? res.json(sessionView(s)) : notFound(res);
  });

  // Demo: the owner can read their session's audit rows. A real deployment limits this to staff.
  app.get('/sessions/:sessionId/audit', (req, res) => {
    const s = ownSession(req);
    return s ? res.json({ rows: audit.forSession(s.id) }) : notFound(res);
  });

  // Everything below is for the demo page and is never mounted in production.
  if (allowDevRoutes) {
    app.get('/dev/info', (_req, res) => res.json({ ...info, identities: demoIdentities, pages: PAGES }));

    // What the stand-in payment page shows for a payment reference: the item and the total, nothing about the person.
    app.get('/dev/payment/:ref', (req, res) => {
      const p = stores.flowers.paymentInfo(req.params.ref);
      return p ? res.json(p) : notFound(res);
    });

    // Stands in for the hosted payment page telling us a payment arrived.
    app.post('/dev/pay', (req, res) => {
      const body = PayBody.safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: 'bad_request' });
      return stores.flowers.markPaid(body.data.paymentRef) ? res.json({ paid: true }) : notFound(res);
    });

    // The React app, if it has been built. Anything that is not an API route falls back to it, for client-side routing.
    if (existsSync(`${uiDir}index.html`)) {
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'" };
      app.use(express.static(uiDir, { setHeaders: (res) => res.set(headers) }));
      app.get('/{*page}', (req, res, next) => (req.accepts('html') ? res.set(headers).sendFile(`${uiDir}index.html`) : next()));
    }
  }

  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') return res.status(400).json({ error: 'bad_request' });
    console.error('request failed:', err?.name); // name only: a message could hold personal data
    res.status(500).json({ error: 'internal_error' });
  });
  return app;
}

// Which brain answers. auto (the default): the Claude model when an API key is set, otherwise the built-in conversation engine.
// anthropic: always the Claude model (a key, or `ant auth login`). local: always the built-in engine. "fake" is the old name for local.
export function pickMode(env) {
  const wanted = env.LLM_MODE || 'auto';
  if (wanted === 'local' || wanted === 'fake') return 'local';
  if (wanted === 'anthropic') return 'anthropic';
  return env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN ? 'anthropic' : 'local';
}

export function buildDefaultApp(env = process.env) {
  const port = Number(env.PORT ?? 3070);
  const config = makeConfig({ paymentBaseUrl: env.PAYMENT_BASE_URL || `http://127.0.0.1:${port}/pay/` }); // the stand-in payment page is part of this app
  const now = () => new Date();
  const audit = createAudit({ file: env.AUDIT_FILE || null, now });
  const stores = createStores({ now, config });
  const mode = pickMode(env);
  let llm;
  if (mode === 'local') llm = createLocalLlm();
  else {
    try { llm = createAnthropicLlm({ model: config.model }); }
    catch { throw new Error('No model credentials found. Run `ant auth login`, set ANTHROPIC_API_KEY, or start with LLM_MODE=local.'); }
  }
  const sessions = createSessionStore();
  const agent = createAgent({ llm, stores, audit, config, now });
  const info = {
    mode,
    model: mode === 'anthropic' ? config.model : null,
    limits: { toolCalls: config.maxToolCallsPerTask, seconds: config.taskTimeBudgetMs / 1000, replans: config.maxReplans, questions: config.maxQuestionsPerTask, confidence: config.confidenceThreshold, spendLimitCents: config.orderSpendLimitCents },
  };
  return createApp({ agent, sessions, audit, stores, info, config, now });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3070);
  buildDefaultApp().listen(port, '127.0.0.1', () => console.log(`PRJ-1 agent listening on http://127.0.0.1:${port} (${pickMode(process.env) === 'local' ? 'built-in conversation engine' : 'Claude model'})`));
}
