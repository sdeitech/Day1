import { Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { AppState } from './app-state.service';

@Component({
  selector: 'app-chat-panel',
  standalone: true,
  imports: [DatePipe],
  template: `
    <section class="panel">
      <header class="panel-head">
        <div class="picker">
          <label for="domain">Business</label>
          <select id="domain" (change)="state.selectDomain(+$any($event.target).value)">
            @for (d of state.domains(); track d.id) {
              <option [value]="d.id" [selected]="d.id === state.selectedDomainId()">{{ d.name }} ({{ d.category }})</option>
            }
          </select>
        </div>
        <button class="ghost" (click)="state.resetChat()" title="Start a new conversation">New chat</button>
      </header>

      <div class="messages" #scroller>
        @for (m of state.messages(); track $index) {
          <div class="row" [class.mine]="m.role === 'user'">
            <div class="bubble" [class.user]="m.role === 'user'" [class.error]="m.error">
              {{ m.text }}
              <span class="time">{{ m.time | date: 'shortTime' }}</span>
            </div>
          </div>
        }
        @if (state.typing()) {
          <div class="row">
            <div class="bubble typing" aria-label="Assistant is typing"><i></i><i></i><i></i></div>
          </div>
        }
      </div>

      <div class="chips">
        @for (p of state.activeDomain()?.quickPrompts ?? []; track p) {
          <button class="chip" (click)="state.send(p)" [disabled]="state.typing()">{{ p }}</button>
        }
      </div>

      <form class="composer" (submit)="submit($event)">
        <input
          type="text"
          placeholder="Type your message..."
          autocomplete="off"
          [value]="draft()"
          (input)="draft.set($any($event.target).value)"
          [disabled]="state.typing()" />
        <button type="submit" class="primary" [disabled]="state.typing() || !draft().trim()">Send</button>
      </form>
    </section>
  `,
  styles: [`
    :host { display: block; min-height: 0; height: 100%; }
    .panel { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--card); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
    .panel-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; padding: 14px 16px; border-bottom: 1px solid var(--line); }
    .picker { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
    label { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
    select { padding: 9px 10px; border: 1px solid var(--line); border-radius: 8px; font: inherit; background: #fff; }
    .messages { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 10px; background: #f8fafc; }
    .row { display: flex; }
    .row.mine { justify-content: flex-end; }
    .bubble { max-width: 82%; padding: 10px 13px; border-radius: 14px 14px 14px 4px; background: #fff; border: 1px solid var(--line); white-space: pre-wrap; line-height: 1.45; font-size: 14px; }
    .bubble.user { background: var(--brand); color: #fff; border-color: var(--brand); border-radius: 14px 14px 4px 14px; }
    .bubble.error { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
    .time { display: block; margin-top: 4px; font-size: 10px; opacity: .55; text-align: right; }
    .typing { display: flex; gap: 4px; padding: 14px; }
    .typing i { width: 7px; height: 7px; border-radius: 50%; background: #94a3b8; animation: bounce 1.2s infinite; }
    .typing i:nth-child(2) { animation-delay: .15s; } .typing i:nth-child(3) { animation-delay: .3s; }
    @keyframes bounce { 0%, 60%, 100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-5px); opacity: 1; } }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 16px 0; }
    .chip { border: 1px solid var(--brand-soft-line); background: var(--brand-soft); color: var(--brand-dark); padding: 6px 12px; border-radius: 999px; font-size: 12.5px; cursor: pointer; }
    .chip:hover:not(:disabled) { background: #dbeafe; }
    .chip:disabled { opacity: .5; cursor: default; }
    .composer { display: flex; gap: 8px; padding: 12px 16px 16px; }
    .composer input { flex: 1; padding: 11px 13px; border: 1px solid var(--line); border-radius: 10px; font: inherit; }
    .composer input:focus, select:focus { outline: 2px solid var(--brand-soft-line); border-color: var(--brand); }
    .primary { background: var(--brand); color: #fff; border: 0; padding: 0 20px; border-radius: 10px; font-weight: 600; cursor: pointer; }
    .primary:disabled { opacity: .5; cursor: default; }
    .ghost { background: #fff; border: 1px solid var(--line); padding: 9px 12px; border-radius: 8px; cursor: pointer; font: inherit; }
    .ghost:hover { background: #f1f5f9; }
  `]
})
export class ChatPanelComponent {
  state = inject(AppState);
  draft = signal('');
  private scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  constructor() {
    // keep the newest message in view
    effect(() => {
      this.state.messages();
      this.state.typing();
      setTimeout(() => {
        const el = this.scroller()?.nativeElement;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
  }

  submit(ev: Event): void {
    ev.preventDefault();
    const text = this.draft();
    if (!text.trim()) return;
    this.draft.set('');
    this.state.send(text);
  }
}
