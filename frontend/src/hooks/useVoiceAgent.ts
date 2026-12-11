import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, wsUrl } from '../lib/api'
import { MicCapture, TARGET_RATE } from '../lib/audio/micCapture'
import { SpeechPlayer } from '../lib/audio/player'
import type { AgentState, BookingContext, ChatMessage, ConnectionState, ServerEvent, SessionInfo } from '../types'

const MAX_RECONNECTS = 5
let idCounter = 0
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${idCounter++}`

export interface VoiceAgent {
  state: AgentState
  connection: ConnectionState
  messages: ChatMessage[]
  context: BookingContext
  error: string | null
  muted: boolean
  handover: boolean
  emergency: boolean
  session: SessionInfo | null
  micAnalyser: AnalyserNode | null
  playerAnalyser: AnalyserNode | null
  start: (opts: { transcriptConsent: boolean }) => Promise<void>
  end: () => void
  toggleMute: () => void
  sendText: (text: string) => void
  interrupt: () => void
  dismissError: () => void
}

export function useVoiceAgent(): VoiceAgent {
  const [state, setState] = useState<AgentState>('idle')
  const [connection, setConnection] = useState<ConnectionState>('disconnected')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [context, setContext] = useState<BookingContext>({})
  const [error, setError] = useState<string | null>(null)
  const [muted, setMuted] = useState(false)
  const [handover, setHandover] = useState(false)
  const [emergency, setEmergency] = useState(false)
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [analysers, setAnalysers] = useState<{ mic: AnalyserNode | null; player: AnalyserNode | null }>({
    mic: null,
    player: null,
  })

  const ctxRef = useRef<AudioContext | null>(null)
  const micRef = useRef<MicCapture | null>(null)
  const playerRef = useRef<SpeechPlayer | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const sessionRef = useRef<SessionInfo | null>(null)
  const endedRef = useRef(false)
  const reconnectsRef = useRef(0)
  const pingRef = useRef<number | null>(null)
  const capturingRef = useRef(false)
  const lastAudioTurnRef = useRef<string | null>(null)
  const ignoredTurnsRef = useRef(new Set<string>())
  const serverStateRef = useRef<'listening' | 'processing' | 'speaking'>('listening')
  const localSpeakingRef = useRef(false)
  const settleStateRef = useRef<() => void>(() => {})

  const send = useCallback((payload: object | ArrayBuffer) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    ws.send(payload instanceof ArrayBuffer ? payload : JSON.stringify(payload))
    return true
  }, [])

  const settleState = useCallback(() => {
    if (endedRef.current) return
    if (playerRef.current?.playing || localSpeakingRef.current) setState('speaking')
    else if (capturingRef.current) setState('user_speaking')
    else if (serverStateRef.current === 'processing') setState('processing')
    else setState('listening')
  }, [])

  settleStateRef.current = settleState

  const addMessage = useCallback((m: ChatMessage) => setMessages((prev) => [...prev, m]), [])

  /** Fallback when server-side speech synthesis is unavailable: use the browser's built-in voice. */
  const speakLocally = useCallback((text: string) => {
    if (!('speechSynthesis' in window) || !text) return
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'en-IN'
    u.rate = 1.02
    u.onstart = () => {
      localSpeakingRef.current = true
      if (micRef.current) micRef.current.agentSpeaking = true
      setState('speaking')
    }
    const done = () => {
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) return
      localSpeakingRef.current = false
      if (micRef.current) micRef.current.agentSpeaking = false
      settleStateRef.current()
    }
    u.onend = done
    u.onerror = done
    window.speechSynthesis.speak(u)
  }, [])

  const stopSpeaking = useCallback(() => {
    if (lastAudioTurnRef.current) ignoredTurnsRef.current.add(lastAudioTurnRef.current)
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    localSpeakingRef.current = false
    playerRef.current?.stop()
    if (micRef.current) micRef.current.agentSpeaking = false
  }, [])

  /** One bubble per turn: create it on first text, then update it in place as text streams in. */
  const upsert = useCallback((id: string, role: ChatMessage['role'], text: string, extra: Partial<ChatMessage> = {}) => {
    setMessages((prev) => {
      const i = prev.findIndex((m) => m.id === id)
      if (i >= 0) {
        const copy = prev.slice()
        copy[i] = { ...copy[i], text, ...extra }
        return copy
      }
      return [...prev, { id, role, text, ...extra }]
    })
  }, [])

  const processingTimerRef = useRef<number | null>(null)
  const clearProcessingTimer = useCallback(() => {
    if (processingTimerRef.current) window.clearTimeout(processingTimerRef.current)
    processingTimerRef.current = null
  }, [])
  /** If nothing comes back (e.g. a cough was detected as speech), return to listening instead of hanging. */
  const startProcessingTimer = useCallback(() => {
    clearProcessingTimer()
    processingTimerRef.current = window.setTimeout(() => {
      serverStateRef.current = 'listening'
      settleState()
    }, 12000)
  }, [clearProcessingTimer, settleState])

  const handleEvent = useCallback(
    (ev: ServerEvent) => {
      switch (ev.type) {
        case 'ready':
          reconnectsRef.current = 0
          setConnection('connected')
          setContext(ev.context ?? {})
          if (ev.resumed && ev.history?.length) {
            setMessages(ev.history.map((h) => ({ id: uid(h.role), role: h.role, text: h.text })))
          }
          if (ev.mode === 'live') {
            serverStateRef.current = ev.resumed ? 'listening' : 'processing'
            settleState()
          }
          break
        case 'state':
          serverStateRef.current = ev.state
          if (ev.state === 'processing') setState('processing')
          else settleState()
          break
        case 'transcript_partial':
          if (ev.text) upsert(`u-${ev.turn_id}`, 'user', ev.text, { pending: true })
          break
        case 'transcript':
          if (ev.empty || !ev.text) {
            setError("Sorry, I didn't catch that. Please try again.")
            break
          }
          upsert(`u-${ev.turn_id}`, 'user', ev.text, { pending: false })
          break
        case 'assistant_partial':
          clearProcessingTimer()
          serverStateRef.current = 'listening'
          upsert(`a-${ev.turn_id}`, 'assistant', ev.text)
          break
        case 'assistant_text':
          clearProcessingTimer()
          if (ev.final) {
            serverStateRef.current = 'listening'
            settleState()
          }
          if (ev.final) upsert(`a-${ev.turn_id}`, 'assistant', ev.text, { interim: false })
          else upsert(`a-${ev.turn_id}-filler`, 'assistant', ev.text, { interim: true })
          break
        case 'audio':
          clearProcessingTimer()
          serverStateRef.current = 'listening'
          if (ignoredTurnsRef.current.has(ev.turn_id)) break
          lastAudioTurnRef.current = ev.turn_id
          if (ev.format === 'pcm16') playerRef.current?.enqueuePcm(ev.turn_id, ev.data, ev.sample_rate ?? 24000)
          else playerRef.current?.enqueue(ev.turn_id, ev.data)
          break
        case 'audio_interrupted':
          if (lastAudioTurnRef.current === ev.turn_id) stopSpeaking()
          settleState()
          break
        case 'audio_done':
          playerRef.current?.markDone(ev.turn_id)
          settleState()
          break
        case 'tts_unavailable':
          if (ignoredTurnsRef.current.has(ev.turn_id)) break
          lastAudioTurnRef.current = ev.turn_id
          speakLocally(ev.text)
          break
        case 'context':
          setContext(ev.context)
          break
        case 'handover':
          setHandover(true)
          break
        case 'emergency':
          setEmergency(true)
          break
        case 'error':
          setError(ev.message)
          if (!ev.recoverable) endedRef.current = true
          break
        case 'warning':
          setError(ev.message)
          break
        case 'session_ended':
          endedRef.current = true
          setState('ended')
          break
      }
    },
    [settleState, speakLocally, stopSpeaking, upsert, clearProcessingTimer],
  )

  const connect = useCallback(() => {
    const info = sessionRef.current
    if (!info) return
    setConnection(reconnectsRef.current > 0 ? 'reconnecting' : 'connecting')
    const ws = new WebSocket(wsUrl('/api/voice/stream'))
    wsRef.current = ws
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token: info.token }))
    ws.onmessage = (e) => {
      try {
        handleEvent(JSON.parse(e.data) as ServerEvent)
      } catch {
        /* ignore malformed frames */
      }
    }
    ws.onclose = (e) => {
      if (wsRef.current !== ws) return
      wsRef.current = null
      if (endedRef.current) {
        setConnection('disconnected')
        return
      }
      if (e.code === 4401 || e.code === 4404) {
        setError('Your session has expired. Please start a new conversation.')
        endedRef.current = true
        setConnection('disconnected')
        setState('ended')
        return
      }
      if (reconnectsRef.current >= MAX_RECONNECTS) {
        setError('Lost connection to the clinic server. Please check your internet and start again.')
        setConnection('disconnected')
        return
      }
      const delay = Math.min(8000, 500 * 2 ** reconnectsRef.current)
      reconnectsRef.current++
      setConnection('reconnecting')
      window.setTimeout(() => !endedRef.current && connect(), delay)
    }
  }, [handleEvent])

  const teardown = useCallback(() => {
    if (pingRef.current) window.clearInterval(pingRef.current)
    pingRef.current = null
    micRef.current?.stop()
    playerRef.current?.stop()
    const ws = wsRef.current
    wsRef.current = null
    ws?.close()
    ctxRef.current?.close().catch(() => {})
    ctxRef.current = null
    micRef.current = null
    playerRef.current = null
    setAnalysers({ mic: null, player: null })
  }, [])

  const start = useCallback(
    async ({ transcriptConsent }: { transcriptConsent: boolean }) => {
      setError(null)
      setMessages([])
      setContext({})
      setHandover(false)
      setEmergency(false)
      setMuted(false)
      endedRef.current = false
      reconnectsRef.current = 0
      ignoredTurnsRef.current.clear()
      setState('connecting')
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('This browser does not support microphone access. Please use a recent Chrome, Edge, Firefox or Safari.')
        }
        const ctx = new AudioContext()
        ctxRef.current = ctx
        // resume() can stay pending if the browser withholds audio; never let it block the start.
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))])

        const player = new SpeechPlayer(ctx)
        player.onStart = () => {
          if (micRef.current) micRef.current.agentSpeaking = true
          setState('speaking')
        }
        player.onIdle = () => {
          if (micRef.current) micRef.current.agentSpeaking = false
          settleState()
        }
        playerRef.current = player

        const mic = new MicCapture(ctx, {
          onSpeechStart: (bargeIn) => {
            if (bargeIn || playerRef.current?.playing) {
              stopSpeaking()
              send({ type: 'interrupt' })
            }
            capturingRef.current = true
            clearProcessingTimer()
            send({ type: 'audio_start', sample_rate: TARGET_RATE })
            setState('user_speaking')
          },
          onAudio: (pcm) => {
            if (capturingRef.current) send(pcm)
          },
          onSpeechEnd: () => {
            if (!capturingRef.current) return
            capturingRef.current = false
            send({ type: 'audio_end' })
            serverStateRef.current = 'processing'
            setState('processing')
            startProcessingTimer()
          },
        })
        try {
          await mic.start()
        } catch (err) {
          const name = (err as DOMException)?.name
          throw new Error(
            name === 'NotAllowedError'
              ? 'Microphone permission was denied. Please allow microphone access in your browser and try again.'
              : name === 'NotFoundError'
                ? 'No microphone was found. Please connect a microphone and try again.'
                : 'Could not start the microphone.',
          )
        }
        micRef.current = mic
        setAnalysers({ mic: mic.analyser, player: player.analyser })

        const info = await api.createSession(true, transcriptConsent)
        sessionRef.current = info
        setSession(info)
        connect()
        pingRef.current = window.setInterval(() => send({ type: 'ping' }), 25000)
      } catch (err) {
        teardown()
        setState('idle')
        setError(err instanceof ApiError || err instanceof Error ? err.message : 'Could not start the conversation.')
      }
    },
    [addMessage, connect, send, settleState, stopSpeaking, teardown],
  )

  const end = useCallback(() => {
    endedRef.current = true
    if (!send({ type: 'end_session' }) && sessionRef.current) {
      api.endSession(sessionRef.current.token).catch(() => {})
    }
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
    teardown()
    setConnection('disconnected')
    setState('ended')
  }, [send, teardown])

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m
      micRef.current?.setMuted(next)
      return next
    })
  }, [])

  const interrupt = useCallback(() => {
    stopSpeaking()
    send({ type: 'interrupt' })
    settleState()
  }, [send, settleState, stopSpeaking])

  const sendText = useCallback(
    (text: string) => {
      const t = text.trim()
      if (!t) return
      if (playerRef.current?.playing) stopSpeaking()
      if (send({ type: 'text', text: t })) {
        addMessage({ id: uid('user'), role: 'user', text: t })
        serverStateRef.current = 'processing'
        setState('processing')
      } else {
        setError('Not connected. Please wait while we reconnect.')
      }
    },
    [addMessage, send, stopSpeaking],
  )

  useEffect(() => () => teardown(), [teardown])

  return {
    state,
    connection,
    messages,
    context,
    error,
    muted,
    handover,
    emergency,
    session,
    micAnalyser: analysers.mic,
    playerAnalyser: analysers.player,
    start,
    end,
    toggleMute,
    sendText,
    interrupt,
    dismissError: () => setError(null),
  }
}
