import { useRef, useState } from 'react'
import { Loader2, Mic, Send, Square, Upload } from 'lucide-react'
import type { InputMode } from '../../types'
import { useVoiceCapture } from '../../hooks/useVoiceCapture'
import { Button } from '../ui/Button'
import { cn } from '../../utils/cn'

interface Props {
  placeholder: string
  submitLabel: string
  busy: boolean
  disabled?: boolean
  maxChars: number
  serverTranscription: boolean
  transcribe: (audio: Blob) => Promise<string>
  onSubmit: (text: string, mode: InputMode) => Promise<boolean>
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`

/**
 * Text box + voice. Voice is transcribed into the same editable box so the user can fix recognition errors
 * before extraction; the input is then submitted as VOICE.
 */
export function Composer({ placeholder, submitLabel, busy, disabled, maxChars, serverTranscription, transcribe, onSubmit }: Props) {
  const [text, setText] = useState('')
  const [usedVoice, setUsedVoice] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const voice = useVoiceCapture({
    serverAvailable: serverTranscription,
    transcribe,
    onText: (t) => {
      setUsedVoice(true)
      setText((prev) => (prev.trim() ? `${prev.trimEnd()} ${t}` : t))
    },
  })
  const recording = voice.state === 'recording'
  const transcribing = voice.state === 'transcribing'
  const tooLong = text.length > maxChars
  const canSubmit = !!text.trim() && !tooLong && !busy && !disabled && !recording && !transcribing

  const submit = async () => {
    if (!canSubmit) return
    const ok = await onSubmit(text.trim(), usedVoice ? 'VOICE' : 'TEXT')
    if (ok) {
      setText('')
      setUsedVoice(false)
    }
  }

  return (
    <div>
      <div className={cn('rounded-xl border bg-surface transition-colors', recording ? 'border-red-400 ring-2 ring-red-400/20' : 'border-line focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20')}>
        <textarea
          aria-label="Input text"
          value={recording && voice.interim ? `${text}${text ? ' ' : ''}${voice.interim}` : text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              submit()
            }
          }}
          readOnly={recording && voice.engine === 'browser'}
          placeholder={placeholder}
          rows={7}
          className="block w-full resize-y rounded-xl bg-transparent px-3.5 py-3 text-sm placeholder:text-muted/70 focus:outline-none"
        />
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-2.5 py-2">
          {voice.engine !== 'none' && (
            <Button
              size="sm"
              variant={recording ? 'danger' : 'outline'}
              onClick={recording ? voice.stop : voice.start}
              disabled={busy || disabled || transcribing}
              icon={recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              aria-label={recording ? 'Stop recording' : 'Start voice input'}
            >
              {recording ? `Stop ${mmss(voice.elapsed)}` : voice.engine === 'browser' ? 'Dictate' : 'Record'}
            </Button>
          )}
          {voice.engine === 'server' && (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => fileRef.current?.click()}
                disabled={busy || disabled || recording || transcribing}
                icon={<Upload className="h-3.5 w-3.5" />}
              >
                Audio file
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="audio/*,video/webm,video/mp4"
                className="hidden"
                aria-label="Upload audio file"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) voice.uploadFile(f)
                  e.target.value = ''
                }}
              />
            </>
          )}
          {transcribing && (
            <span className="flex items-center gap-1.5 text-xs text-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Transcribing…
            </span>
          )}
          {recording && <span className="flex items-center gap-1.5 text-xs text-red-600"><span className="h-2 w-2 animate-pulse rounded-full bg-red-600" />Listening</span>}
          {usedVoice && !recording && !transcribing && (
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-800 dark:bg-violet-900/40 dark:text-violet-300">Voice transcript — edit if needed</span>
          )}
          <span className={cn('ml-auto text-xs', tooLong ? 'text-red-600' : 'text-muted')}>
            {text.length.toLocaleString()} / {maxChars.toLocaleString()}
          </span>
          <Button size="sm" onClick={submit} disabled={!canSubmit} loading={busy} icon={<Send className="h-3.5 w-3.5" />}>
            {submitLabel}
          </Button>
        </div>
      </div>
      {voice.error && (
        <p role="alert" className="mt-1.5 text-xs text-red-600">
          {voice.error}
        </p>
      )}
      {voice.engine === 'none' && <p className="mt-1.5 text-xs text-muted">Voice input is not available in this browser — type or paste text instead.</p>}
      {voice.engine === 'browser' && <p className="mt-1.5 text-xs text-muted">Using your browser's dictation (server transcription is not configured).</p>}
    </div>
  )
}
