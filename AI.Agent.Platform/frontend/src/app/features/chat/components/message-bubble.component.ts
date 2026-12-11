import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ConfirmationDecision } from '../../../core/models';
import { ButtonComponent } from '../../../shared/components/button.component';
import { TypingIndicatorComponent } from '../../../shared/components/spinner.component';
import { BlockAction } from '../blocks/block-action';
import { BlockRendererComponent } from '../blocks/block-renderer.component';
import { ChatMessageVm } from '../chat.store';

@Component({
  selector: 'app-message-bubble',
  imports: [DatePipe, ButtonComponent, TypingIndicatorComponent, BlockRendererComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class]': 'message().role', role: 'listitem' },
  template: `
    @let m = message();
    @if (m.role === 'assistant') {
      <span class="avatar" aria-hidden="true">AI</span>
    }
    <div class="col">
      @if (m.error) {
        <div class="alert danger err" role="alert">
          <span class="grow">{{ m.error }}</span>
          @if (m.retry) {
            <button appButton size="sm" variant="secondary" [disabled]="busy()" (click)="retry.emit()">Retry</button>
          }
        </div>
      } @else {
        @if (m.content || m.streaming) {
          <div class="bubble" [class.streaming]="m.streaming">
            @if (m.content) {
              <span class="text">{{ m.content }}</span>@if (m.streaming) {<span class="caret" aria-hidden="true"></span>}
            } @else {
              <app-typing-indicator />
            }
          </div>
        }
        @if (m.blocks.length) {
          <div class="blocks">
            @for (b of m.blocks; track $index) {
              <app-block-renderer [block]="b" [disabled]="busy()" [decisions]="decisions()" (action)="action.emit($event)" />
            }
          </div>
        }
        @if (!m.streaming) {
          <div class="meta">
            <time [attr.datetime]="m.createdAt">{{ m.createdAt | date: 'shortTime' }}</time>
            @if (m.role === 'assistant' && !m.isWelcome && feedbackEnabled()) {
              <span class="feedback" role="group" aria-label="Rate this response">
                <button type="button" class="fb" [class.on]="m.feedback === 1" [disabled]="!!m.feedback" (click)="feedback.emit(1)"
                  aria-label="Helpful" title="Helpful" [attr.aria-pressed]="m.feedback === 1">👍</button>
                <button type="button" class="fb" [class.on]="m.feedback === -1" [disabled]="!!m.feedback" (click)="feedback.emit(-1)"
                  aria-label="Not helpful" title="Not helpful" [attr.aria-pressed]="m.feedback === -1">👎</button>
              </span>
            }
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: flex; gap: 10px; align-items: flex-start; max-width: 100%; }
    :host(.user) { justify-content: flex-end; }
    .avatar {
      width: 30px; height: 30px; border-radius: 50%; flex-shrink: 0; display: grid; place-items: center;
      background: linear-gradient(135deg, #6366f1, #4338ca); color: #fff; font-size: 0.65rem; font-weight: 800;
    }
    .col { display: flex; flex-direction: column; gap: 8px; min-width: 0; max-width: min(720px, 85%); }
    :host(.user) .col { align-items: flex-end; max-width: min(560px, 85%); }
    :host(.assistant) .col { flex: 1; }
    .bubble {
      padding: 10px 14px; border-radius: 16px; line-height: 1.55; white-space: pre-wrap; word-break: break-word;
      align-self: flex-start; max-width: 100%;
    }
    :host(.assistant) .bubble { background: var(--bubble-assistant); border: 1px solid var(--color-border); border-top-left-radius: 4px; box-shadow: var(--shadow-sm); }
    :host(.user) .bubble { background: var(--bubble-user); color: var(--bubble-user-text); border-top-right-radius: 4px; align-self: flex-end; }
    .caret { display: inline-block; width: 7px; height: 1em; margin-left: 2px; vertical-align: text-bottom; background: var(--color-primary); animation: blink 1s steps(2) infinite; }
    @keyframes blink { 50% { opacity: 0; } }
    .blocks { display: flex; flex-direction: column; gap: 8px; width: 100%; }
    .meta { display: flex; gap: 10px; align-items: center; font-size: 0.7rem; color: var(--color-text-subtle); }
    .feedback { display: inline-flex; gap: 2px; }
    .fb {
      border: 1px solid transparent; background: transparent; cursor: pointer; font-size: 0.8rem; line-height: 1;
      padding: 3px 5px; border-radius: var(--radius-sm); filter: grayscale(1); opacity: 0.6;
    }
    .fb:hover:not(:disabled) { opacity: 1; filter: none; background: var(--color-surface-sunken); }
    .fb.on { filter: none; opacity: 1; background: var(--color-primary-soft); border-color: #c7d2fe; }
    .fb:disabled:not(.on) { cursor: default; opacity: 0.3; }
    .err { align-items: center; }
  `,
})
export class MessageBubbleComponent {
  readonly message = input.required<ChatMessageVm>();
  readonly busy = input(false);
  readonly feedbackEnabled = input(true);
  readonly decisions = input<Readonly<Record<string, ConfirmationDecision>>>({});
  readonly action = output<BlockAction>();
  readonly feedback = output<1 | -1>();
  readonly retry = output<void>();
}
