import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { Booking, ChatMessage, ChatState, Domain } from './models';

function newSessionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? 'sess-' + Math.random().toString(36).slice(2);
}

/** Central signal-based state: domains, per-domain conversations and the live bookings list. */
@Injectable({ providedIn: 'root' })
export class BookingStore {
  private api = inject(ApiService);

  readonly domains = signal<Domain[]>([]);
  readonly activeDomainId = signal<number | null>(null);
  readonly bookings = signal<Booking[]>([]);
  readonly typing = signal(false);
  readonly mode = signal<string>('');
  readonly backendError = signal<string | null>(null);
  /** references that just appeared / changed (used to flash them in the dashboard) */
  readonly highlighted = signal<Set<string>>(new Set());

  private loaded = false;
  private readonly chats =signal<Record<number, ChatState>>({});

  readonly activeDomain = computed(() => this.domains().find(d => d.id === this.activeDomainId()) ?? null);
  readonly activeChat = computed<ChatState | null>(() => {
    const id = this.activeDomainId();
    return id == null ? null : this.chats()[id] ?? null;
  });

  init(): void {
    this.api.getDomains().subscribe({
      next: domains => {
        this.backendError.set(null);
        this.domains.set(domains);
        if (domains.length) this.selectDomain(domains[0].id);
      },
      error: () => this.backendError.set('Cannot reach the API at http://localhost:5080. Is the backend running?'),
    });
    this.refreshBookings();
    setInterval(() => this.refreshBookings(), 4000); // keeps the dashboard in sync
  }

  selectDomain(id: number): void {
    this.activeDomainId.set(id);
    if (!this.chats()[id]) this.resetChat(id);
  }

  resetChat(domainId: number): void {
    const domain = this.domains().find(d => d.id === domainId);
    const greeting: ChatMessage = {
      role: 'assistant',
      time: new Date(),
      text: `Hi! I'm the booking assistant for ${domain?.name ?? 'this business'}. How can I help you today?`,
    };
    this.chats.update(c => ({
      ...c,
      [domainId]: { sessionId: newSessionId(), messages: [greeting], collected: {}, missing: domain?.requiredFields.map(f => f.key) ?? [] },
    }));
  }

  refreshBookings(): void {
    this.api.getBookings().subscribe({
      next: list => {
        this.backendError.set(null);
        const prev = new Map(this.bookings().map(b => [b.reference, b.updatedAt + b.status]));
        const changed = this.loaded
          ? list.filter(b => prev.get(b.reference) !== b.updatedAt + b.status).map(b => b.reference) : [];
        this.loaded = true;
        this.bookings.set(list);
        if (changed.length) this.flash(changed);
      },
      error: () => this.backendError.set('Cannot reach the API at http://localhost:5080. Is the backend running?'),
    });
  }

  send(text: string): void {
    const domainId = this.activeDomainId();
    const chat = this.activeChat();
    text = text.trim();
    if (domainId == null || !chat || !text || this.typing()) return;

    this.pushMessage(domainId, { role: 'user', text, time: new Date() });
    this.typing.set(true);

    this.api.chat(chat.sessionId, domainId, text).subscribe({
      next: res => {
        this.mode.set(res.mode);
        this.pushMessage(domainId, {
          role: 'assistant', text: res.reply, time: new Date(), toolCalls: res.toolCalls, booking: res.booking,
        });
        this.chats.update(c => ({
          ...c,
          [domainId]: { ...c[domainId], collected: res.collectedFields, missing: res.missingFields },
        }));
        if (res.booking) this.flash([res.booking.reference]);
        this.typing.set(false);
        this.refreshBookings();
      },
      error: err => {
        this.pushMessage(domainId, {
          role: 'assistant', time: new Date(), error: true,
          text: 'Sorry, something went wrong talking to the server' + (err?.error?.error ? `: ${err.error.error}` : '.'),
        });
        this.typing.set(false);
      },
    });
  }

  private pushMessage(domainId: number, msg: ChatMessage): void {
    this.chats.update(c => ({ ...c, [domainId]: { ...c[domainId], messages: [...c[domainId].messages, msg] } }));
  }

  private flash(refs: string[]): void {
    this.highlighted.update(s => new Set([...s, ...refs]));
    setTimeout(() => this.highlighted.update(s => new Set([...s].filter(r => !refs.includes(r)))), 3500);
  }
}
