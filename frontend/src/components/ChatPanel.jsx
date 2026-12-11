import { useEffect, useRef, useState } from 'react'
import { useSpeechToText } from '../useVoice.js'
import { IconAlert, IconMic, IconRobot, IconSend, IconStop, IconUser } from '../icons.jsx'

const AVATAR_ICONS = { user: IconUser, agent: IconRobot, system: IconAlert }

function formatTime(ts) {
  if (!ts) return ''
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export default function ChatPanel({ messages, onSend, disabled, thinking = false, voiceLang = 'en-US' }) {
  const [draft, setDraft] = useState('')
  const logRef = useRef(null)

  const { supported: micSupported, listening, error: micError, start, stop } = useSpeechToText({
    lang: voiceLang,
    onResult: (transcript) => {
      setDraft(transcript)
    },
  })

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight
    }
  }, [messages, thinking])

  function handleSubmit(event) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || disabled) return
    onSend(text)
    setDraft('')
  }

  function handleMicClick() {
    if (listening) {
      stop()
    } else {
      start()
    }
  }

  return (
    <section className="chat-panel">
      <div className="chat-log" ref={logRef} aria-live="polite">
        {messages.map((msg, index) => {
          const AvatarIcon = AVATAR_ICONS[msg.role]
          return (
            <div key={index} className={`msg-row ${msg.role}`}>
              {msg.role !== 'system' && (
                <span className="msg-avatar" aria-hidden="true">
                  <AvatarIcon width={16} height={16} />
                </span>
              )}
              <div className="msg-bubble">
                <div className="msg">{msg.text}</div>
                {msg.role !== 'system' && msg.ts && <span className="msg-time">{formatTime(msg.ts)}</span>}
              </div>
            </div>
          )
        })}
        {thinking && (
          <div className="msg-row agent typing-row">
            <span className="msg-avatar" aria-hidden="true">
              <IconRobot width={16} height={16} />
            </span>
            <div className="typing-dots" aria-label="Agent is typing">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
      </div>
      {micError && <div className="mic-error">Microphone error: {micError}</div>}
      <form className="chat-form" onSubmit={handleSubmit}>
        <input
          type="text"
          autoComplete="off"
          placeholder={listening ? 'Listening…' : 'Type your message…'}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={disabled}
        />
        {micSupported && (
          <button
            type="button"
            className={`mic-button${listening ? ' listening' : ''}`}
            onClick={handleMicClick}
            disabled={disabled}
            aria-pressed={listening}
            aria-label={listening ? 'Stop voice input' : 'Start voice input'}
            title={listening ? 'Stop listening' : 'Speak your message'}
          >
            {listening ? <IconStop width={16} height={16} /> : <IconMic width={18} height={18} />}
          </button>
        )}
        <button type="submit" className="send-button" disabled={disabled || !draft.trim()} aria-label="Send message">
          <IconSend width={17} height={17} />
        </button>
      </form>
    </section>
  )
}
