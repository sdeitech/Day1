import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from './api.service';
import { Booking, BusinessDomain, ChatMessage, LlmStatus, ToolLogEntry } from './models';

const newSessionId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `s-${Date.now()}-${Math.random()}`;

/** Single source of truth for the chat + dashboard, built on signals. */
@Injectable({ providedIn: 'root' })
export class AppState {
  private api = inject(ApiService);

  readonly domains = signal<BusinessDomain[]>([]);
  readonly selectedDomainId = signal<number | null>(null);
  readonly activeDomain = computed(() => this.domains().find(d => d.id === this.selectedDomainId()) ?? null);

  readonly sessionId = signal(newSessionId());
  readonly messages = signal<ChatMessage[]>([]);
  readonly typing = signal(false);

  readonly bookings = signal<Booking[]>([]);
  readonly highlighted = signal<Set<number>>(new Set());
  readonly collected = signal<Record<string, string>>({});
  readonly toolLog = signal<ToolLogEntry[]>([]);
  readonly status = signal<LlmStatus | null>(null);
  readonly apiOnline = signal(true);

  private seen = new Map<number, string>();
  private firstLoad = true;

  /** The active domain's required fields, each with the value the agent has collected so far (or null). */
  readonly fieldProgress = computed(() => {
    const d = this.activeDomain();
    const got = this.collected();
    const lower = new Map(Object.entries(got).map(([k, v]) => [k.toLowerCase(), v]));
    return (d?.requiredFields ?? []).map(f => ({ field: f, value: lower.get(f.key.toLowerCase()) ?? null }));
  });
  readonly filledCount = computed(() => this.fieldProgress().filter(x => x.value !== null).length);

  init(): void {
    this.api.getStatus().subscribe({ next: s => this.status.set(s), error: () => this.apiOnline.set(false) });
    this.api.getDomains().subscribe({
      next: list => {
        this.apiOnline.set(true);
        this.domains.set(list);
        if (list.length) this.selectDomain(list[0].id);
      },
      error: () => this.apiOnline.set(false)
    });
    this.refreshBookings();
    // keeps the dashboard in sync even with changes made outside this chat (Swagger, other tabs)
    setInterval(() => this.refreshBookings(), 3000);
  }

  selectDomain(id: number): void {
    this.selectedDomainId.set(id);
    this.resetChat();
  }

  resetChat(): void {
    const d = this.activeDomain();
    this.sessionId.set(newSessionId());
    this.collected.set({});
    this.typing.set(false);
    this.messages.set(d ? [{
      role: 'assistant',
      time: new Date(),
      text: `Hi! Welcome to ${d.name}. How can I help you today? Try one of the suggestions below or just type a request.`
    }] : []);
  }

  send(text: string): void {
    const msg = text.trim();
    const d = this.activeDomain();
    if (!msg || !d || this.typing()) return;

    this.messages.update(m => [...m, { role: 'user', text: msg, time: new Date() }]);
    this.typing.set(true);

    this.api.chat(this.sessionId(), d.id, msg).subscribe({
      next: res => {
        this.typing.set(false);
        this.apiOnline.set(true);
        this.messages.update(m => [...m, { role: 'assistant', text: res.reply, time: new Date() }]);
        this.collected.set(res.collectedFields ?? {});
        if (res.toolCalls?.length) {
          const at = new Date();
          this.toolLog.update(l => [...res.toolCalls.map(t => ({ ...t, at })).reverse(), ...l].slice(0, 30));
        }
        if (res.booking) this.refreshBookings();
        this.status.update(s => (s ? { ...s, engine: res.engine as LlmStatus['engine'] } : s));
      },
      error: (e: HttpErrorResponse) => {
        this.typing.set(false);
        const offline = e.status === 0;
        this.apiOnline.set(!offline);
        const detail = offline
          ? 'I cannot reach the booking API at http://localhost:5080. Is the backend running?'
          : `Something went wrong: ${e.error?.error ?? e.message}`;
        this.messages.update(m => [...m, { role: 'assistant', text: detail, time: new Date(), error: true }]);
      }
    });
  }

  refreshBookings(): void {
    this.api.getBookings().subscribe({
      next: list => {
        this.apiOnline.set(true);
        const changed = new Set<number>();
        for (const b of list) {
          const sig = `${b.status}|${b.updatedAt ?? ''}|${b.scheduledDateTime}`;
          if (!this.firstLoad && this.seen.get(b.id) !== sig) changed.add(b.id);
          this.seen.set(b.id, sig);
        }
        this.firstLoad = false;
        this.bookings.set(list);
        if (changed.size) {
          this.highlighted.update(s => new Set([...s, ...changed]));
          setTimeout(() => this.highlighted.update(s => {
            const n = new Set(s);
            changed.forEach(id => n.delete(id));
            return n;
          }), 4000);
        }
      },
      error: () => this.apiOnline.set(false)
    });
  }
}
