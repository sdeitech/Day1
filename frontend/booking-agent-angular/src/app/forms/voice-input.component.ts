import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormSession } from './form-session';
import { LANGUAGES, SpeechService } from './speech.service';

@Component({
  selector: 'app-voice-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './voice-input.component.html',
  styleUrl: './voice-input.component.scss',
})
export class VoiceInputComponent {
  readonly session = input.required<FormSession>();
  protected readonly speech = inject(SpeechService);
  protected readonly languages = LANGUAGES;
  protected readonly draft = signal('');

  constructor() {
    this.speech.utterance$.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((text) => void this.session().submit(text, 'voice'));
    // Stop listening when this component goes away.
    inject(DestroyRef).onDestroy(() => this.speech.stop());
    // Switching scenario starts with an empty draft.
    effect(() => {
      this.session();
      untracked(() => this.draft.set(''));
    });
  }

  protected onDraft(e: Event): void {
    this.draft.set((e.target as HTMLTextAreaElement).value);
  }

  protected async extract(): Promise<void> {
    const s = this.session();
    const text = this.draft();
    const ok = await s.submit(text, 'text');
    if (ok && this.session() === s && this.draft() === text) this.draft.set('');
  }

  protected useSample(text: string): void {
    this.draft.set(text);
  }

  protected retry(): void {
    const err = this.session().error();
    if (!err || !err.transcript) return;
    void this.session().submit(err.transcript, err.source);
  }

  protected onLanguage(e: Event): void {
    this.speech.setLanguage((e.target as HTMLSelectElement).value);
  }

  protected clear(): void {
    this.draft.set('');
    this.speech.interim.set('');
    this.session().error.set(null);
  }
}
