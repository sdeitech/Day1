import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
  /** Shown on screen only; never sent back to the API (blocked messages and guardrail notices). */
  local?: 'blocked' | 'notice' | 'rejected';
}
interface ChatResponse { reply: string; blocked: boolean; notice?: string; }

const API_URL = 'http://localhost:5080/api/chat';

@Component({
  selector: 'app-root',
  template: `
    <main>
      <header>
        <h1>Chat</h1>
        <button class="clear" (click)="clear()" [disabled]="loading() || !messages().length">New chat</button>
      </header>

      <section class="log" #log>
        @if (!messages().length) {
          <p class="empty">Say hello to start the conversation.</p>
        }
        @for (m of messages(); track $index) {
          @switch (m.local) {
            @case ('notice') { <div class="notice">🔒 {{ m.text }}</div> }
            @case ('blocked') { <div class="msg blocked">⛔ {{ m.text }}</div> }
            @case ('rejected') { <div class="msg user struck" title="Not sent">{{ m.text }}</div> }
            @default { <div class="msg" [class.user]="m.role === 'user'">{{ m.text }}</div> }
          }
        }
        @if (loading()) { <div class="msg typing">Thinking…</div> }
        @if (error()) { <p class="error">{{ error() }}</p> }
      </section>

      <form (submit)="send($event)">
        <textarea #box rows="2" [value]="draft()" (input)="draft.set(box.value)"
                  (keydown.enter)="onEnter($event)"
                  placeholder="Type a message… (Enter to send, Shift+Enter for a new line)"
                  [disabled]="loading()"></textarea>
        <button type="submit" [disabled]="loading() || !draft().trim()">Send</button>
      </form>
    </main>
  `,
  styles: `
    :host { display: block; height: 100vh; }
    main { max-width: 760px; height: 100%; margin: 0 auto; padding: 1rem; box-sizing: border-box;
           display: flex; flex-direction: column; font-family: system-ui, sans-serif; }
    header { display: flex; align-items: center; justify-content: space-between; }
    h1 { margin: .5rem 0; }
    .log { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: .6rem; padding: 1rem 0; }
    .empty { color: #888; text-align: center; margin-top: 3rem; }
    .msg { max-width: 80%; padding: .6rem .9rem; border-radius: 12px; background: #f1f3f5;
           white-space: pre-wrap; line-height: 1.5; align-self: flex-start; }
    .msg.user { background: #2b59c3; color: #fff; align-self: flex-end; }
    .typing { color: #888; font-style: italic; }
    .error { color: #b00020; }
    .msg.blocked { background: #fdecea; color: #8a1c1c; border: 1px solid #f5c2c0; }
    .msg.struck { opacity: .55; text-decoration: line-through; }
    .notice { align-self: flex-end; font-size: .8rem; color: #555; margin-top: -.3rem; }
    form { display: flex; gap: .5rem; }
    textarea { flex: 1; padding: .7rem; font: inherit; border: 1px solid #bbb; border-radius: 8px; resize: none; }
    button { padding: .6rem 1.1rem; font-size: 1rem; border: 0; border-radius: 8px;
             background: #2b59c3; color: #fff; cursor: pointer; }
    button.clear { background: #e9ecef; color: #333; font-size: .9rem; }
    button:disabled { opacity: .5; cursor: default; }
  `,
})
export class App {
  private http = inject(HttpClient);
  private log = viewChild<ElementRef<HTMLElement>>('log');
  private box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  /** Sets the draft and the textarea together (a fast type-then-Enter can skip the [value] update). */
  private setDraft(text: string) {
    this.draft.set(text);
    const el = this.box()?.nativeElement;
    if (el) el.value = text;
  }

  protected messages = signal<ChatMessage[]>([]);
  protected draft = signal('');
  protected loading = signal(false);
  protected error = signal('');

  onEnter(event: Event) {
    if ((event as KeyboardEvent).shiftKey) return;
    this.send(event);
  }

  send(event: Event) {
    event.preventDefault();
    const text = this.draft().trim();
    if (!text || this.loading()) return;

    this.messages.update(list => [...list, { role: 'user', text }]);
    this.setDraft('');
    this.error.set('');
    this.loading.set(true);
    this.scrollDown();

    // Only real conversation turns go to the API; blocked/notice items stay on screen only.
    const history = this.messages()
      .filter(m => !m.local)
      .map(m => ({ role: m.role, text: m.text }));

    this.http.post<ChatResponse>(API_URL, { messages: history }).subscribe({
      next: r => {
        this.messages.update(list => {
          const updated = [...list];
          if (r.blocked) {
            // Keep the user's message visible but crossed out, and leave it out of future requests.
            updated[updated.length - 1] = { ...updated[updated.length - 1], local: 'rejected' };
            updated.push({ role: 'assistant', text: r.reply, local: 'blocked' });
          } else {
            if (r.notice) updated.push({ role: 'assistant', text: r.notice, local: 'notice' });
            updated.push({ role: 'assistant', text: r.reply });
          }
          return updated;
        });
        this.loading.set(false);
        this.scrollDown();
      },
      error: (e: HttpErrorResponse) => {
        // Drop the unanswered message and put it back in the box so it can be resent.
        this.messages.update(list => list.slice(0, -1));
        this.setDraft(text);
        this.error.set(e.error?.detail ?? e.message);
        this.loading.set(false);
      },
    });
  }

  clear() {
    this.messages.set([]);
    this.error.set('');
  }

  private scrollDown() {
    setTimeout(() => {
      const el = this.log()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
}
