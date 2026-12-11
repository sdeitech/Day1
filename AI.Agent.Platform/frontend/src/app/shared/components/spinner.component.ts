import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'app-spinner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status', '[attr.aria-label]': 'label()', '[class]': '"spinner-" + size()', '[class.inverse]': 'inverse()' },
  template: `<span class="ring" aria-hidden="true"></span>`,
  styles: `
    :host { display: inline-flex; }
    .ring {
      display: inline-block;
      width: 20px; height: 20px;
      border-radius: 50%;
      border: 2px solid var(--color-border-strong);
      border-top-color: var(--color-primary);
      animation: spin 0.7s linear infinite;
    }
    :host(.spinner-sm) .ring { width: 14px; height: 14px; }
    :host(.spinner-lg) .ring { width: 32px; height: 32px; border-width: 3px; }
    :host(.inverse) .ring { border-color: rgba(255,255,255,0.4); border-top-color: #fff; }
    @keyframes spin { to { transform: rotate(360deg); } }
  `,
})
export class SpinnerComponent {
  readonly size = input<'sm' | 'md' | 'lg'>('md');
  readonly inverse = input(false);
  readonly label = input('Loading');
}

/** Centered loading block used for page/section loading states. */
@Component({
  selector: 'app-loading',
  imports: [SpinnerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<app-spinner size="lg" [label]="text()" /><span>{{ text() }}</span>`,
  styles: `
    :host {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 12px; padding: 48px 16px; color: var(--color-text-muted); font-size: 0.875rem;
    }
  `,
})
export class LoadingComponent {
  readonly text = input('Loading…');
}

/** Animated three-dot "assistant is typing" indicator. */
@Component({
  selector: 'app-typing-indicator',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status', 'aria-label': 'Assistant is typing' },
  template: `<span></span><span></span><span></span>`,
  styles: `
    :host { display: inline-flex; gap: 4px; align-items: center; padding: 4px 0; }
    span {
      width: 7px; height: 7px; border-radius: 50%;
      background: var(--color-text-subtle);
      animation: bounce 1.2s infinite ease-in-out;
    }
    span:nth-child(2) { animation-delay: 0.15s; }
    span:nth-child(3) { animation-delay: 0.3s; }
    @keyframes bounce {
      0%, 80%, 100% { transform: translateY(0); opacity: 0.5; }
      40% { transform: translateY(-5px); opacity: 1; }
    }
  `,
})
export class TypingIndicatorComponent {}
