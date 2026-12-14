import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { BookingAgent, type Session, type TurnResult } from './agent/agent.ts';
import { DemoModel } from './agent/demoModel.ts';
import { DEMO_PATIENT } from './clinic/data.ts';
import { AppointmentStore, BookingError } from './clinic/store.ts';
import { formatSlot } from './clinic/time.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(join(root, '.env'));
} catch {
  // No .env file: rely on the real environment.
}

const PORT = Number(process.env.PORT ?? 4310);
const MODEL_ID = process.env.CLINIC_AGENT_MODEL ?? 'claude-opus-5-5';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_MESSAGE_CHARS = 2000;
const MAX_SESSIONS = 200;

const hasCredentials = (): boolean =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

const store = new AppointmentStore({
  filePath: join(root, 'data', 'appointments.json'),
  timeZone: process.env.CLINIC_TIMEZONE ?? 'Australia/Sydney',
});

// With no credentials (or DEMO_MODE=1) a rule-based stand-in plays the model,
// so the chat, tools and confirmation cards still run without any AI.
const demo = new DemoModel(() => store.today(), process.env.EMERGENCY_NUMBER ?? '000');
const aiMode = (): boolean => hasCredentials() && process.env.DEMO_MODE !== '1';

let anthropic: Anthropic | undefined;
const agent = new BookingAgent({
  store,
  patient: DEMO_PATIENT,
  modelId: MODEL_ID,
  emergencyNumber: process.env.EMERGENCY_NUMBER ?? '000',
  model: {
    create: params => {
      if (!aiMode()) return demo.create(params);
      anthropic ??= new Anthropic();
      return anthropic.beta.messages.create(params);
    },
  },
});

const sessions = new Map<string, Session>();
const busy = new Set<string>();

const getSession = (id: unknown): Session => {
  if (typeof id === 'string') {
    const existing = sessions.get(id);
    if (existing) return existing;
  }
  if (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest) sessions.delete(oldest);
  }
  const session = agent.createSession(randomUUID());
  sessions.set(session.id, session);
  return session;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large.');
    chunks.push(chunk as Buffer);
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (typeof parsed === 'object' && parsed !== null) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  throw new HttpError(400, 'Body must be a JSON object.');
};

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
};

const STATIC: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/styles.css': { file: 'styles.css', type: 'text/css; charset=utf-8' },
};

const appointmentsView = () =>
  store.list(DEMO_PATIENT.id).map(a => {
    const c = store.getClinician(a.clinicianId);
    return {
      id: a.id,
      when: formatSlot(a.start),
      clinician: c.name,
      specialty: c.specialty.replace('_', ' '),
      where: a.mode === 'telehealth' ? 'Telehealth (video)' : `${c.clinic}, ${c.suburb}`,
      reason: a.reason,
    };
  });

/** Runs one agent turn for a session, refusing overlapping turns. */
const runTurn = async (
  session: Session,
  turn: () => Promise<TurnResult>,
): Promise<TurnResult & { sessionId: string }> => {
  if (busy.has(session.id)) {
    throw new HttpError(409, 'Still working on your last message.');
  }
  busy.add(session.id);
  try {
    return { sessionId: session.id, ...(await turn()) };
  } finally {
    busy.delete(session.id);
  }
};

const modelErrorMessage = (error: unknown): HttpError | null => {
  if (error instanceof Anthropic.AuthenticationError) {
    return new HttpError(502, 'The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.');
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new HttpError(503, 'The assistant is busy right now. Please try again in a moment.');
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new HttpError(502, 'Could not reach the AI service. Check the network and try again.');
  }
  if (error instanceof Anthropic.APIError) {
    console.error('Anthropic API error', error.status, error.message);
    return new HttpError(502, 'The AI service returned an error. Please try again.');
  }
  return null;
};

const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;

  if (req.method === 'GET') {
    const asset = STATIC[path];
    if (asset) {
      res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'no-cache' });
      res.end(await readFile(join(root, 'public', asset.file)));
      return;
    }
    if (path === '/api/status') {
      sendJson(res, 200, {
        mode: aiMode() ? 'ai' : 'demo',
        patient: `${DEMO_PATIENT.firstName} ${DEMO_PATIENT.lastName}`,
        timeZone: store.timeZone,
      });
      return;
    }
    if (path === '/api/appointments') {
      sendJson(res, 200, { appointments: appointmentsView() });
      return;
    }
  }

  if (req.method === 'POST' && path === '/api/chat') {
    const body = await readJson(req);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message) throw new HttpError(400, 'Type a message first.');
    if (message.length > MAX_MESSAGE_CHARS) {
      throw new HttpError(400, `Messages can be at most ${MAX_MESSAGE_CHARS} characters.`);
    }
    const session = getSession(body.sessionId);
    sendJson(res, 200, await runTurn(session, () => agent.sendMessage(session, message)));
    return;
  }

  if (req.method === 'POST' && path === '/api/confirm') {
    const body = await readJson(req);
    const session = typeof body.sessionId === 'string' ? sessions.get(body.sessionId) : undefined;
    if (!session) throw new HttpError(404, 'This conversation has expired. Please start again.');
    sendJson(
      res,
      200,
      await runTurn(session, () => agent.resolveConfirmation(session, body.approved === true)),
    );
    return;
  }

  throw new HttpError(404, 'Not found.');
};

const server = createServer((req, res) => {
  handle(req, res).catch((error: unknown) => {
    const known =
      error instanceof HttpError
        ? error
        : error instanceof BookingError
          ? new HttpError(409, error.message)
          : modelErrorMessage(error);
    if (!known) console.error(error);
    if (res.headersSent) {
      res.end();
      return;
    }
    sendJson(res, known?.status ?? 500, {
      error: known?.message ?? 'Something went wrong on the server.',
    });
  });
});

// Local only: this demo has no sign-in, so don't expose it on the network.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Clinic booking agent: http://127.0.0.1:${PORT}`);
  console.log(
    aiMode()
      ? `Using ${MODEL_ID}.`
      : 'Demo mode (no AI): set ANTHROPIC_API_KEY in .env to use the real agent.',
  );
});
