import { Injectable, computed, inject, signal } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription, firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AgentEvent } from '../models/agent-event.interface';
import { AgentMessage, AskStep, ChatMessage, ConfirmStep, LiveRun, ToolStep } from '../models/chat-message.interface';
import { ServerState } from '../models/server-state.interface';
import { toolInfo } from '../utils/tool-label.util';
import { AgentApiService } from './agent-api.service';
import { AgentStateService } from './agent-state.service';
import { ChatRequestError, ChatStreamService } from './chat-stream.service';
import { StorageService } from './storage.service';

const newId = () => crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);

/** The conversation: saved messages, the reply being written live, and your answers to the agent. */
@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly storage = inject(StorageService);
  private readonly stream = inject(ChatStreamService);
  private readonly api = inject(AgentApiService);
  private readonly agentState = inject(AgentStateService);
  private readonly toastr = inject(ToastrService);

  private sessionId = this.storage.get<string>('session', '') || newId();
  private run?: Subscription;

  readonly messages = signal<ChatMessage[]>(this.storage.get<ChatMessage[]>('transcript', []));
  readonly live = signal<LiveRun | null>(null);
  readonly busy = computed(() => this.live() !== null);
  /** True while a question or approval card is waiting for you. */
  readonly waitingForUser = computed(() =>
    (this.live()?.steps ?? []).some((s) => (s.kind === 'ask' && s.answer === undefined) || (s.kind === 'confirm' && s.approved === undefined)),
  );
  readonly title = computed(() => {
    const first = this.messages().find((m) => m.role === 'user');
    return first && 'text' in first ? first.text : '';
  });

  constructor() {
    this.storage.set('session', this.sessionId);
    this.agentState.onLoaded = (s) => this.noticeRestart(s);
  }

  // ---------- Sending ----------
  send(rawText: string, opts: { resend?: boolean } = {}): void {
    const text = rawText.trim();
    if (!text || this.busy()) return;

    const last = this.messages().at(-1);
    if (!opts.resend || !(last?.role === 'user' && last.text === text)) {
      this.push({ role: 'user', text, time: Date.now() });
    }

    const now = Date.now();
    this.live.set({ role: 'agent', text: '', steps: [], time: now, status: 'Thinking…', thinking: '', workedMs: 0, resumedAt: now });

    let error: string | undefined;
    this.run = this.stream.send(this.sessionId, text).subscribe({
      next: (ev) => {
        const e = this.apply(ev);
        if (e) error = e;
      },
      error: (err: unknown) => this.finish(text, err instanceof ChatRequestError ? err.message : "Can't reach the agent. Is the app still running? Start it again with `npm start`."),
      complete: () => this.finish(text, error),
    });
  }

  /** Applies one live event to the running reply. Returns an error message, if the event is one. */
  private apply(ev: AgentEvent): string | undefined {
    const update = (fn: (r: LiveRun) => Partial<LiveRun>) => this.live.update((r) => (r ? { ...r, ...fn(r) } : r));
    switch (ev.type) {
      case 'tool': {
        const step: ToolStep = { kind: 'tool', id: ev.id, name: ev.name, input: ev.input ?? {}, done: false };
        update((r) => ({ steps: [...r.steps, step], status: toolInfo(ev.name, ev.input).label + '…' }));
        break;
      }
      case 'tool_done':
        update((r) => ({
          status: 'Thinking…',
          steps: r.steps.map((s) => (s.kind === 'tool' && s.id === ev.id ? { ...s, done: true, ok: ev.ok, result: ev.result } : s)),
        }));
        break;
      case 'thinking':
        update((r) => ({ thinking: (r.thinking + ev.delta).slice(-400) }));
        break;
      case 'text':
        update((r) => ({ text: r.text + ev.delta, status: 'Writing…' }));
        break;
      case 'ask':
        update((r) => ({ ...this.pause(r), status: 'Waiting for your answer', steps: [...r.steps, { kind: 'ask', requestId: ev.id, question: ev.question }] }));
        break;
      case 'confirm':
        update((r) => ({ ...this.pause(r), status: 'Waiting for your approval', steps: [...r.steps, { kind: 'confirm', requestId: ev.id, summary: ev.summary }] }));
        break;
      case 'reply':
        update((r) => ({ text: ev.text || r.text || '(no reply)', ms: ev.ms }));
        break;
      case 'error':
        return ev.message;
    }
    return undefined;
  }

  private finish(text: string, error?: string): void {
    const r = this.live();
    this.live.set(null);
    this.run = undefined;
    if (r?.text) {
      // Unanswered cards (the run ended first) count as no answer.
      const steps = r.steps.map((s) => {
        if (s.kind === 'tool') return { ...s, id: undefined };
        if (s.kind === 'ask') return { ...s, requestId: undefined, answer: s.answer ?? '' };
        return { ...s, requestId: undefined, approved: s.approved ?? false };
      });
      const msg: AgentMessage = { role: 'agent', text: r.text, steps, time: r.time, ms: r.ms };
      this.push(msg);
    }
    if (error) this.push({ role: 'error', text: error, retry: text, time: Date.now() });
    this.agentState.refresh();
  }

  // ---------- Answering the agent ----------
  async answer(step: AskStep, value: string): Promise<boolean> {
    return this.respond(step, value, (s) => ({ ...s, answer: value }));
  }

  async decide(step: ConfirmStep, approved: boolean): Promise<boolean> {
    return this.respond(step, approved, (s) => ({ ...s, approved }));
  }

  private async respond<T extends AskStep | ConfirmStep>(step: T, value: string | boolean, resolve: (s: T) => T): Promise<boolean> {
    if (!step.requestId) return false;
    try {
      await firstValueFrom(this.api.reply(this.sessionId, step.requestId, value));
    } catch {
      return false; // the interceptor already showed why
    }
    this.live.update((r) => {
      if (!r) return r;
      const steps = r.steps.map((s) => (s.kind === step.kind && 'requestId' in s && s.requestId === step.requestId ? resolve(s as T) : s));
      const next = { ...r, steps };
      const stillWaiting = steps.some((s) => (s.kind === 'ask' && s.answer === undefined) || (s.kind === 'confirm' && s.approved === undefined));
      return stillWaiting ? next : { ...next, status: 'Thinking…', resumedAt: Date.now() };
    });
    return true;
  }

  private pause(r: LiveRun): Partial<LiveRun> {
    return r.resumedAt === null ? {} : { workedMs: r.workedMs + Date.now() - r.resumedAt, resumedAt: null };
  }

  // ---------- Conversation management ----------
  retry(index: number): void {
    const m = this.messages()[index];
    if (this.busy() || m?.role !== 'error' || !m.retry) return;
    this.messages.update((list) => list.filter((_, i) => i !== index));
    this.save();
    this.send(m.retry, { resend: true });
  }

  newChat(): void {
    if (this.busy()) {
      this.toastr.info('Wait for the agent to finish first.');
      return;
    }
    this.api.newSession(this.sessionId).subscribe({ error: () => undefined });
    this.sessionId = newId();
    this.storage.set('session', this.sessionId);
    this.messages.set([]);
    this.save();
  }

  /** After a server restart the agent has lost this conversation's short-term context: say so once. */
  private noticeRestart(s: ServerState): void {
    const lastBoot = this.storage.get<string>('boot', '');
    const list = this.messages();
    if (lastBoot && lastBoot !== s.bootId && list.length && list.at(-1)?.role !== 'divider') {
      this.push({ role: 'divider', text: 'The app restarted. I still have your memory and watches, but repeat anything important from above.' });
    }
    this.storage.set('boot', s.bootId);
  }

  private push(m: ChatMessage): void {
    this.messages.update((list) => [...list, m]);
    this.save();
  }

  private save(): void {
    this.storage.set('transcript', this.messages().slice(-environment.maxStoredMessages));
  }
}
