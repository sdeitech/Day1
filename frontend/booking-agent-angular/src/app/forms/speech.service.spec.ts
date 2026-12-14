import { TestBed } from '@angular/core/testing';
import { SPEECH_RECOGNIZER_FACTORY, SpeechRecognitionLike, SpeechResultEventLike, SpeechService, UNSUPPORTED_MESSAGE, mapSpeechError } from './speech.service';

class FakeRecognizer implements SpeechRecognitionLike {
  lang = '';
  continuous = false;
  interimResults = false;
  onstart: (() => void) | null = null;
  onresult: ((e: SpeechResultEventLike) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  start(): void {
    this.started++;
  }
  stop(): void {
    this.stopped++;
  }
  abort(): void {
    this.stopped++;
  }
  emit(parts: { text: string; final: boolean }[], resultIndex = 0): void {
    const results = parts.map((p) => Object.assign([{ transcript: p.text }], { isFinal: p.final }));
    this.onresult?.({ resultIndex, results: results as unknown as SpeechResultEventLike['results'] });
  }
}

describe('SpeechService', () => {
  let recs: FakeRecognizer[];

  function setup(supported = true): SpeechService {
    recs = [];
    TestBed.configureTestingModule({
      providers: [{ provide: SPEECH_RECOGNIZER_FACTORY, useValue: supported ? () => { const r = new FakeRecognizer(); recs.push(r); return r; } : null }],
    });
    return TestBed.inject(SpeechService);
  }

  it('reports unsupported browsers gracefully', () => {
    const s = setup(false);
    expect(s.supported).toBeFalse();
    s.start();
    expect(s.listening()).toBeFalse();
    expect(s.error()?.code).toBe('unsupported');
    expect(s.error()?.message).toBe(UNSUPPORTED_MESSAGE);
  });

  it('configures continuous interim recognition in the chosen language', () => {
    const s = setup();
    s.setLanguage('hi-IN');
    s.start();
    expect(recs[0].continuous).toBeTrue();
    expect(recs[0].interimResults).toBeTrue();
    expect(recs[0].lang).toBe('hi-IN');
    expect(recs[0].started).toBe(1);
    expect(s.listening()).toBeTrue();
  });

  it('exposes interim text and emits only final utterances', () => {
    const s = setup();
    const heard: string[] = [];
    s.utterance$.subscribe((t) => heard.push(t));
    s.start();
    recs[0].emit([{ text: 'patient ravi', final: false }]);
    expect(s.interim()).toBe('patient ravi');
    expect(heard).toEqual([]);
    recs[0].emit([{ text: ' patient ravi kumar ', final: true }, { text: 'age fifty', final: false }]);
    expect(heard).toEqual(['patient ravi kumar']);
    expect(s.interim()).toBe('age fifty');
  });

  it('restarts after the engine ends on its own but not after stop()', () => {
    const s = setup();
    s.start();
    recs[0].onend?.();
    expect(recs.length).toBe(2);
    expect(recs[1].started).toBe(1);
    s.stop();
    expect(s.listening()).toBeFalse();
    recs[1].onend?.();
    expect(recs.length).toBe(2);
  });

  it('maps permission, network and no-microphone errors and stops', () => {
    for (const [code, expected] of [['not-allowed', 'permission'], ['network', 'network'], ['audio-capture', 'no-microphone']] as const) {
      TestBed.resetTestingModule();
      const s = setup();
      s.start();
      recs[0].onerror?.({ error: code });
      expect(s.error()?.code).toBe(expected);
      expect(s.listening()).toBeFalse();
      recs[0].onend?.();
      expect(recs.length).toBe(1);
    }
    expect(mapSpeechError('network')?.message).toContain('internet');
    expect(mapSpeechError('not-allowed')?.message).toContain('permission');
    expect(mapSpeechError('aborted')).toBeNull();
  });

  it('keeps listening after a no-speech timeout', () => {
    const s = setup();
    s.start();
    recs[0].onerror?.({ error: 'no-speech' });
    expect(s.error()?.code).toBe('no-speech');
    recs[0].onend?.();
    expect(recs.length).toBe(2);
    expect(s.listening()).toBeTrue();
  });

  it('gives up when the engine keeps ending immediately', () => {
    const s = setup();
    s.start();
    for (let i = 0; i < 5 && s.listening(); i++) recs[recs.length - 1].onend?.();
    expect(s.listening()).toBeFalse();
    expect(s.error()).not.toBeNull();
  });

  it('ignores events from a replaced recognizer after a language change', () => {
    const s = setup();
    const heard: string[] = [];
    s.utterance$.subscribe((t) => heard.push(t));
    s.start();
    const old = recs[0];
    s.setLanguage('en-US');
    expect(recs.length).toBe(2);
    expect(recs[1].lang).toBe('en-US');
    old.emit([{ text: 'stale', final: true }]);
    expect(heard).toEqual([]);
  });
});
