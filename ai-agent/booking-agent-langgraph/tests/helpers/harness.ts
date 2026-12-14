import { randomUUID } from 'node:crypto';
import { MemorySaver } from '@langchain/langgraph';
import pino from 'pino';
import { createAgent, type BookingAgent, type ChatRequest } from '../../src/graphs/agent.js';
import { FakeLlm, type FakeRule } from '../../src/services/fakeLlm.js';
import type { LlmPort } from '../../src/services/llm.js';
import type { AgentResponse, Profile } from '../../src/state/schema.js';
import { FakeBackend } from './fakeBackend.js';

export const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.TEST-SECRET-ACCESS-TOKEN.sig';

export const PROFILE: Profile = {
  fullName: 'Dana Demo',
  phone: '+15551234567',
  defaultAddress: '42 Privacy Lane, Springfield',
  defaultPostalCode: 'SP1 2AB',
};

export interface HarnessOptions {
  rules?: FakeRule[];
  llm?: LlmPort;
  /** Fixed "now". Default: Friday 2026-12-11 10:00 UTC. */
  nowIso?: string;
  tz?: string;
  profile?: Profile;
  limits?: { recentMax?: number; summarizeAfter?: number };
  backend?: FakeBackend;
}

export class Harness {
  readonly backend: FakeBackend;
  readonly llm: LlmPort;
  readonly fakeLlm: FakeLlm | undefined;
  readonly agent: BookingAgent;
  readonly saver = new MemorySaver();
  readonly sessionId = randomUUID();
  tz: string;
  profile: Profile;
  last!: AgentResponse;

  constructor(opts: HarnessOptions = {}) {
    this.backend = opts.backend ?? new FakeBackend();
    this.fakeLlm = opts.llm ? undefined : new FakeLlm(opts.rules ?? []);
    this.llm = opts.llm ?? this.fakeLlm!;
    this.tz = opts.tz ?? 'UTC';
    this.profile = opts.profile ?? PROFILE;
    const nowIso = opts.nowIso ?? '2026-12-11T10:00:00Z';
    this.agent = createAgent({
      llm: this.llm,
      backendFactory: () => this.backend,
      checkpointer: this.saver,
      clock: () => new Date(nowIso),
      logger: pino({ level: 'silent' }),
      emergencyGuidance: 'CALL EMERGENCY SERVICES NOW.',
      toolRuntime: { retry: { sleep: async () => undefined } },
      limits: opts.limits,
    });
  }

  async send(extra: Partial<ChatRequest>): Promise<AgentResponse> {
    this.last = await this.agent.handle({
      sessionId: this.sessionId,
      accessToken: TOKEN,
      timeZoneId: this.tz,
      profile: this.profile,
      idleExpired: false,
      ...extra,
    });
    return this.last;
  }

  say(message: string, extra: Partial<ChatRequest> = {}): Promise<AgentResponse> {
    return this.send({ message, ...extra });
  }

  select(selectionId: string): Promise<AgentResponse> {
    return this.send({ selectionId });
  }

  /** Mirrors the API gateway: confirms on the backend first, then tells the agent. */
  async confirm(approved = true, opts: { backendConfirms?: boolean } = {}): Promise<AgentResponse> {
    const ui = this.last.ui;
    if (!ui || ui.type !== 'confirmation') throw new Error(`no confirmation pending, last ui: ${JSON.stringify(ui)}`);
    if (approved && opts.backendConfirms !== false) this.backend.confirm(ui.actionId);
    return this.send({ confirmation: { actionId: ui.actionId, approved } });
  }

  /** Items of the last options payload. */
  options(): { id: string; title: string; subtitle?: string }[] {
    const ui = this.last.ui;
    if (!ui || ui.type !== 'options') throw new Error(`no options in last response: ${JSON.stringify(this.last)}`);
    return ui.items;
  }

  async task() {
    const t = await this.agent.getTask(this.sessionId);
    if (!t) throw new Error('no task');
    return t;
  }
}

export const harness = (opts?: HarnessOptions) => new Harness(opts);
