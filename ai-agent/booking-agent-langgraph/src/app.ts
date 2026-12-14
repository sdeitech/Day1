import { timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { BookingAgent } from './graphs/agent.js';
import { FormService } from './forms/service.js';
import { ExtractBodySchema } from './forms/schemas.js';

const nullToUndef = <T extends z.ZodType>(s: T) => s.nullish().transform((v) => v ?? undefined);

export const ChatBodySchema = z.object({
  sessionId: z.string().min(1).max(100),
  message: nullToUndef(z.string().max(4000)),
  confirmation: nullToUndef(z.object({ actionId: z.string().min(1), approved: z.boolean() })),
  selectionId: nullToUndef(z.string().max(300)),
  accessToken: z.string().min(1),
  timeZoneId: z.string().min(1).max(100).default('UTC'),
  profile: z
    .object({
      fullName: nullToUndef(z.string()),
      phone: nullToUndef(z.string()),
      defaultAddress: nullToUndef(z.string()),
      defaultPostalCode: nullToUndef(z.string()),
    })
    .prefault({}),
  idleExpired: z.boolean().default(false),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() }))
    .nullish()
    .transform((v) => v ?? undefined),
});
export type ChatBody = z.infer<typeof ChatBodySchema>;

function keyMatches(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface AppOptions {
  agent: BookingAgent;
  agentApiKey: string;
  logger: Logger;
  /** Voice/text -> form extraction. Defaults to the rules-only engine when omitted. */
  forms?: FormService;
}

export function buildApp(opts: AppOptions) {
  const app = Fastify({ loggerInstance: opts.logger, bodyLimit: 1_000_000 });

  app.get('/health', async () => ({ status: 'ok' }));
  const forms = opts.forms ?? new FormService({ logger: opts.logger });

  app.post('/v1/extract', async (req, reply) => {
    const header = req.headers['x-agent-key'];
    if (!keyMatches(Array.isArray(header) ? header[0] : header, opts.agentApiKey)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const parsed = ExtractBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid_request',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const b = parsed.data;
    const res = await forms.extract({ scenario: b.scenario, transcript: b.transcript, current: b.current, timeZoneId: b.timeZoneId, turn: b.turn, currentProvenance: b.currentProvenance });
    return reply.code(200).send(res);
  });

  app.post('/v1/chat', async (req, reply) => {
    const header = req.headers['x-agent-key'];
    if (!keyMatches(Array.isArray(header) ? header[0] : header, opts.agentApiKey)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const parsed = ChatBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'invalid_request',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const b = parsed.data;
    const response = await opts.agent.handle({
      sessionId: b.sessionId,
      message: b.message,
      confirmation: b.confirmation,
      selectionId: b.selectionId,
      accessToken: b.accessToken,
      timeZoneId: b.timeZoneId,
      profile: {
        fullName: b.profile.fullName,
        phone: b.profile.phone,
        defaultAddress: b.profile.defaultAddress,
        defaultPostalCode: b.profile.defaultPostalCode,
      },
      idleExpired: b.idleExpired,
      history: b.history,
    });
    return reply.code(200).send(response.ui ? { reply: response.reply, ui: response.ui } : { reply: response.reply });
  });

  return app;
}
