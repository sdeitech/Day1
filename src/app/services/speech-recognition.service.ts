import { Injectable, NgZone, signal } from '@angular/core';

/**
 * Minimal TypeScript definitions for the browser Web Speech API
 * so strict TypeScript compiles without extra @types packages.
 */
interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionResultList {
  length: number;
  [index: number]: BrowserSpeechRecognitionResult;
}

interface BrowserSpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: BrowserSpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

/**
 * Wraps the browser's Web Speech API (SpeechRecognition / webkitSpeechRecognition)
 * to convert doctor/patient speech into editable text inside Angular.
 */
@Injectable({
  providedIn: 'root'
})
export class SpeechRecognitionService {
  readonly isSupported = signal<boolean>(false);
  readonly isRecording = signal<boolean>(false);
  readonly finalTranscript = signal<string>('');
  readonly interimTranscript = signal<string>('');
  readonly errorMessage = signal<string | null>(null);

  private recognition: BrowserSpeechRecognition | null = null;
  private shouldKeepListening = false;

  constructor(private readonly ngZone: NgZone) {
    this.isSupported.set(this.getSpeechRecognitionConstructor() !== null);
  }

  /**
   * Starts microphone capture and continuous speech-to-text transcription.
   */
  startRecording(language = 'en-US'): void {
    this.errorMessage.set(null);

    const SpeechCtor = this.getSpeechRecognitionConstructor();
    if (!SpeechCtor) {
      this.isSupported.set(false);
      this.errorMessage.set(
        'Speech recognition is not supported in this browser. Please use Chrome or Edge, or type the conversation below.'
      );
      return;
    }

    if (this.isRecording()) {
      return;
    }

    try {
      this.recognition = new SpeechCtor();
      this.recognition.continuous = true;
      this.recognition.interimResults = true;
      this.recognition.lang = language;
      this.shouldKeepListening = true;

      this.recognition.onstart = () => {
        this.ngZone.run(() => {
          this.isRecording.set(true);
          this.errorMessage.set(null);
        });
      };

      this.recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
        this.ngZone.run(() => {
          let newFinalText = '';
          let newInterimText = '';

          for (let i = event.resultIndex; i < event.results.length; i++) {
            const result = event.results[i];
            const piece = result[0]?.transcript ?? '';
            if (result.isFinal) {
              newFinalText += piece + ' ';
            } else {
              newInterimText += piece;
            }
          }

          if (newFinalText.trim()) {
            const existing = this.finalTranscript().trim();
            const combined = existing
              ? `${existing} ${newFinalText.trim()}`
              : newFinalText.trim();
            this.finalTranscript.set(combined);
          }

          this.interimTranscript.set(newInterimText.trim());
        });
      };

      this.recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
        this.ngZone.run(() => {
          this.errorMessage.set(this.mapSpeechError(event.error));
          if (
            event.error === 'not-allowed' ||
            event.error === 'service-not-allowed' ||
            event.error === 'audio-capture'
          ) {
            this.shouldKeepListening = false;
            this.isRecording.set(false);
          }
        });
      };

      this.recognition.onend = () => {
        this.ngZone.run(() => {
          this.interimTranscript.set('');
          // Some browsers stop continuous recognition after pauses; restart only if user did not stop.
          if (this.shouldKeepListening && this.recognition) {
            try {
              this.recognition.start();
              return;
            } catch {
              this.shouldKeepListening = false;
            }
          }
          this.isRecording.set(false);
        });
      };

      this.recognition.start();
    } catch (error) {
      this.shouldKeepListening = false;
      this.isRecording.set(false);
      this.errorMessage.set(
        `Could not start speech recognition: ${
          error instanceof Error ? error.message : 'Unknown browser error'
        }`
      );
    }
  }

  /**
   * Stops active speech recording and preserves any transcribed text for editing.
   */
  stopRecording(): void {
    this.shouldKeepListening = false;
    this.interimTranscript.set('');

    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop errors if recognition already ended
      }
    }
    this.isRecording.set(false);
  }

  /**
   * Allows manual editing of the transcript before sending it to the AI agent.
   */
  setTranscript(text: string): void {
    this.finalTranscript.set(text);
  }

  /**
   * Clears transcript and any previous speech error.
   */
  clearTranscript(): void {
    this.finalTranscript.set('');
    this.interimTranscript.set('');
    this.errorMessage.set(null);
  }

  private getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
    if (typeof window === 'undefined') {
      return null;
    }
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
  }

  private mapSpeechError(errorCode: string): string {
    switch (errorCode) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone permission was denied. Please allow microphone access in your browser settings.';
      case 'no-speech':
        return 'No speech detected. Please speak clearly into the microphone.';
      case 'audio-capture':
        return 'No microphone was found on this device.';
      case 'network':
        return 'Speech recognition network error. Check your internet connection or use text input.';
      case 'aborted':
        return 'Speech recording was stopped.';
      default:
        return `Speech recognition error (${errorCode}). You can still edit or type the conversation manually.`;
    }
  }
}
