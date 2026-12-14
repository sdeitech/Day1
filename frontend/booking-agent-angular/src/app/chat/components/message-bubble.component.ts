import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, input, output, signal } from '@angular/core';
import { UiOptionItem } from '../../core/models/api.models';
import { ChatMessage } from '../chat.service';
import { UiPayloadComponent } from './ui-payload.component';

@Component({
  selector: 'app-message-bubble',
  imports: [UiPayloadComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="msg" [class.user]="message().role === 'user'" [class.assistant]="message().role === 'assistant'">
      <div class="meta sr-only">{{ message().role === 'user' ? 'You said' : 'Assistant said' }}</div>
      @if (message().content && message().ui?.type !== 'error') {
        <div class="bubble">
          @if (revealing()) {
            <span class="sr-only">{{ message().content }}</span>
            <span aria-hidden="true">{{ shown() }}</span>
          } @else {
            {{ message().content }}
          }
        </div>
      }
      @if (message().ui; as ui) {
        @if (!revealing()) {
          <app-ui-payload
            [ui]="ui"
            [active]="active()"
            [busy]="busy()"
            [resolvedActions]="resolvedActions()"
            (select)="select.emit($event)"
            (add)="add.emit($event)"
            (respond)="respond.emit($event)"
            (retry)="retry.emit()"
          />
        }
      }
    </article>
  `,
  styles: `
    .msg { display: flex; flex-direction: column; max-width: 100%; margin: 10px 0; }
    .msg.user { align-items: flex-end; }
    .bubble { white-space: pre-wrap; overflow-wrap: anywhere; padding: 10px 14px; border-radius: 16px; max-width: min(640px, 92%); background: var(--bubble-bot); color: var(--text); }
    .user .bubble { background: var(--primary); color: var(--on-primary); border-bottom-right-radius: 4px; }
    .assistant .bubble { border-bottom-left-radius: 4px; }
    app-ui-payload { max-width: min(720px, 100%); }
  `,
})
export class MessageBubbleComponent implements OnInit, OnDestroy {
  readonly message = input.required<ChatMessage>();
  readonly active = input(false);
  readonly busy = input(false);
  readonly resolvedActions = input<ReadonlySet<string>>(new Set());
  readonly select = output<UiOptionItem>();
  readonly add = output<UiOptionItem>();
  readonly respond = output<{ actionId: string; approved: boolean }>();
  readonly retry = output<void>();

  protected readonly shown = signal('');
  protected readonly revealing = signal(false);
  private timer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    const m = this.message();
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!m.animate || reduce || !m.content) {
      this.shown.set(m.content);
      return;
    }
    // The API returns whole replies (no server streaming), so the text is revealed progressively on the client
    // to give a streaming feel. Cards are shown once the reveal finishes.
    const text = m.content;
    const step = Math.max(2, Math.ceil(text.length / 120)); // cap reveal at roughly 120 ticks
    let pos = 0;
    this.revealing.set(true);
    this.timer = setInterval(() => {
      pos = Math.min(text.length, pos + step);
      this.shown.set(text.slice(0, pos));
      if (pos >= text.length) {
        this.stop();
        this.revealing.set(false);
      }
    }, 20);
  }

  ngOnDestroy(): void {
    this.stop();
  }

  private stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
