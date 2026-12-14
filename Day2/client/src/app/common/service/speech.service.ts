import { Injectable, NgZone, inject, signal } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { IntakeApiService } from './intake-api.service';
import { environment } from '../../../environments/environment';
import { Segment } from '../models/intake.interface';

/** Receives recognised speech, with the timed pieces it is made of (seconds from the start of the recording). */
export type OnSpeech = (text: string, segments: Segment[]) => void;

// The Web Speech API isn't in TypeScript's DOM types yet: just the parts used here.
interface SpeechResult { isFinal: boolean; 0: { transcript: string } }
interface SpeechEvent { resultIndex: number; results: ArrayLike<SpeechResult> }
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

export type MicState = 'idle' | 'listening' | 'recording' | 'transcribing';

export const LANGUAGES = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'हिन्दी Hindi' },
  { code: 'mr-IN', label: 'मराठी Marathi' },
  { code: 'gu-IN', label: 'ગુજરાતી Gujarati' },
  { code: 'ta-IN', label: 'தமிழ் Tamil' },
  { code: 'te-IN', label: 'తెలుగు Telugu' },
  { code: 'en-US', label: 'English (US)' },
];

/**
 * Voice input, two ways:
 *  - live dictation with the browser's speech recognition (Chrome, Edge): words appear as you speak;
 *  - recording, then transcription by the backend's AI (any browser, and for uploaded audio files).
 */
@Injectable({ providedIn: 'root' })
export class SpeechService {
  private readonly zone = inject(NgZone);
  private readonly toastr = inject(ToastrService);
  private readonly api = inject(IntakeApiService);

  private readonly Ctor: RecognitionCtor | undefined =
    (window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition;

  readonly liveSupported = !!this.Ctor;
  readonly recordSupported = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  readonly state = signal<MicState>('idle');
  /** Words heard so far that may still change. */
  readonly interim = signal('');
  /** Seconds recorded (recording mode). */
  readonly elapsed = signal(0);

  private recognition?: Recognition;
  private wantListening = false;
  private recorder?: MediaRecorder;
  private timer?: ReturnType<typeof setInterval>;
  private onText: OnSpeech = () => {};
  /** When live dictation started, and when each phrase was first heard. */
  private t0 = 0;
  private heardAt = new Map<number, number>();

  /** Starts voice input; finished phrases are passed to `onText`. */
  async start(language: string, onText: OnSpeech, preferRecording = false): Promise<void> {
    if (this.state() !== 'idle') return;
    this.onText = onText;
    if (this.Ctor && !preferRecording) this.startLive(language);
    else if (this.recordSupported) await this.startRecording(language);
    else this.toastr.error('This browser has no microphone support. Type, or upload an audio file instead.');
  }

  stop(): void {
    if (this.state() === 'listening') {
      this.wantListening = false;
      this.recognition?.stop();
    } else if (this.state() === 'recording') {
      this.recorder?.stop();
    }
  }

  // ---------- Live dictation ----------
  private startLive(language: string): void {
    const rec = new this.Ctor!();
    rec.lang = language;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) =>
      this.zone.run(() => {
        let interim = '';
        const now = (performance.now() - this.t0) / 1000;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i]!;
          if (!this.heardAt.has(i)) this.heardAt.set(i, now);
          if (r.isFinal) {
            const text = r[0].transcript.trim();
            const start = Math.round(this.heardAt.get(i)! * 10) / 10;
            if (text) this.onText(text, [{ text, start, end: Math.max(start, Math.round(now * 10) / 10) }]);
          } else interim += r[0].transcript;
        }
        this.interim.set(interim.trim());
      });
    rec.onerror = (e) =>
      this.zone.run(() => {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        this.wantListening = false;
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          this.toastr.error('Microphone access is blocked. Allow it from the lock icon in the address bar, then try again.');
        } else if (e.error === 'network' && this.recordSupported) {
          // Some browsers (e.g. Brave) have the API but no speech service: record instead.
          this.toastr.info('Live dictation is not available in this browser, so I will record and transcribe instead. Click stop when you finish.');
          this.state.set('idle');
          void this.startRecording(language);
        } else this.toastr.error(`Voice input stopped (${e.error}).`);
      });
    // Chrome ends recognition after a pause; keep listening until the person presses stop.
    rec.onend = () =>
      this.zone.run(() => {
        if (this.wantListening) {
          try {
            this.heardAt.clear(); // a restarted session numbers its results from 0 again
            rec.start();
            return;
          } catch {
            /* fall through */
          }
        }
        if (this.interim()) this.onText(this.interim(), []);
        this.interim.set('');
        if (this.state() === 'listening') this.state.set('idle');
      });
    this.recognition = rec;
    this.t0 = performance.now();
    this.heardAt.clear();
    this.wantListening = true;
    this.state.set('listening');
    rec.start();
  }

  // ---------- Record, then transcribe on the server ----------
  private async startRecording(language: string): Promise<void> {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      this.toastr.error('Microphone access is blocked. Allow it from the lock icon in the address bar, then try again.');
      return;
    }
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = () =>
      this.zone.run(async () => {
        clearInterval(this.timer);
        stream.getTracks().forEach((t) => t.stop());
        await this.transcribeBlob(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }), language);
      });
    this.recorder = recorder;
    this.elapsed.set(0);
    this.timer = setInterval(() => this.zone.run(() => this.elapsed.update((s) => s + 1)), 1000);
    this.state.set('recording');
    recorder.start();
  }

  /** Sends audio (a recording or an uploaded file) to the backend and passes the text on. */
  async transcribeBlob(blob: Blob, language: string, onText?: OnSpeech): Promise<void> {
    if (onText) this.onText = onText;
    if (blob.size > environment.maxAudioMb * 1024 * 1024) {
      this.toastr.error(`That audio is larger than ${environment.maxAudioMb} MB. Use a shorter clip.`);
      this.state.set('idle');
      return;
    }
    this.state.set('transcribing');
    try {
      const { text, segments } = await this.api.transcribe(await toBase64(blob), blob.type || 'audio/webm', language);
      this.onText(text, segments ?? []);
    } catch {
      /* the interceptor already showed the reason */
    } finally {
      this.state.set('idle');
    }
  }
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
