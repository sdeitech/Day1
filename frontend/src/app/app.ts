import {
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  inject,
  signal,
  NgZone,
} from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { FormsModule } from '@angular/forms';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

interface ChatApiResponse {
  sessionId: string;
  reply: string;
  mode: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

@Component({
  selector: 'app-root',
  imports: [FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly zone = inject(NgZone);
  private readonly apiUrl = 'http://localhost:5161/api/chat';

  @ViewChild('chatScroll') private chatScroll?: ElementRef<HTMLDivElement>;
  @ViewChild('promptBox') private promptBox?: ElementRef<HTMLTextAreaElement>;

  protected readonly messages = signal<ChatMessage[]>([]);
  protected readonly promptText = signal('');
  protected readonly isSending = signal(false);
  protected readonly isListening = signal(false);
  protected readonly statusNote = signal('');
  protected readonly sessionId = signal<string | null>(null);

  private recognition: SpeechRecognitionLike | null = null;

  protected onTextareaKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      // IME-safe submission: ignore Enter while composing (including Safari 229 fallback)
      if (event.isComposing || event.keyCode === 229) {
        return;
      }
      this.sendMessage();
    }
  }

  protected onPromptInput(value: string): void {
    this.promptText.set(value);
    if (this.statusNote()) {
      this.statusNote.set('');
    }
    this.resizeTextarea();
  }

  protected toggleMic(): void {
    if (this.isListening()) {
      this.stopListening();
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition ?? win.webkitSpeechRecognition;

    if (!SpeechRec) {
      this.statusNote.set('Voice input is not supported in this browser. Please type your request.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = true;
      rec.continuous = false;

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        this.zone.run(() => {
          this.promptText.set(transcript.trim());
          this.resizeTextarea();
        });
      };

      rec.onerror = (event: { error: string }) => {
        this.zone.run(() => {
          this.isListening.set(false);
          this.statusNote.set(
            event.error === 'not-allowed'
              ? 'Microphone permission was denied.'
              : `Voice recognition stopped (${event.error}).`
          );
        });
      };

      rec.onend = () => {
        this.zone.run(() => {
          this.isListening.set(false);
          this.promptBox?.nativeElement.focus();
        });
      };

      this.recognition = rec;
      this.statusNote.set('Listening... speak your room request.');
      this.isListening.set(true);
      rec.start();
    } catch {
      this.isListening.set(false);
      this.statusNote.set('Could not start microphone.');
    }
  }

  protected sendMessage(): void {
    if (this.isSending()) return;

    const text = this.promptText().trim();
    if (!text) {
      this.statusNote.set('Please enter or speak a message first.');
      this.promptBox?.nativeElement.focus();
      return;
    }

    if (this.isListening()) {
      this.stopListening();
    }

    this.statusNote.set('');
    this.promptText.set('');
    this.resetTextareaHeight();

    this.messages.update((prev) => [
      ...prev,
      { id: crypto.randomUUID(), role: 'user', text },
    ]);
    this.scrollToBottom();
    this.isSending.set(true);

    this.http
      .post<ChatApiResponse>(this.apiUrl, {
        sessionId: this.sessionId(),
        message: text,
      })
      .subscribe({
        next: (res) => {
          this.sessionId.set(res.sessionId);
          this.messages.update((prev) => [
            ...prev,
            { id: crypto.randomUUID(), role: 'assistant', text: res.reply },
          ]);
          this.isSending.set(false);
          this.scrollToBottom();
        },
        error: () => {
          this.messages.update((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              text: 'Unable to reach the backend server at http://localhost:5161. Make sure the .NET API is running.',
            },
          ]);
          this.isSending.set(false);
          this.scrollToBottom();
        },
      });
  }

  private stopListening(): void {
    try {
      this.recognition?.stop();
    } catch {
      // ignore stop errors
    }
    this.isListening.set(false);
  }

  private resizeTextarea(): void {
    const el = this.promptBox?.nativeElement;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }

  private resetTextareaHeight(): void {
    const el = this.promptBox?.nativeElement;
    if (!el) return;
    el.style.height = 'auto';
  }

  private scrollToBottom(): void {
    queueMicrotask(() => {
      const el = this.chatScroll?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }

  ngOnDestroy(): void {
    this.stopListening();
  }
}
