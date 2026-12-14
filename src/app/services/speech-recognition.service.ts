import { Injectable, NgZone, inject } from '@angular/core';

// Minimal TypeScript types for browser Web Speech API so no external package is needed.
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

export interface SpeechCallbacks {
  onTranscriptUpdate: (finalText: string, interimText: string) => void;
  onError: (errorMessage: string) => void;
  onEnd: () => void;
}

/**
 * Wraps the browser's built-in Web Speech API (SpeechRecognition / webkitSpeechRecognition).
 */
@Injectable({
  providedIn: 'root',
})
export class SpeechRecognitionService {
  private readonly ngZone = inject(NgZone);
  private recognition: SpeechRecognitionInstance | null = null;
  private isListening = false;
  private accumulatedFinalText = '';

  isSupported(): boolean {
    return this.getSpeechConstructor() !== null;
  }

  getListeningState(): boolean {
    return this.isListening;
  }

  startRecording(
    existingText: string,
    callbacks: SpeechCallbacks,
    language = 'en-US'
  ): void {
    const SpeechCtor = this.getSpeechConstructor();
    if (!SpeechCtor) {
      callbacks.onError(
        'Web Speech API is not supported in this browser. Please try Chrome or Edge, or use Text Input.'
      );
      return;
    }

    if (this.isListening) {
      return;
    }

    this.accumulatedFinalText = existingText.trim();
    const recognition = new SpeechCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = language;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let interimTranscript = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcriptPiece = result[0]?.transcript ?? '';
        if (result.isFinal) {
          this.accumulatedFinalText = this.appendChunk(
            this.accumulatedFinalText,
            transcriptPiece
          );
        } else {
          interimTranscript += transcriptPiece;
        }
      }

      // Run inside NgZone so Angular updates the UI immediately when speech arrives.
      this.ngZone.run(() => {
        callbacks.onTranscriptUpdate(
          this.accumulatedFinalText,
          interimTranscript.trim()
        );
      });
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      this.ngZone.run(() => {
        this.isListening = false;
        callbacks.onError(this.mapSpeechError(event.error));
      });
    };

    recognition.onend = () => {
      this.ngZone.run(() => {
        this.isListening = false;
        callbacks.onEnd();
      });
    };

    try {
      this.recognition = recognition;
      this.isListening = true;
      recognition.start();
    } catch (error) {
      this.isListening = false;
      callbacks.onError(
        error instanceof Error
          ? error.message
          : 'Could not start speech recognition.'
      );
    }
  }

  stopRecording(): void {
    if (this.recognition && this.isListening) {
      this.recognition.stop();
    }
    this.isListening = false;
  }

  private getSpeechConstructor(): SpeechRecognitionConstructor | null {
    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionConstructor;
      webkitSpeechRecognition?: SpeechRecognitionConstructor;
    };
    return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
  }

  private appendChunk(baseText: string, chunk: string): string {
    const cleanChunk = chunk.trim();
    if (!cleanChunk) return baseText;
    if (!baseText) return cleanChunk;
    return `${baseText} ${cleanChunk}`;
  }

  private mapSpeechError(code: string): string {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone permission was denied. Please allow microphone access in browser settings.';
      case 'no-speech':
        return 'No speech was detected. Please speak clearly and try again.';
      case 'audio-capture':
        return 'No microphone was found on this device.';
      case 'network':
        return 'Network error occurred during speech recognition.';
      default:
        return `Speech recognition error: ${code}`;
    }
  }
}
