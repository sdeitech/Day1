import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../services/api'

/**
 * Voice capture with two engines:
 * - "server": records with MediaRecorder and sends the audio to the backend for transcription (Whisper-compatible);
 * - "browser": live dictation with the Web Speech API (Chrome/Edge/Safari), used when the server cannot transcribe.
 * Recognised text is delivered through onText; the caller decides where it goes (usually the editable composer).
 */
export type VoiceEngine = 'server' | 'browser' | 'none'
export type VoiceState = 'idle' | 'recording' | 'transcribing'

const MAX_SECONDS = 10 * 60

// Minimal Web Speech API typing (not in lib.dom for all TS versions).
interface SpeechRecognitionLike {
  continuous: boolean
  interimResults: boolean
  lang: string
  start(): void
  stop(): void
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}

function speechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as Record<string, unknown>
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => SpeechRecognitionLike) | null
}

export function pickEngine(serverAvailable: boolean): VoiceEngine {
  if (serverAvailable && typeof window !== 'undefined' && 'MediaRecorder' in window && 'mediaDevices' in navigator) {
    return 'server'
  }
  if (typeof window !== 'undefined' && speechRecognitionCtor()) return 'browser'
  return 'none'
}

export function useVoiceCapture({
  serverAvailable,
  transcribe,
  onText,
  lang = 'en-IN',
}: {
  serverAvailable: boolean
  transcribe: (audio: Blob) => Promise<string>
  onText: (text: string) => void
  lang?: string
}) {
  const engine = pickEngine(serverAvailable)
  const [state, setState] = useState<VoiceState>('idle')
  const [elapsed, setElapsed] = useState(0)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState<string | null>(null)

  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const recognition = useRef<SpeechRecognitionLike | null>(null)
  const timer = useRef<number | null>(null)
  const onTextRef = useRef(onText)
  const transcribeRef = useRef(transcribe)
  useEffect(() => {
    onTextRef.current = onText
    transcribeRef.current = transcribe
  })

  const clearTimer = () => {
    if (timer.current !== null) window.clearInterval(timer.current)
    timer.current = null
  }
  const releaseMic = () => {
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
  }

  const stop = useCallback(() => {
    clearTimer()
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop()
    recognition.current?.stop()
  }, [])

  const handleAudio = useCallback(async (blob: Blob) => {
    if (blob.size === 0) {
      setState('idle')
      setError('Nothing was recorded.')
      return
    }
    setState('transcribing')
    try {
      const text = await transcribeRef.current(blob)
      if (text.trim()) onTextRef.current(text.trim())
      else setError('No speech was detected in the recording.')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setState('idle')
    }
  }, [])

  const start = useCallback(async () => {
    setError(null)
    setInterim('')
    setElapsed(0)
    if (engine === 'server') {
      try {
        stream.current = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch {
        setError('Microphone access was denied. Allow the microphone in your browser settings.')
        return
      }
      const chunks: Blob[] = []
      const rec = new MediaRecorder(stream.current)
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
      rec.onstop = () => {
        releaseMic()
        handleAudio(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }))
      }
      recorder.current = rec
      rec.start(1000)
    } else if (engine === 'browser') {
      const Ctor = speechRecognitionCtor()!
      const r = new Ctor()
      r.continuous = true
      r.interimResults = true
      r.lang = lang
      r.onresult = (e) => {
        let pending = ''
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i]
          if (res.isFinal) onTextRef.current(res[0].transcript.trim())
          else pending += res[0].transcript
        }
        setInterim(pending)
      }
      r.onerror = (e) => setError(e.error === 'not-allowed' ? 'Microphone access was denied.' : `Dictation error: ${e.error}`)
      r.onend = () => {
        clearTimer()
        setInterim('')
        setState('idle')
      }
      recognition.current = r
      r.start()
    } else {
      setError('Voice input is not supported in this browser.')
      return
    }
    setState('recording')
    const startedAt = Date.now()
    timer.current = window.setInterval(() => {
      const s = Math.floor((Date.now() - startedAt) / 1000)
      setElapsed(s)
      if (s >= MAX_SECONDS) stop()
    }, 250)
  }, [engine, handleAudio, lang, stop])

  /** Transcribe an existing audio file (server engine only). */
  const uploadFile = useCallback((file: File) => {
    setError(null)
    return handleAudio(file)
  }, [handleAudio])

  useEffect(
    () => () => {
      clearTimer()
      if (recorder.current && recorder.current.state !== 'inactive') {
        recorder.current.onstop = null
        recorder.current.stop()
      }
      recognition.current?.stop()
      releaseMic()
    },
    [],
  )

  return { engine, state, elapsed, interim, error, start, stop, uploadFile, clearError: () => setError(null) }
}
