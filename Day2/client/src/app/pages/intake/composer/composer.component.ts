import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';
import { Store } from '@ngrx/store';
import { IconComponent } from '../../../common/icon/icon.component';
import { AutosizeDirective } from '../../../common/directives/autosize.directive';
import { IntakeService } from '../../../common/service/intake.service';
import { LANGUAGES, SpeechService } from '../../../common/service/speech.service';
import { StorageService } from '../../../common/service/storage.service';
import { InputSource, Segment } from '../../../common/models/intake.interface';
import { selectConfig } from '../../../state-store/intake.selectors';

/** Where you talk to the agent: type, dictate, record or upload audio. */
@Component({
  selector: 'app-composer',
  standalone: true,
  imports: [IconComponent, AutosizeDirective],
  templateUrl: './composer.component.html',
  styleUrl: './composer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ComposerComponent {
  readonly intake = inject(IntakeService);
  readonly speech = inject(SpeechService);
  private readonly storage = inject(StorageService);
  readonly config = inject(Store).selectSignal(selectConfig);
  private readonly box = viewChild<ElementRef<HTMLTextAreaElement>>('box');

  readonly languages = LANGUAGES;
  readonly language = signal(this.storage.get('language', 'en-IN'));
  readonly text = signal('');
  /** Where the text in the box came from (voice wins once used). */
  private source: InputSource = 'typed';
  /** Speech timings for the text in the box (dictation keeps one clock; each uploaded file has its own). */
  private segments: Segment[] = [];

  readonly micBusy = computed(() => this.speech.state() !== 'idle');
  readonly placeholder = computed(() => {
    if (this.speech.state() === 'listening') return 'Listening… speak naturally';
    if (!this.intake.hasRecord()) return 'Describe the consultation or the shipment…';
    return this.intake.validation()?.complete ? 'Add or correct anything…' : "Answer the agent's questions…";
  });
  readonly canSend = computed(() => !!this.text().trim() && !this.intake.busy() && this.speech.state() !== 'transcribing');

  setLanguage(code: string): void {
    this.language.set(code);
    this.storage.set('language', code);
  }

  /** Mic button: start or stop voice input. Shift+click records instead of live dictation. */
  toggleMic(e: MouseEvent): void {
    if (this.speech.state() === 'listening' || this.speech.state() === 'recording') return this.speech.stop();
    if (this.speech.state() !== 'idle') return;
    void this.speech.start(this.language(), (t, segs) => this.append(t, 'voice', segs), e.shiftKey || !this.speech.liveSupported);
  }

  upload(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.speech.transcribeBlob(file, this.language(), (t, segs) => this.append(t, 'audio', segs));
  }

  /** Adds recognised speech to the box, so it can be checked before sending. */
  private append(t: string, source: InputSource, segments: Segment[] = []): void {
    if (!t) return;
    this.segments = [...this.segments, ...segments];
    const cur = this.text().trimEnd();
    this.setBox(cur ? `${cur} ${t}` : t);
    this.source = source;
    const el = this.box()?.nativeElement;
    el?.scrollTo({ top: el.scrollHeight });
  }

  /** Sets the text in both the signal and the box right away (before Angular's next render), then lets the box resize. */
  private setBox(value: string): void {
    this.text.set(value);
    const el = this.box()?.nativeElement;
    if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event('input'));
  }

  onInput(value: string): void {
    this.text.set(value);
    if (!value.trim()) {
      this.source = 'typed';
      this.segments = [];
    }
  }

  onKey(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      this.send();
    }
  }

  send(): void {
    if (!this.canSend()) return;
    if (this.micBusy()) this.speech.stop();
    const text = this.text().trim();
    this.setBox('');
    void this.intake.send(text, this.source, this.segments);
    this.source = 'typed';
    this.segments = [];
  }

  /** "/" focuses the box from anywhere (unless typing elsewhere). */
  @HostListener('document:keydown', ['$event'])
  focusShortcut(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) {
      e.preventDefault();
      this.box()?.nativeElement.focus();
    }
  }
}
