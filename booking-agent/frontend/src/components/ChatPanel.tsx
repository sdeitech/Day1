import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ChatMessage, ChatOption, ConfirmationCard } from '../types'
import MessageBubble from './MessageBubble'

interface Props {
  messages: ChatMessage[]
  busy: boolean
  onSend: (text: string) => void
  onOption: (option: ChatOption) => void
  onConfirm: (card: ConfirmationCard) => Promise<void>
}

export default function ChatPanel({ messages, busy, onSend, onOption, onConfirm }: Props) {
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [messages])

  function send() {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    onSend(text)
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    }
  }

  return (
    <section className="panel" aria-label="Chat with the booking agent">
      <div className="panel-head">
        <h2>Booking assistant</h2>
        <span className="count">TEST PROVIDER</span>
      </div>

      <div className="messages" role="log" aria-live="polite" data-testid="message-list">
        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            onOption={onOption}
            onConfirm={onConfirm}
            optionsDisabled={busy}
          />
        ))}
        <div ref={endRef} />
      </div>

      <div className="composer">
        <label className="sr-only" htmlFor="chat-input">Message</label>
        <textarea
          id="chat-input"
          placeholder="e.g. Send 12 red roses to Priya tomorrow"
          value={draft}
          rows={1}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={busy}
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={send}
          disabled={busy || !draft.trim()}
          data-testid="send-button"
        >
          Send
        </button>
      </div>
    </section>
  )
}
