import { Injectable, OnDestroy, effect, inject, signal } from '@angular/core';
import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { AuthService } from '../auth/auth.service';
import { apiUrl } from '../config/app-config';
import { NotificationEvent } from '../models/api.models';
import { ToastService } from '../../shared/toast/toast.service';

/** Maintains the SignalR connection while signed in and surfaces `notification` events as toasts. */
@Injectable({ providedIn: 'root' })
export class NotificationService implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private connection: HubConnection | null = null;

  readonly connected = signal(false);
  readonly history = signal<NotificationEvent[]>([]);

  constructor() {
    effect(() => {
      if (this.auth.isAuthenticated()) void this.start();
      else void this.stop();
    });
  }

  private async start(): Promise<void> {
    if (this.connection) return;
    const conn = new HubConnectionBuilder()
      .withUrl(apiUrl('/hubs/notifications'), { accessTokenFactory: () => this.auth.token() ?? '' })
      .withAutomaticReconnect()
      .configureLogging(LogLevel.Warning)
      .build();
    conn.on('notification', (evt: NotificationEvent) => {
      this.history.update((h) => [evt, ...h].slice(0, 50));
      this.toast.info(evt.message, evt.title);
    });
    conn.onreconnecting(() => this.connected.set(false));
    conn.onreconnected(() => this.connected.set(true));
    conn.onclose(() => this.connected.set(false));
    this.connection = conn;
    try {
      await conn.start();
      this.connected.set(conn.state === HubConnectionState.Connected);
    } catch {
      // Notifications are best-effort; the app works without them.
      this.connected.set(false);
    }
  }

  private async stop(): Promise<void> {
    const c = this.connection;
    this.connection = null;
    this.connected.set(false);
    this.history.set([]);
    if (c) await c.stop().catch(() => undefined);
  }

  ngOnDestroy(): void {
    void this.stop();
  }
}
