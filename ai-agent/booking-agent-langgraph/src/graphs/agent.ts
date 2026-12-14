import { Command, MemorySaver, type BaseCheckpointSaver } from '@langchain/langgraph';
import pino, { type Logger } from 'pino';
import { defaultRegistry, type DomainRegistry } from '../domains/registry.js';
import type { Deps, RequestContext } from '../nodes/context.js';
import type { ResumeValue } from '../nodes/confirm.js';
import type { BackendFactory } from '../services/backendTypes.js';
import type { LlmPort } from '../services/llm.js';
import { DEFAULT_EMERGENCY_GUIDANCE } from '../validators/emergency.js';
import type { ToolRuntime } from '../tools/define.js';
import type { AgentResponse, ConfirmationInput, Profile, Task, Turn } from '../state/schema.js';
import { buildGraph, type BookingGraph } from './bookingGraph.js';

/** Request accepted from the .NET API (`POST /v1/chat`). */
export interface ChatRequest {
  sessionId: string;
  message?: string | null;
  confirmation?: ConfirmationInput | null;
  selectionId?: string | null;
  accessToken: string;
  timeZoneId: string;
  profile: Profile;
  idleExpired: boolean;
  history?: Turn[];
}

export interface AgentOptions {
  llm: LlmPort;
  backendFactory: BackendFactory;
  checkpointer?: BaseCheckpointSaver;
  clock?: () => Date;
  logger?: Logger;
  emergencyGuidance?: string;
  toolRuntime?: ToolRuntime;
  registry?: DomainRegistry;
  limits?: { recentMax?: number; summarizeAfter?: number };
}

const FALLBACK_ERROR: AgentResponse = {
  reply: 'Sorry, something went wrong on my side and nothing was changed. Please try again.',
  ui: { type: 'error', message: 'Unexpected error', retryable: true },
};

export class BookingAgent {
  readonly graph: BookingGraph;
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly logger: Logger;

  constructor(private readonly opts: AgentOptions) {
    this.logger = opts.logger ?? pino({ level: 'silent' });
    const deps: Deps = {
      llm: opts.llm,
      registry: opts.registry ?? defaultRegistry(),
      clock: opts.clock ?? (() => new Date()),
      logger: this.logger,
      emergencyGuidance: opts.emergencyGuidance ?? DEFAULT_EMERGENCY_GUIDANCE,
      toolRuntime: opts.toolRuntime ?? {},
      limits: { recentMax: opts.limits?.recentMax ?? 10, summarizeAfter: opts.limits?.summarizeAfter ?? 14 },
    };
    this.graph = buildGraph(deps, opts.checkpointer ?? new MemorySaver());
  }

  /** Serialises requests of one session so two tabs cannot interleave a confirmation. */
  private async serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    this.locks.set(key, run);
    try {
      return await run;
    } finally {
      if (this.locks.get(key) === run) this.locks.delete(key);
    }
  }

  async getTask(sessionId: string): Promise<Task | undefined> {
    const snap = await this.graph.getState({ configurable: { thread_id: sessionId } });
    return (snap.values as { task?: Task } | undefined)?.task;
  }

  async getState(sessionId: string) {
    return this.graph.getState({ configurable: { thread_id: sessionId } });
  }

  async handle(req: ChatRequest): Promise<AgentResponse> {
    return this.serial(req.sessionId, () => this.run(req));
  }

  private async run(req: ChatRequest): Promise<AgentResponse> {
    const request: RequestContext = {
      backend: this.opts.backendFactory({ accessToken: req.accessToken, sessionId: req.sessionId }),
      hasToken: !!req.accessToken,
    };
    // `request` is an object: checkpoint metadata only copies primitive configurable values.
    const config = { configurable: { thread_id: req.sessionId, request }, recursionLimit: 60 };
    try {
      const snap = await this.graph.getState(config);
      const interrupted = snap.tasks.some((t) => t.interrupts.length > 0);

      if (interrupted && !req.idleExpired) {
        const resume = this.toResume(req);
        if (!resume) {
          // Nothing new from the user: show the pending confirmation again.
          return (snap.values as { response: AgentResponse }).response;
        }
        await this.graph.invoke(new Command({ resume, update: { timeZoneId: req.timeZoneId, profile: req.profile } }), config);
      } else {
        if (req.confirmation && !req.message && !req.selectionId) {
          return {
            reply: 'That confirmation is no longer valid (it may have expired). Nothing was changed. Please tell me again what you would like to do.',
            ui: { type: 'error', message: 'Confirmation expired', retryable: false },
          };
        }
        await this.graph.invoke(
          {
            sessionId: req.sessionId,
            timeZoneId: req.timeZoneId,
            profile: req.profile,
            idleExpired: req.idleExpired,
            history: req.history ?? [],
            userMessage: req.message ?? '',
            selectionId: req.selectionId ?? null,
            confirmation: null,
          },
          config,
        );
      }
      const after = await this.graph.getState(config);
      const response = (after.values as { response?: AgentResponse }).response;
      return response && response.reply ? response : FALLBACK_ERROR;
    } catch (e) {
      this.logger.error({ err: e instanceof Error ? e.message : String(e), sessionId: req.sessionId }, 'graph run failed');
      return FALLBACK_ERROR;
    }
  }

  private toResume(req: ChatRequest): ResumeValue | null {
    if (req.confirmation) {
      return { type: 'confirmation', actionId: req.confirmation.actionId, approved: req.confirmation.approved };
    }
    if (req.message || req.selectionId) {
      return { type: 'superseded', text: req.message ?? '', selectionId: req.selectionId ?? null };
    }
    return null;
  }
}

export function createAgent(opts: AgentOptions): BookingAgent {
  return new BookingAgent(opts);
}
