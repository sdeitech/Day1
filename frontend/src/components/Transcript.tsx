import { useEffect, useRef, useState } from 'react'
import type { ChatMessage } from '../types'
import { PlusIcon, SendIcon } from './Icons'

export function Transcript({ messages, onSend, disabled }: { messages: ChatMessage[]; onSend: (t: string) => void; disabled: boolean }) {
  const endRef = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState('')

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  return (
    <section className="flex min-h-[420px] flex-col rounded-3xl border border-slate-200 bg-white shadow-sm lg:h-[calc(100vh-10rem)]">
      <div className="border-b border-slate-100 px-5 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Conversation</h2>
        <p className="text-xs text-slate-500">Live transcript of your call</p>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 sm:px-5" role="log" aria-live="polite">
        {messages.length === 0 && <p className="mt-10 text-center text-sm text-slate-400">The transcript will appear here.</p>}
        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[80%] rounded-2xl rounded-br-md bg-sky-600 px-4 py-2.5 text-sm text-white shadow-sm">
                {m.pending ? (
                  <span className="flex gap-1 py-1">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="animate-dot h-1.5 w-1.5 rounded-full bg-white" style={{ animationDelay: `${i * 0.15}s` }} />
                    ))}
                  </span>
                ) : (
                  m.text
                )}
              </div>
            </div>
          ) : (
            <div key={m.id} className="flex items-end gap-2">
              <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-700 text-white">
                <PlusIcon className="h-3.5 w-3.5" />
              </div>
              <div
                className={`max-w-[80%] rounded-2xl rounded-bl-md px-4 py-2.5 text-sm shadow-sm ${
                  m.interim ? 'bg-slate-50 italic text-slate-500' : 'bg-slate-100 text-slate-800'
                }`}
              >
                {m.text}
              </div>
            </div>
          ),
        )}
        <div ref={endRef} />
      </div>
      <form
        className="flex gap-2 border-t border-slate-100 p-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!draft.trim()) return
          onSend(draft)
          setDraft('')
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={disabled}
          placeholder={disabled ? 'Start a conversation to type' : 'Prefer typing? Write a message…'}
          className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm outline-none transition focus:border-brand-500 focus:bg-white focus:ring-2 focus:ring-brand-100 disabled:opacity-60"
          maxLength={2000}
        />
        <button
          type="submit"
          disabled={disabled || !draft.trim()}
          className="grid h-10 w-10 place-items-center rounded-xl bg-brand-700 text-white transition hover:bg-brand-800 disabled:opacity-40"
          aria-label="Send message"
        >
          <SendIcon className="h-4 w-4" />
        </button>
      </form>
    </section>
  )
}
