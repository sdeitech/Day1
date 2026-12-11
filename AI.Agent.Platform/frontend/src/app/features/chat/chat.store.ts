import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import {
  AgentSummary,
  ChatResponse,
  ConfirmationDecision,
  ConversationDetail,
  ConversationSummary,
  UiBlock,
} from '../../core/models';
import { ChatApiService } from '../../core/services/chat-api.service';
import { ChatHubService, ChatTurnError } from '../../core/services/chat-hub.service';
import { errorMessage } from '../../core/utils/problem-details';
import { ToastService } from '../../shared/services/toast.service';
import { ConfirmDialogService } from '../../shared/services/confirm-dialog.service';

export type ChatRole = 'user' | 'assistant';

export interface ChatMessageVm {
  localId: string;
  /** Server message id (null for local-only messages such as the welcome message). */
  id: string | null;
  role: ChatRole;
  content: string;
  blocks: UiBlock[];
  createdAt: string;
  /** Assistant reply currently streaming. */
  streaming?: boolean;
  /** Inline error for a failed turn. */
  error?: string;
  /** What to resend when the user clicks retry. */
  retry?: RetryAction;
  feedback?: 1 | -1;
  isWelcome?: boolean;
}

type RetryAction =
  | { kind: 'message'; text: string }
  | { kind: 'decision'; confirmationId: string; decision: ConfirmationDecision };

let localSeq = 0;
const localId = () => `local-${Date.now().toString(36)}-${++localSeq}`;

/**
 * State + orchestration for the customer chat page (provided per page instance).
 * Uses SignalR streaming via ChatHubService with REST fallback.
 */
@Injectable()
export class ChatStore {
  private readonly api = inject(ChatApiService);
  private readonly hub = inject(ChatHubService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  // Agents --------------------------------------------------------------------
  readonly agents = signal<AgentSummary[]>([]);
  readonly agentsLoading = signal(false);
  readonly agentsError = signal<string | null>(null);

  // Conversation history -------------------------------------------------------
  readonly conversations = signal<ConversationSummary[]>([]);
  readonly conversationsLoading = signal(false);

  // Current conversation -------------------------------------------------------
  readonly agentKey = signal<string | null>(null);
  readonly conversationId = signal<string | null>(null);
  readonly messages = signal<ChatMessageVm[]>([]);
  readonly loadingConversation = signal(false);
  readonly conversationError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly statusText = signal<string | null>(null);
  readonly workflowState = signal<string | null>(null);
  readonly decisions = signal<Record<string, ConfirmationDecision>>({});
  private readonly conversationIsDemo = signal(false);

  readonly hubState = this.hub.state;

  readonly agent = computed(() => {
    const key = this.agentKey();
    return key ? (this.agents().find((a) => a.key === key) ?? null) : null;
  });
  readonly isDemo = computed(() => this.conversationIsDemo() || !!this.agent()?.isDemo);
  readonly waitingForFirstToken = computed(() => {
    const last = this.messages().at(-1);
    return this.busy() && (!last || last.role !== 'assistant' || (last.streaming === true && !last.content));
  });

  private routeToken = 0;

  // ---------------------------------------------------------------------------
  async loadAgents(): Promise<void> {
    this.agentsLoading.set(true);
    this.agentsError.set(null);
    try {
      this.agents.set(await firstValueFrom(this.api.getAgents()));
    } catch (err) {
      this.agentsError.set(errorMessage(err, 'Could not load agents.'));
    } finally {
      this.agentsLoading.set(false);
    }
  }

  async loadConversations(): Promise<void> {
    this.conversationsLoading.set(true);
    try {
      const list = await firstValueFrom(this.api.getConversations());
      list.sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
      this.conversations.set(list);
    } catch {
      /* toast already shown by interceptor */
    } finally {
      this.conversationsLoading.set(false);
    }
  }

  /** Reacts to `/chat`, `/chat/:agentKey`, `/chat/:agentKey/:conversationId`. */
  async onRoute(agentKey: string | null, conversationId: string | null): Promise<void> {
    if (agentKey && conversationId && conversationId === this.conversationId()) {
      // Already showing this conversation (e.g. URL updated after starting a new one).
      this.agentKey.set(agentKey);
      return;
    }
    const token = ++this.routeToken;
    if (!agentKey) {
      this.reset(null);
      return;
    }
    if (!conversationId) {
      await this.startNew(agentKey, token);
      return;
    }
    await this.loadConversation(agentKey, conversationId, token);
  }

  /** `POST /api/agents/{agentKey}/conversations` and show the welcome message. */
  async startNew(agentKey: string, token = ++this.routeToken): Promise<void> {
    this.reset(agentKey);
    this.loadingConversation.set(true);
    try {
      const res = await firstValueFrom(this.api.startConversation(agentKey));
      if (token !== this.routeToken) return;
      this.conversationId.set(res.conversationId);
      this.conversationIsDemo.set(res.isDemo);
      this.workflowState.set('Initialized');
      const welcome = res.welcomeMessage || this.agent()?.welcomeMessage;
      if (welcome) {
        this.messages.set([
          { localId: localId(), id: null, role: 'assistant', content: welcome, blocks: [], createdAt: new Date().toISOString(), isWelcome: true },
        ]);
      }
      await this.router.navigate(['/chat', agentKey, res.conversationId], { replaceUrl: true });
      void this.loadConversations();
    } catch (err) {
      if (token === this.routeToken) {
        this.conversationError.set(errorMessage(err, 'Could not start a conversation.'));
      }
    } finally {
      if (token === this.routeToken) this.loadingConversation.set(false);
    }
  }

  private async loadConversation(agentKey: string, conversationId: string, token: number): Promise<void> {
    this.reset(agentKey);
    this.conversationId.set(conversationId);
    this.loadingConversation.set(true);
    try {
      const detail = await firstValueFrom(this.api.getConversation(conversationId));
      if (token !== this.routeToken) return;
      this.applyDetail(detail);
    } catch (err) {
      if (token === this.routeToken) {
        this.conversationError.set(errorMessage(err, 'Could not load this conversation.'));
      }
    } finally {
      if (token === this.routeToken) this.loadingConversation.set(false);
    }
  }

  private applyDetail(detail: ConversationDetail): void {
    this.agentKey.set(detail.agentKey);
    this.conversationIsDemo.set(detail.isDemo);
    this.workflowState.set(detail.workflowState);
    this.messages.set(
      (detail.messages ?? [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({
          localId: m.id || localId(),
          id: m.id,
          role: m.role as ChatRole,
          content: m.content ?? '',
          blocks: m.blocks ?? [],
          createdAt: m.createdAt,
        })),
    );
  }

  /** Asks for confirmation, then permanently deletes a conversation (owner only, enforced server-side). */
  async deleteConversation(conversation: ConversationSummary): Promise<void> {
    const ok = await this.confirmDialog.confirm({
      title: 'Delete this conversation?',
      message: 'The chat history will be permanently deleted and cannot be recovered. Any completed booking or order is not affected.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await firstValueFrom(this.api.deleteConversation(conversation.id));
      this.conversations.update((list) => list.filter((c) => c.id !== conversation.id));
      this.toast.success('Conversation deleted.');
      if (this.conversationId() === conversation.id) {
        this.reset(null);
        await this.router.navigate(['/chat']);
      }
    } catch (err) {
      this.toast.error(errorMessage(err, 'Could not delete this conversation.'));
    }
  }

  private reset(agentKey: string | null): void {
    this.agentKey.set(agentKey);
    this.conversationId.set(null);
    this.messages.set([]);
    this.conversationError.set(null);
    this.statusText.set(null);
    this.workflowState.set(null);
    this.decisions.set({});
    this.conversationIsDemo.set(false);
    this.busy.set(false);
  }

  // Turns ------------------------------------------------------------------------
  async send(text: string, echo = true): Promise<void> {
    const message = text.trim();
    const agentKey = this.agentKey();
    const conversationId = this.conversationId();
    if (!message || !agentKey || !conversationId || this.busy()) return;

    if (echo) {
      this.push({ localId: localId(), id: null, role: 'user', content: message, blocks: [], createdAt: new Date().toISOString() });
    }
    const placeholder = this.beginAssistant();
    const subs = this.subscribeStreaming(conversationId, placeholder);
    try {
      const response = await this.hub.send(agentKey, conversationId, message);
      if (this.conversationId() !== conversationId) return;
      this.completeAssistant(placeholder, response);
    } catch (err) {
      if (this.conversationId() !== conversationId) return;
      this.failAssistant(placeholder, err instanceof ChatTurnError ? err.message : errorMessage(err), { kind: 'message', text: message });
    } finally {
      subs.unsubscribe();
      if (this.conversationId() === conversationId) {
        this.busy.set(false);
        this.statusText.set(null);
      }
    }
  }

  async decide(confirmationId: string, decision: ConfirmationDecision): Promise<void> {
    const conversationId = this.conversationId();
    if (!conversationId || this.busy()) return;
    this.decisions.update((d) => ({ ...d, [confirmationId]: decision }));
    this.push({
      localId: localId(),
      id: null,
      role: 'user',
      content: decision === 'confirm' ? 'Confirm' : 'Cancel',
      blocks: [],
      createdAt: new Date().toISOString(),
    });
    const placeholder = this.beginAssistant();
    this.statusText.set(decision === 'confirm' ? 'Processing your confirmation…' : 'Cancelling…');
    try {
      const response = await firstValueFrom(this.api.decideConfirmation(conversationId, confirmationId, decision));
      if (this.conversationId() !== conversationId) return;
      this.completeAssistant(placeholder, response);
    } catch (err) {
      if (this.conversationId() !== conversationId) return;
      this.decisions.update((d) => {
        const copy = { ...d };
        delete copy[confirmationId];
        return copy;
      });
      this.failAssistant(placeholder, errorMessage(err, 'The confirmation could not be processed.'), {
        kind: 'decision',
        confirmationId,
        decision,
      });
    } finally {
      if (this.conversationId() === conversationId) {
        this.busy.set(false);
        this.statusText.set(null);
      }
    }
  }

  async retry(msg: ChatMessageVm): Promise<void> {
    const retry = msg.retry;
    if (!retry || this.busy()) return;
    this.messages.update((list) => list.filter((m) => m.localId !== msg.localId));
    if (retry.kind === 'message') {
      await this.send(retry.text, false);
    } else {
      // Remove the echoed "Confirm"/"Cancel" bubble that preceded the failure to avoid duplicates.
      this.messages.update((list) => {
        const last = list.at(-1);
        return last && last.role === 'user' && !last.id ? list.slice(0, -1) : list;
      });
      await this.decide(retry.confirmationId, retry.decision);
    }
  }

  async feedback(msg: ChatMessageVm, rating: 1 | -1): Promise<void> {
    const conversationId = this.conversationId();
    if (!conversationId || msg.feedback) return;
    this.patch(msg.localId, { feedback: rating });
    try {
      await firstValueFrom(this.api.sendFeedback(conversationId, { messageId: msg.id, rating }));
      this.toast.success('Thanks for your feedback!', 'Feedback sent');
    } catch {
      this.patch(msg.localId, { feedback: undefined });
    }
  }

  // Helpers ----------------------------------------------------------------------
  private beginAssistant(): string {
    this.busy.set(true);
    this.statusText.set(null);
    const id = localId();
    this.push({ localId: id, id: null, role: 'assistant', content: '', blocks: [], createdAt: new Date().toISOString(), streaming: true });
    return id;
  }

  private subscribeStreaming(conversationId: string, placeholder: string): Subscription {
    const subs = new Subscription();
    subs.add(this.hub.status$(conversationId).subscribe((e) => this.statusText.set(e.text)));
    subs.add(
      this.hub.delta$(conversationId).subscribe((e) => {
        this.messages.update((list) =>
          list.map((m) => (m.localId === placeholder ? { ...m, content: m.content + (e.text ?? '') } : m)),
        );
      }),
    );
    subs.add(this.hub.error$(conversationId).subscribe((e) => this.statusText.set(e.message)));
    return subs;
  }

  private completeAssistant(placeholder: string, response: ChatResponse): void {
    this.workflowState.set(response.workflowState);
    if (response.isDemo) this.conversationIsDemo.set(true);
    this.patch(placeholder, {
      id: response.messageId,
      content: response.message ?? '',
      blocks: response.blocks ?? [],
      streaming: false,
      createdAt: new Date().toISOString(),
    });
    this.touchConversation(response);
  }

  private failAssistant(placeholder: string, error: string, retry: RetryAction): void {
    this.messages.update((list) =>
      list.map((m) =>
        m.localId === placeholder ? { ...m, streaming: false, content: '', error, retry } : m,
      ),
    );
  }

  private touchConversation(response: ChatResponse): void {
    const exists = this.conversations().some((c) => c.id === response.conversationId);
    if (!exists) {
      void this.loadConversations();
      return;
    }
    this.conversations.update((list) =>
      list
        .map((c) =>
          c.id === response.conversationId
            ? { ...c, workflowState: response.workflowState, lastActivityAt: new Date().toISOString(), preview: response.message?.slice(0, 120) ?? c.preview }
            : c,
        )
        .sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt)),
    );
  }

  private push(msg: ChatMessageVm): void {
    this.messages.update((list) => [...list, msg]);
  }

  private patch(id: string, changes: Partial<ChatMessageVm>): void {
    this.messages.update((list) => list.map((m) => (m.localId === id ? { ...m, ...changes } : m)));
  }
}
