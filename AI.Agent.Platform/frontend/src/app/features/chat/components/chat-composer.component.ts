import { ChangeDetectionStrategy, Component, ElementRef, effect, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonComponent } from '../../../shared/components/button.component';

/** Message input: Enter sends, Shift+Enter inserts a newline. */
@Component({
  selector: 'app-chat-composer',
  imports: [FormsModule, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <form class="composer" (ngSubmit)="submit()" [class.disabled]="disabled()">
      <label for="chat-input" class="sr-only">Message</label>
      <textarea
        #input
        id="chat-input"
        name="message"
        rows="1"
        [placeholder]="disabled() ? 'Please wait…' : placeholder()"
        [(ngModel)]="text"
        [disabled]="disabled()"
        (keydown)="onKeydown($event)"
        (input)="autoResize()"
        maxlength="4000"
        autocomplete="off"
      ></textarea>
      <span class="mic-wrap" title="Voice coming soon">
        <button appButton variant="ghost" [icon]="true" type="button" disabled aria-label="Voice input (coming soon)">
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          </svg>
        </button>
      </span>
      <button appButton variant="primary" type="submit" [disabled]="disabled() || !text().trim()" aria-label="Send message">
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><path d="M3 20.5 21 12 3 3.5l.01 6.6L15 12 3.01 13.9z" /></svg>
        <span class="label">Send</span>
      </button>
    </form>
    <p class="hint">Enter to send · Shift+Enter for a new line</p>
  `,
  styles: `
    :host { display: block; }
    .composer {
      display: flex; align-items: flex-end; gap: 6px; padding: 6px 6px 6px 14px;
      background: var(--color-surface); border: 1px solid var(--color-border-strong); border-radius: var(--radius-lg);
      box-shadow: var(--shadow-sm); transition: border-color var(--transition), box-shadow var(--transition);
    }
    .composer:focus-within { border-color: var(--color-primary); box-shadow: var(--focus-ring); }
    .composer.disabled { background: var(--color-surface-alt); }
    textarea {
      flex: 1; border: 0; outline: none; resize: none; font: inherit; background: transparent; color: var(--color-text);
      padding: 8px 0; max-height: 160px; line-height: 1.45;
    }
    textarea:focus-visible { box-shadow: none; }
    .mic-wrap { display: inline-flex; }
    .hint { font-size: 0.7rem; color: var(--color-text-subtle); text-align: center; margin-top: 6px; }
    @media (max-width: 640px) { .label, .hint { display: none; } }
  `,
})
export class ChatComposerComponent {
  readonly disabled = input(false);
  readonly placeholder = input('Type your message…');
  readonly send = output<string>();
  protected readonly text = signal('');
  private readonly input = viewChild.required<ElementRef<HTMLTextAreaElement>>('input');

  constructor() {
    // Return focus to the input when a turn completes.
    effect(() => {
      if (!this.disabled()) {
        queueMicrotask(() => this.input().nativeElement.focus({ preventScroll: true }));
      }
    });
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      this.submit();
    }
  }

  protected submit(): void {
    const value = this.text().trim();
    if (!value || this.disabled()) return;
    this.send.emit(value);
    this.text.set('');
    queueMicrotask(() => this.autoResize());
  }

  protected autoResize(): void {
    const el = this.input().nativeElement;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }
}
