import { useCallback, useEffect, useRef, useState } from 'react'

const SpeechRecognitionImpl =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null

// BCP-47 codes for both SpeechRecognition (STT) and SpeechSynthesis (TTS).
// The LLM itself understands/replies in far more languages than this list
// (see _MULTILINGUAL_INSTRUCTION in agent.py) — this list is only the set
// the browser's mic/speaker need an explicit code for; typed chat has no
// such limit.
export const SUPPORTED_VOICE_LANGUAGES = [
  { code: 'en-US', label: 'English' },
  { code: 'es-ES', label: 'Español' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'hi-IN', label: 'हिन्दी' },
  { code: 'pt-BR', label: 'Português' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'zh-CN', label: '中文' },
  { code: 'ar-SA', label: 'العربية' },
  { code: 'ja-JP', label: '日本語' },
]

export function useSpeechToText({ onResult, lang = 'en-US' } = {}) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState(null)
  const recognitionRef = useRef(null)
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult
  const langRef = useRef(lang)
  langRef.current = lang

  const supported = Boolean(SpeechRecognitionImpl)

  const start = useCallback(() => {
    if (!supported || recognitionRef.current) return
    setError(null)
    const recognition = new SpeechRecognitionImpl()
    recognition.lang = langRef.current
    recognition.interimResults = false
    recognition.maxAlternatives = 1

    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim()
      if (transcript) onResultRef.current?.(transcript)
    }
    recognition.onerror = (event) => setError(event.error || 'speech_recognition_error')
    recognition.onend = () => {
      setListening(false)
      recognitionRef.current = null
    }

    recognitionRef.current = recognition
    setListening(true)
    recognition.start()
  }, [supported])

  const stop = useCallback(() => {
    recognitionRef.current?.stop()
  }, [])

  useEffect(() => () => recognitionRef.current?.stop(), [])

  return { supported, listening, error, start, stop }
}

export function useTextToSpeech({ lang = 'en-US' } = {}) {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window
  const [enabled, setEnabled] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const langRef = useRef(lang)
  langRef.current = lang

  const speak = useCallback(
    (text) => {
      if (!supported || !enabled || !text) return
      window.speechSynthesis.cancel()
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = langRef.current
      utterance.onstart = () => setSpeaking(true)
      utterance.onend = () => setSpeaking(false)
      utterance.onerror = () => setSpeaking(false)
      window.speechSynthesis.speak(utterance)
    },
    [supported, enabled],
  )

  const cancel = useCallback(() => {
    if (supported) window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [supported])

  const toggleEnabled = useCallback(() => {
    setEnabled((prev) => {
      if (prev) cancel()
      return !prev
    })
  }, [cancel])

  useEffect(() => () => {
    if (supported) window.speechSynthesis.cancel()
  }, [supported])

  return { supported, enabled, speaking, speak, cancel, toggleEnabled }
}
