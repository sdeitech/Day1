import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';
import { AuthService } from '../core/auth/auth.service';
import { apiUrl } from '../core/config/app-config';
import { ApiError, toApiError } from '../core/errors/api-error';
import {
  ChatHistoryMessage,
  ChatRequest,
  ChatResponse,
  ChatSessionSummary,
  UiOptionItem,
  UiPayload,
} from '../core/models/api.models';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAtUtc: string;
  ui?: UiPayload | null;
  /** True only for replies that just arrived: the bubble reveals the text progressively. */
  animate?: boolean;
  /** Client-side only message (error bubbles). */
  local?: boolean;
}

export const CHAT_TIMEOUT_MS = 60_000;
const DRAFT_KEY = 'ba.chat.draft';

export function currentTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Chat state machine.
 *   idle --send--> sending --ok--> idle (assistant message appended)
 *                          --error--> idle + error bubble (retryable => retry() resends the SAME request)
 *                          --401--> idle, optimistic user bubble removed and draft restored (interceptor redirects to login)
 * Confirmation clicks are tracked in `resolvedActions` so a card can never be answered twice.
 */
@Injectable({ providedIn: 'root' })
export class ChatService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly messages = signal<ChatMessage[]>([]);
  readonly sessions = signal<ChatSessionSummary[]>([]);
  readonly sessionId = signal<string | null>(null);
  readonly status = signal<'idle' | 'sending'>('idle');
  readonly typing = computed(() => this.status() === 'sending');
  readonly degraded = signal(false);
  readonly notice = signal<string | null>(null);
  readonly resolvedActions = signal<ReadonlySet<string>>(new Set());
  readonly historyLoading = signal(false);
  readonly draft = signal<string>(this.readDraft());

  /** Request to resend on retry (identical payload). */
  private lastRequest: ChatRequest | null = null;
  private seq = 0;
  private loadedForUser: string | null = null;

  readonly canRetry = computed(() => {
    const last = this.messages().at(-1);
    return last?.ui?.type === 'error' && last.ui.retryable;
  });

  // ---------- lifecycle ----------

  /** Restores the stored session (if any) and the session list for the signed-in user. */
  async init(): Promise<void> {
    const userId = this.auth.user()?.id ?? null;
    if (!userId || this.loadedForUser === userId) return;
    this.loadedForUser = userId;
    void this.loadSessions();
    const stored = localStorage.getItem(this.sessionKey(userId));
    if (stored) await this.openSession(stored);
  }

  /** Clear in-memory state (call on sign-out / user change). The draft is kept unless `clearDraft`. */
  reset(clearDraft = false): void {
    this.messages.set([]);
    this.sessions.set([]);
    this.sessionId.set(null);
    this.status.set('idle');
    this.degraded.set(false);
    this.notice.set(null);
    this.resolvedActions.set(new Set());
    this.lastRequest = null;
    this.loadedForUser = null;
    if (clearDraft) this.setDraft('');
  }

  newChat(): void {
    this.messages.set([]);
    this.sessionId.set(null);
    this.degraded.set(false);
    this.notice.set(null);
    this.resolvedActions.set(new Set());
    this.lastRequest = null;
    this.storeSessionId(null);
  }

  async loadSessions(): Promise<void> {
    try {
      const list = await firstValueFrom(this.http.get<ChatSessionSummary[]>(apiUrl('/api/agent/sessions')));
      this.sessions.set([...list].sort((a, b) => b.lastActiveUtc.localeCompare(a.lastActiveUtc)));
    } catch {
      // The list is a convenience; ignore failures (401 is handled by the interceptor).
    }
  }

  async openSession(id: string): Promise<void> {
    this.historyLoading.set(true);
    this.notice.set(null);
    try {
      const history = await firstValueFrom(
        this.http.get<ChatHistoryMessage[]>(apiUrl(`/api/agent/sessions/${id}/messages`)),
      );
      this.messages.set(history.map((m) => ({ ...m, ui: m.ui ?? null })));
      this.sessionId.set(id);
      this.storeSessionId(id);
      this.lastRequest = null;
      this.resolvedActions.set(new Set());
    } catch (e) {
      const err = toApiError(e);
      if (err.kind === 'not-found' || err.kind === 'expired' || err.kind === 'forbidden') {
        // Session expired / removed server-side: start fresh.
        this.newChat();
        this.notice.set('Your previous conversation is no longer available, so we started a new one.');
      } else if (err.kind !== 'unauthorized') {
        this.notice.set(err.message);
      }
    } finally {
      this.historyLoading.set(false);
    }
  }

  async deleteSession(id: string): Promise<void> {
    try {
      await firstValueFrom(this.http.delete<void>(apiUrl(`/api/agent/sessions/${id}`)));
    } catch (e) {
      this.notice.set(toApiError(e).message);
      return;
    }
    this.sessions.update((s) => s.filter((x) => x.id !== id));
    if (this.sessionId() === id) this.newChat();
  }

  // ---------- draft ----------

  setDraft(value: string): void {
    this.draft.set(value);
    try {
      if (value) sessionStorage.setItem(DRAFT_KEY, value);
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* storage unavailable */
    }
  }

  appendToDraft(text: string): void {
    const cur = this.draft().trimEnd();
    this.setDraft(cur ? `${cur}, ${text}` : text);
  }

  // ---------- user actions ----------

  async sendText(text: string): Promise<void> {
    const message = text.trim();
    if (!message || this.status() === 'sending') return;
    this.setDraft('');
    await this.dispatch({ message }, message);
  }

  async selectOption(item: UiOptionItem): Promise<void> {
    if (this.status() === 'sending') return;
    await this.dispatch({ selectionId: item.id }, item.title);
  }

  async respondToConfirmation(actionId: string, approved: boolean): Promise<void> {
    if (this.status() === 'sending' || this.resolvedActions().has(actionId)) return;
    this.resolvedActions.update((s) => new Set(s).add(actionId));
    const ok = await this.dispatch({ confirmation: { actionId, approved } }, approved ? 'Confirm' : 'Cancel');
    if (!ok) {
      // Request did not go through: allow another attempt (or use Retry in the error bubble).
      this.resolvedActions.update((s) => {
        const n = new Set(s);
        n.delete(actionId);
        return n;
      });
    }
  }

  /** Resends the last failed request with exactly the same payload. */
  async retry(): Promise<void> {
    if (!this.canRetry() || !this.lastRequest || this.status() === 'sending') return;
    this.messages.update((m) => m.slice(0, -1)); // drop the error bubble
    const req = this.lastRequest;
    if (req.confirmation) this.resolvedActions.update((s) => new Set(s).add(req.confirmation!.actionId));
    await this.dispatch(req, null, true);
  }

  isConfirmationResolved(actionId: string): boolean {
    return this.resolvedActions().has(actionId);
  }

  // ---------- internals ----------

  /** Returns true if the backend accepted the request. */
  private async dispatch(partial: ChatRequest, echo: string | null, isRetry = false): Promise<boolean> {
    const request: ChatRequest = isRetry
      ? partial
      : { ...partial, sessionId: this.sessionId() ?? undefined, timeZoneId: currentTimeZone() };
    this.lastRequest = request;

    let echoId: string | null = null;
    if (echo !== null && !isRetry) {
      echoId = this.nextId('u');
      this.messages.update((m) => [
        ...m,
        { id: echoId!, role: 'user', content: echo, createdAtUtc: new Date().toISOString(), local: true },
      ]);
    }
    this.status.set('sending');
    this.notice.set(null);

    try {
      const res = await firstValueFrom(
        this.http.post<ChatResponse>(apiUrl('/api/agent/chat'), request).pipe(timeout(CHAT_TIMEOUT_MS)),
      );
      this.sessionId.set(res.sessionId);
      this.storeSessionId(res.sessionId);
      this.degraded.set(!!res.degraded);
      this.messages.update((m) => [
        ...m,
        {
          id: this.nextId('a'),
          role: 'assistant',
          content: res.reply ?? '',
          createdAtUtc: new Date().toISOString(),
          ui: res.ui ?? null,
          animate: true,
        },
      ]);
      this.lastRequest = null;
      this.status.set('idle');
      void this.loadSessions();
      return true;
    } catch (e) {
      this.status.set('idle');
      this.handleFailure(toApiError(e), request, echo, echoId);
      return false;
    }
  }

  private handleFailure(err: ApiError, request: ChatRequest, echo: string | null, echoId: string | null): void {
    if (err.kind === 'unauthorized') {
      // Interceptor already signed out and redirected. Keep what the user typed.
      if (echoId) this.messages.update((m) => m.filter((x) => x.id !== echoId));
      if (request.message) this.setDraft(request.message);
      this.lastRequest = null;
      return;
    }
    if ((err.kind === 'not-found' || err.kind === 'expired') && request.sessionId && !request.confirmation) {
      // Session expired server-side: next message starts a fresh session.
      this.sessionId.set(null);
      this.storeSessionId(null);
      this.notice.set('Your chat session expired. Send your message again to start a new one.');
    }
    const retryable = err.retryable && err.kind !== 'expired';
    this.messages.update((m) => [
      ...m,
      {
        id: this.nextId('e'),
        role: 'assistant',
        content: err.message,
        createdAtUtc: new Date().toISOString(),
        ui: { type: 'error', message: err.message, retryable },
        local: true,
      },
    ]);
    if (!retryable) this.lastRequest = null;
  }

  private nextId(prefix: string): string {
    return `${prefix}-${Date.now()}-${++this.seq}`;
  }

  private sessionKey(userId: string): string {
    return `ba.chat.session.${userId}`;
  }

  private storeSessionId(id: string | null): void {
    const userId = this.auth.user()?.id;
    if (!userId) return;
    if (id) localStorage.setItem(this.sessionKey(userId), id);
    else localStorage.removeItem(this.sessionKey(userId));
  }

  private readDraft(): string {
    try {
      return sessionStorage.getItem(DRAFT_KEY) ?? '';
    } catch {
      return '';
    }
  }
}
