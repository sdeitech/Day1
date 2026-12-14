import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AgentEvent } from '../models/agent-event.interface';

/** Error the backend refused with (e.g. 409 "still working"), as opposed to a network failure. */
export class ChatRequestError extends Error {}

/**
 * Sends one message and streams the agent's live progress.
 * Uses fetch + ReadableStream: the backend answers a POST with server-sent events,
 * which neither EventSource (GET only) nor HttpClient can read incrementally.
 */
@Injectable({ providedIn: 'root' })
export class ChatStreamService {
  send(sessionId: string, text: string): Observable<AgentEvent> {
    return new Observable<AgentEvent>((subscriber) => {
      const controller = new AbortController();

      (async () => {
        const res = await fetch(`${environment.apiUrl}chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, text }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new ChatRequestError(data.error ?? `Request failed (${res.status}).`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let cut: number;
          while ((cut = buffer.indexOf('\n\n')) >= 0) {
            const chunk = buffer.slice(0, cut);
            buffer = buffer.slice(cut + 2);
            const data = chunk
              .split('\n')
              .filter((l) => l.startsWith('data: '))
              .map((l) => l.slice(6))
              .join('\n');
            if (data) subscriber.next(JSON.parse(data) as AgentEvent);
          }
        }
        subscriber.complete();
      })().catch((err: unknown) => {
        if (controller.signal.aborted) return;
        subscriber.error(err);
      });

      return () => controller.abort();
    });
  }
}
