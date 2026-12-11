import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { FormControl, Validators } from '@angular/forms';
import { Observable, Subject, finalize, of, switchMap, takeUntil } from 'rxjs';
import { AgentApiService } from '../core/agent-api.service';
import { toUserFacingError } from '../core/api-error';
import { AuthService } from '../core/auth.service';
import { AgentReply, AgentStep, ConversationView, PendingAction } from '../core/models';

export interface ChatItem {
  id: number;
  kind: 'user' | 'assistant' | 'error';
  /** Safety guidance: shown prominently, never as an ordinary chat bubble. */
  emergency?: boolean;
  text: string;
  steps?: AgentStep[];
  /** Set on errors where the request definitely did not complete, so sending it again is safe. */
  retryText?: string;
}

/** Errors that mean our view is out of date; we reload the conversation instead of guessing. */
const RESYNC_CODES = new Set(['ACTION_PENDING', 'ACTION_ALREADY_RESOLVED', 'CONVERSATION_BUSY', 'TIMEOUT', 'NETWORK']);

@Component({
  selector: 'app-chat',
  templateUrl: './chat.component.html',
  styleUrls: ['./chat.component.css']
})
export class ChatComponent implements OnInit, OnDestroy {
  readonly maxLength = 2000;
  readonly draft = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(this.maxLength)]
  });
  readonly suggestions = [
    'Book a cardiologist for tomorrow morning',
    'Send roses to my wife on Friday',
    'Show my appointments',
    'Explain what an API is in two sentences'
  ];

  items: ChatItem[] = [];
  pending: PendingAction | null = null;
  busy = false;
  loading = true;

  @ViewChild('scroller') private scroller?: ElementRef<HTMLElement>;

  private conversationId: string | null = null;
  private nextId = 1;
  private readonly destroy$ = new Subject<void>();

  constructor(private readonly api: AgentApiService, private readonly auth: AuthService) {}

  get displayName(): string {
    return this.auth.displayName;
  }

  /** First letter of the signed-in name, for the avatar. */
  get initial(): string {
    return (this.auth.displayName.trim().charAt(0) || '?').toUpperCase();
  }

  /** Doctors get a shortcut to their schedule. The API re-checks the account on every doctor call. */
  get isDoctor(): boolean {
    return this.auth.isDoctor === true;
  }

  get canSend(): boolean {
    return !this.busy && !this.loading && !this.pending && this.draft.valid && this.draft.value.trim().length > 0;
  }

  ngOnInit(): void {
    const saved = sessionStorage.getItem(this.storageKey);
    if (!saved) {
      this.loading = false;
      return;
    }
    this.conversationId = saved;
    this.reload();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  onEnter(event: Event): void {
    const keyboard = event as KeyboardEvent;
    if (!keyboard.shiftKey) {
      keyboard.preventDefault();
      this.send();
    }
  }

  useSuggestion(text: string): void {
    this.draft.setValue(text);
    this.send();
  }

  send(): void {
    if (!this.canSend) {
      return;
    }
    const text = this.draft.value.trim();
    this.draft.reset('');
    this.push({ kind: 'user', text });
    this.runTurn(text);
  }

  retry(item: ChatItem): void {
    if (this.busy || !item.retryText) {
      return;
    }
    this.items = this.items.filter(i => i.id !== item.id);
    this.runTurn(item.retryText);
  }

  resolve(approve: boolean): void {
    const action = this.pending;
    const conversationId = this.conversationId;
    if (!action || !conversationId || this.busy) {
      return;
    }
    this.busy = true;
    this.api
      .resolve(conversationId, action.id, approve)
      .pipe(finalize(() => (this.busy = false)), takeUntil(this.destroy$))
      .subscribe({
        next: reply => {
          this.pending = null;
          this.showReply(reply);
        },
        // On any failure the truth lives on the server (it may or may not have run), so reload, then explain.
        error: err => this.fail(err, undefined, true)
      });
  }

  newConversation(): void {
    if (this.busy) {
      return;
    }
    sessionStorage.removeItem(this.storageKey);
    this.conversationId = null;
    this.items = [];
    this.pending = null;
    this.draft.reset('');
  }

  logout(): void {
    this.auth.logout();
  }

  trackById(_: number, item: ChatItem): number {
    return item.id;
  }

  // ------------------------------------------------------------------ internals

  private get storageKey(): string {
    return `booking-agent.conversation.${this.auth.userId ?? 'anonymous'}`;
  }

  private runTurn(text: string): void {
    this.busy = true;
    this.ensureConversation()
      .pipe(
        switchMap(id => this.api.send(id, text)),
        finalize(() => (this.busy = false)),
        takeUntil(this.destroy$)
      )
      .subscribe({
        next: reply => this.showReply(reply),
        error: err => this.fail(err, text, false)
      });
  }

  private ensureConversation(): Observable<string> {
    if (this.conversationId) {
      return of(this.conversationId);
    }
    return this.api.start().pipe(
      switchMap(id => {
        this.conversationId = id;
        sessionStorage.setItem(this.storageKey, id);
        return of(id);
      })
    );
  }

  private showReply(reply: AgentReply): void {
    if (reply.text) {
      this.push({ kind: 'assistant', text: reply.text, steps: reply.steps, emergency: reply.isEmergency === true });
    }
    this.pending = reply.pendingAction;
    if (this.pending) {
      this.scrollSoon(); // a card-only reply pushes no message, so scroll explicitly to keep Approve/Decline visible
    }
  }

  private fail(err: unknown, retryText: string | undefined, resyncAlways: boolean): void {
    const info = toUserFacingError(err);
    const resync = resyncAlways || RESYNC_CODES.has(info.code);
    // A timeout or dropped connection may still have been processed: never auto-resend, just re-read the state.
    const safeToRetry = info.retryable && !!retryText && info.code !== 'TIMEOUT' && info.code !== 'NETWORK';
    const showError = () => this.push({ kind: 'error', text: info.message, retryText: safeToRetry ? retryText : undefined });

    if (resync && this.conversationId) {
      this.reload(showError);
    } else {
      showError();
    }
  }

  private reload(after?: () => void): void {
    const id = this.conversationId;
    if (!id) {
      this.loading = false;
      after?.();
      return;
    }
    this.loading = true;
    this.api
      .get(id)
      .pipe(finalize(() => (this.loading = false)), takeUntil(this.destroy$))
      .subscribe({
        next: view => {
          this.applyView(view);
          after?.();
        },
        error: err => {
          if (toUserFacingError(err).code === 'NOT_FOUND') {
            this.newConversation();
          } else {
            this.push({ kind: 'error', text: toUserFacingError(err).message });
          }
          after?.();
        }
      });
  }

  private applyView(view: ConversationView): void {
    this.items = view.messages.map(m => ({ id: this.nextId++, kind: m.role, text: m.text, emergency: m.isEmergency === true }));
    this.pending = view.pendingAction;
    this.scrollSoon();
  }

  private push(item: Omit<ChatItem, 'id'>): void {
    this.items = [...this.items, { ...item, id: this.nextId++ }];
    this.scrollSoon();
  }

  private scrollSoon(): void {
    setTimeout(() => {
      const el = this.scroller?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }
}
