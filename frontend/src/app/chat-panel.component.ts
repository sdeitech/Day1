import { DatePipe, NgClass } from '@angular/common';
import { AfterViewChecked, Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BookingStore } from './booking-store.service';

@Component({
  selector: 'app-chat-panel',
  standalone: true,
  imports: [FormsModule, DatePipe, NgClass],
  template: `
    <header class="head">
      <div class="title">
        <span class="logo">✦</span>
        <div>
          <h1>Universal Booking Agent</h1>
          <small>
            @if (store.mode()) { engine: <b>{{ store.mode() === 'mock' ? 'Mock LLM (offline)' : store.mode() }}</b> }
            @else { one chat for every business }
          </small>
        </div>
      </div>
      <div class="controls">
        <select [ngModel]="store.activeDomainId()" (ngModelChange)="store.selectDomain(+$event)" aria-label="Business">
          @for (d of store.domains(); track d.id) { <option [value]="d.id">{{ d.name }} · {{ d.category }}</option> }
        </select>
        <button class="ghost" (click)="newChat()" title="Start a new conversation">New chat</button>
      </div>
    </header>

    <div class="messages" #scroller>
      @for (m of store.activeChat()?.messages ?? []; track $index) {
        <div class="row" [ngClass]="m.role">
          <div class="bubble" [class.error]="m.error">
            <div class="text">{{ m.text }}</div>
            @if (m.booking) {
              <div class="booking-chip">
                {{ m.booking.status === 'Cancelled' ? '🚫' : '✅' }} {{ m.booking.reference }} · {{ m.booking.status }}
              </div>
            }
            @if (m.toolCalls?.length) {
              <details class="tools">
                <summary>🔧 {{ m.toolCalls!.length }} tool call{{ m.toolCalls!.length > 1 ? 's' : '' }}</summary>
                @for (t of m.toolCalls!; track $index) {
                  <div class="tool"><b>{{ t.name }}</b><code>{{ t.arguments }}</code><code class="res">→ {{ t.result }}</code></div>
                }
              </details>
            }
            <time>{{ m.time | date: 'shortTime' }}</time>
          </div>
        </div>
      }
      @if (store.typing()) {
        <div class="row assistant"><div class="bubble typing"><i></i><i></i><i></i></div></div>
      }
    </div>

    <div class="chips">
      @for (p of store.activeDomain()?.quickPrompts ?? []; track p) {
        <button class="chip" (click)="store.send(p)" [disabled]="store.typing()">{{ p }}</button>
      }
    </div>

    <form class="composer" (ngSubmit)="submit()">
      <input name="msg" [(ngModel)]="draft" placeholder="Type a message…" autocomplete="off" [disabled]="store.typing()" />
      <button type="submit" [disabled]="store.typing() || !draft().trim()">Send</button>
    </form>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100%; min-height: 0; background: #fff; }
    .head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid #e8eaf0; flex-wrap: wrap; }
    .title { display: flex; gap: 12px; align-items: center; }
    .logo { width: 38px; height: 38px; border-radius: 12px; background: linear-gradient(135deg,#6366f1,#8b5cf6); color: #fff; display: grid; place-items: center; font-size: 18px; }
    h1 { font-size: 16px; margin: 0; } small { color: #6b7280; }
    .controls { display: flex; gap: 8px; }
    select, .ghost { border: 1px solid #d5d9e4; background: #fff; border-radius: 10px; padding: 8px 10px; font: inherit; font-size: 14px; }
    .ghost { cursor: pointer; } .ghost:hover { background: #f3f4f8; }
    .messages { flex: 1; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; gap: 10px; background: #f7f8fc; min-height: 0; }
    .row { display: flex; } .row.user { justify-content: flex-end; }
    .bubble { max-width: 82%; padding: 10px 14px; border-radius: 16px; font-size: 14.5px; line-height: 1.45; box-shadow: 0 1px 2px rgba(0,0,0,.05); }
    .assistant .bubble { background: #fff; border: 1px solid #e8eaf0; border-top-left-radius: 4px; }
    .user .bubble { background: linear-gradient(135deg,#6366f1,#7c3aed); color: #fff; border-top-right-radius: 4px; }
    .bubble.error { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
    .text { white-space: pre-wrap; word-break: break-word; }
    time { display: block; font-size: 11px; opacity: .55; margin-top: 4px; text-align: right; }
    .booking-chip { margin-top: 8px; display: inline-block; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; border-radius: 999px; padding: 3px 10px; font-size: 12.5px; font-weight: 600; }
    .tools { margin-top: 8px; font-size: 12px; color: #6b7280; }
    .tools summary { cursor: pointer; }
    .tool { margin-top: 6px; padding: 6px 8px; background: #f3f4f8; border-radius: 8px; display: grid; gap: 2px; }
    .tool code { display: block; font-size: 11px; white-space: pre-wrap; word-break: break-all; max-height: 90px; overflow: auto; }
    .tool .res { color: #4338ca; }
    .typing { display: flex; gap: 4px; padding: 14px 16px; }
    .typing i { width: 7px; height: 7px; border-radius: 50%; background: #9ca3af; animation: b 1.2s infinite ease-in-out; }
    .typing i:nth-child(2) { animation-delay: .15s; } .typing i:nth-child(3) { animation-delay: .3s; }
    @keyframes b { 0%,60%,100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-5px); opacity: 1; } }
    .chips { display: flex; gap: 8px; padding: 10px 18px 0; flex-wrap: wrap; border-top: 1px solid #e8eaf0; }
    .chip { border: 1px solid #c7d2fe; background: #eef2ff; color: #3730a3; border-radius: 999px; padding: 6px 12px; font-size: 12.5px; cursor: pointer; }
    .chip:hover:not(:disabled) { background: #e0e7ff; } .chip:disabled { opacity: .5; cursor: default; }
    .composer { display: flex; gap: 8px; padding: 12px 18px 16px; }
    .composer input { flex: 1; border: 1px solid #d5d9e4; border-radius: 12px; padding: 11px 14px; font: inherit; outline: none; }
    .composer input:focus { border-color: #6366f1; box-shadow: 0 0 0 3px rgba(99,102,241,.15); }
    .composer button { border: 0; background: #4f46e5; color: #fff; border-radius: 12px; padding: 0 20px; font-weight: 600; cursor: pointer; }
    .composer button:disabled { background: #a5b4fc; cursor: default; }
  `],
})
export class ChatPanelComponent implements AfterViewChecked {
  store = inject(BookingStore);
  draft = signal('');
  @ViewChild('scroller') private scroller?: ElementRef<HTMLElement>;
  private lastCount = -1;

  submit(): void {
    const text = this.draft();
    this.draft.set('');
    this.store.send(text);
  }

  newChat(): void {
    const id = this.store.activeDomainId();
    if (id != null) this.store.resetChat(id);
  }

  ngAfterViewChecked(): void {
    const el = this.scroller?.nativeElement;
    const count = (this.store.activeChat()?.messages.length ?? 0) + (this.store.typing() ? 1 : 0);
    if (el && count !== this.lastCount) {
      this.lastCount = count;
      el.scrollTop = el.scrollHeight;
    }
  }
}
