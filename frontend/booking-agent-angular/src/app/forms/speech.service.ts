import { Injectable, InjectionToken, OnDestroy, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';

/** Minimal structural types for the Web Speech API (not in lib.dom). */
export interface SpeechAlternativeLike {
  transcript: string;
}
export interface SpeechResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike;
}
export interface SpeechResultEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechResultLike };
}
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onresult: ((e: SpeechResultEventLike) => void) | null;
  onerror: ((e: { error: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type RecognizerFactory = (() => SpeechRecognitionLike) | null;

export const SPEECH_RECOGNIZER_FACTORY = new InjectionToken<RecognizerFactory>('SPEECH_RECOGNIZER_FACTORY', {
  providedIn: 'root',
  factory: () => {
    const w = (typeof window !== 'undefined' ? window : {}) as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    return Ctor ? () => new Ctor() : null;
  },
});

export const LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'hi-IN', label: 'Hindi (India)' },
] as const;

export type SpeechErrorCode = 'unsupported' | 'permission' | 'network' | 'no-speech' | 'no-microphone' | 'language' | 'unknown';

export interface SpeechErrorInfo {
  code: SpeechErrorCode;
  message: string;
}

const FATAL: ReadonlySet<SpeechErrorCode> = new Set(['unsupported', 'permission', 'network', 'no-microphone', 'language', 'unknown']);

export function mapSpeechError(code: string): SpeechErrorInfo | null {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return { code: 'permission', message: 'Microphone permission was denied. Allow microphone access for this site in the browser address bar, or type your dictation instead.' };
    case 'network':
      return { code: 'network', message: 'Speech recognition needs an internet connection (Chrome sends audio to an online speech service). Check your connection and try again, or type your dictation instead.' };
    case 'audio-capture':
      return { code: 'no-microphone', message: 'No microphone was found. Connect one and try again, or type your dictation instead.' };
    case 'language-not-supported':
      return { code: 'language', message: 'This language is not supported by your browser speech engine. Pick another language.' };
    case 'no-speech':
      return { code: 'no-speech', message: 'No speech was detected. Keep talking or press the microphone again.' };
    case 'aborted':
      return null;
    default:
      return { code: 'unknown', message: `Speech recognition stopped unexpectedly (${code}). You can type instead.` };
  }
}

export const UNSUPPORTED_MESSAGE =
  'Voice input is not supported in this browser. Use Chrome or Edge, or type or paste your dictation below.';

@Injectable({ providedIn: 'root' })
export class SpeechService implements OnDestroy {
  private readonly factory = inject(SPEECH_RECOGNIZER_FACTORY);

  readonly supported = this.factory !== null;
  readonly language = signal<string>('en-IN');
  readonly listening = signal(false);
  readonly interim = signal('');
  readonly error = signal<SpeechErrorInfo | null>(null);
  /** Emits each finalised utterance. */
  readonly utterance$ = new Subject<string>();

  readonly ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  private rec: SpeechRecognitionLike | null = null;
  private want = false;
  private lastStart = 0;
  private rapidEnds = 0;

  start(): void {
    if (!this.factory) {
      this.error.set({ code: 'unsupported', message: UNSUPPORTED_MESSAGE });
      return;
    }
    if (this.want) return;
    this.error.set(null);
    this.want = true;
    this.rapidEnds = 0;
    this.launch();
  }

  stop(): void {
    this.want = false;
    this.listening.set(false);
    this.interim.set('');
    try {
      this.rec?.stop();
    } catch {
      /* already stopped */
    }
  }

  toggle(): void {
    if (this.want) this.stop();
    else this.start();
  }

  setLanguage(code: string): void {
    this.language.set(code);
    if (this.want) {
      // Restart with the new language.
      this.detach();
      this.launch();
    }
  }

  clearError(): void {
    this.error.set(null);
  }

  /** Reads text aloud; pauses the microphone meanwhile so it does not hear itself. */
  speak(text: string): void {
    if (!this.ttsSupported || !text) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const resume = this.want;
    if (resume) {
      this.want = false;
      this.detach();
      this.listening.set(false);
    }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = this.language();
    const done = (): void => {
      if (resume && !this.want) this.start();
    };
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
  }

  cancelSpeech(): void {
    if (this.ttsSupported) window.speechSynthesis.cancel();
  }

  ngOnDestroy(): void {
    this.want = false;
    this.detach();
    this.cancelSpeech();
  }

  private detach(): void {
    const r = this.rec;
    this.rec = null;
    if (r) {
      r.onresult = r.onerror = r.onend = r.onstart = null;
      try {
        r.abort();
      } catch {
        /* ignore */
      }
    }
    this.interim.set('');
  }

  private launch(): void {
    if (!this.factory) return;
    const rec = this.factory();
    this.rec = rec;
    rec.lang = this.language();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (this.rec === rec) this.listening.set(true);
    };
    rec.onresult = (e) => {
      if (this.rec !== rec) return;
      this.rapidEnds = 0;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = (res[0]?.transcript ?? '').trim();
        if (res.isFinal) {
          if (text) this.utterance$.next(text);
        } else {
          interim += (interim ? ' ' : '') + text;
        }
      }
      this.interim.set(interim);
    };
    rec.onerror = (e) => {
      if (this.rec !== rec) return;
      const info = mapSpeechError(e.error);
      if (!info) return;
      this.error.set(info);
      if (FATAL.has(info.code)) {
        this.want = false;
        this.listening.set(false);
      }
    };
    rec.onend = () => {
      if (this.rec !== rec) return;
      this.interim.set('');
      if (!this.want) {
        this.listening.set(false);
        return;
      }
      // Chrome ends continuous sessions after a pause; restart unless it keeps ending immediately.
      this.rapidEnds = Date.now() - this.lastStart < 500 ? this.rapidEnds + 1 : 0;
      if (this.rapidEnds >= 3) {
        this.want = false;
        this.listening.set(false);
        this.error.set({ code: 'unknown', message: 'Speech recognition keeps stopping. Check your microphone, or type instead.' });
        return;
      }
      this.launch();
    };

    try {
      this.lastStart = Date.now();
      rec.start();
      this.listening.set(true);
    } catch {
      this.want = false;
      this.listening.set(false);
      this.error.set({ code: 'unknown', message: 'Could not start the microphone. Try again, or type instead.' });
    }
  }
}
