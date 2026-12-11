import { Injectable, NgZone, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import {
  HttpTransportType,
  HubConnection,
  HubConnectionBuilder,
  HubConnectionState,
  LogLevel,
} from '@microsoft/signalr';
import { Observable, Subject, filter, firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ChatResponse, HubErrorEvent, HubTextEvent } from '../models';
import { apiUrl } from '../utils/api-url';
import { AuthService } from './auth.service';
import { ChatApiService } from './chat-api.service';

export type HubStatus = 'disconnected' | 'connecting' | 'connected' | 'unavailable';

/** Thrown when a turn fails; carries a user-facing message. */
export class ChatTurnError extends Error {
  constructor(message: string, override readonly cause?: unknown) {
    super(message);
    this.name = 'ChatTurnError';
  }
}

/**
 * Wraps the SignalR chat hub (`/hubs/chat`). Streaming events (`status`, `delta`, `error`) are exposed
 * as observables filtered per conversation. When the hub cannot be reached the REST endpoint is used.
 */
@Injectable({ providedIn: 'root' })
export class ChatHubService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ChatApiService);
  private readonly zone = inject(NgZone);

  private connection: HubConnection | null = null;
  private starting: Promise<boolean> | null = null;
  /** After a failed start we stop retrying for a while and use REST. */
  private unavailableUntil = 0;

  private readonly statusEvents = new Subject<HubTextEvent>();
  private readonly deltaEvents = new Subject<HubTextEvent>();
  private readonly errorEvents = new Subject<HubErrorEvent>();
  private readonly completedEvents = new Subject<ChatResponse>();

  readonly state = signal<HubStatus>('disconnected');

  status$(conversationId: string): Observable<HubTextEvent> {
    return this.statusEvents.pipe(filter((e) => sameId(e.conversationId, conversationId)));
  }

  delta$(conversationId: string): Observable<HubTextEvent> {
    return this.deltaEvents.pipe(filter((e) => sameId(e.conversationId, conversationId)));
  }

  error$(conversationId: string): Observable<HubErrorEvent> {
    return this.errorEvents.pipe(filter((e) => sameId(e.conversationId, conversationId)));
  }

  completed$(conversationId: string): Observable<ChatResponse> {
    return this.completedEvents.pipe(filter((e) => sameId(e.conversationId, conversationId)));
  }

  /**
   * Sends a message for one turn. Uses SignalR (with streaming events) when connected, otherwise
   * falls back to `POST /api/agents/{agentKey}/conversations/{conversationId}/messages`.
   */
  async send(agentKey: string, conversationId: string, message: string): Promise<ChatResponse> {
    const connected = environment.useSignalR && (await this.ensureConnected());
    if (connected && this.connection) {
      try {
        const result = await this.connection.invoke<ChatResponse | null>('SendMessage', agentKey, conversationId, message);
        if (result) return result;
        // Some servers only push `completed`; wait briefly for it.
        return await firstValueFrom(this.completed$(conversationId).pipe(timeout(30_000)));
      } catch (err) {
        if (this.connection.state === HubConnectionState.Connected) {
          throw new ChatTurnError(hubErrorMessage(err), err);
        }
        // Connection dropped mid-turn: fall through to REST.
      }
    }
    try {
      return await firstValueFrom(this.api.sendMessage(agentKey, conversationId, message));
    } catch (err) {
      throw new ChatTurnError(restErrorMessage(err), err);
    }
  }

  async disconnect(): Promise<void> {
    const c = this.connection;
    this.connection = null;
    this.starting = null;
    this.state.set('disconnected');
    if (c) {
      await c.stop().catch(() => undefined);
    }
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.connection?.state === HubConnectionState.Connected) return true;
    if (Date.now() < this.unavailableUntil) return false;
    if (!this.starting) {
      this.starting = this.start().finally(() => (this.starting = null));
    }
    return this.starting;
  }

  private async start(): Promise<boolean> {
    if (!this.auth.isAuthenticated()) return false;
    if (!this.connection) {
      this.connection = this.build();
    }
    if (this.connection.state !== HubConnectionState.Disconnected) {
      return this.connection.state === HubConnectionState.Connected;
    }
    this.state.set('connecting');
    try {
      await withTimeout(this.connection.start(), 8000);
      this.state.set('connected');
      return true;
    } catch {
      this.state.set('unavailable');
      this.unavailableUntil = Date.now() + 60_000;
      const c = this.connection;
      this.connection = null;
      void c?.stop().catch(() => undefined);
      return false;
    }
  }

  private build(): HubConnection {
    const connection = new HubConnectionBuilder()
      .withUrl(apiUrl('/hubs/chat'), {
        accessTokenFactory: () => this.auth.token ?? '',
        transport: HttpTransportType.WebSockets | HttpTransportType.ServerSentEvents | HttpTransportType.LongPolling,
      })
      .withAutomaticReconnect([0, 2000, 5000, 10000])
      .configureLogging(environment.production ? LogLevel.None : LogLevel.Warning)
      .build();

    const run = <T>(subject: Subject<T>) => (payload: T) => this.zone.run(() => subject.next(payload));
    connection.on('status', run(this.statusEvents));
    connection.on('delta', run(this.deltaEvents));
    connection.on('error', run(this.errorEvents));
    connection.on('completed', run(this.completedEvents));

    connection.onreconnecting(() => this.zone.run(() => this.state.set('connecting')));
    connection.onreconnected(() => this.zone.run(() => this.state.set('connected')));
    connection.onclose(() => this.zone.run(() => this.state.set('disconnected')));
    return connection;
  }
}

function sameId(a: string | null | undefined, b: string): boolean {
  return (a ?? '').toLowerCase() === b.toLowerCase();
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function hubErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  // SignalR prefixes server exceptions: "An unexpected error occurred invoking 'SendMessage' on the server. HubException: ..."
  const idx = raw.indexOf('HubException:');
  if (idx >= 0) return raw.slice(idx + 'HubException:'.length).trim();
  return 'The assistant could not process your message. Please try again.';
}

function restErrorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Cannot reach the server. Check your connection and try again.';
    const body: unknown = err.error;
    if (body && typeof body === 'object') {
      const pd = body as { detail?: string; title?: string };
      if (pd.detail || pd.title) return pd.detail ?? pd.title ?? '';
    }
  }
  return 'The assistant could not process your message. Please try again.';
}
