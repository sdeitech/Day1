import { useEffect, useRef, useState } from 'react';
import { useChat } from '../chat.jsx';
import { splitLinks } from '../lib/chatHelpers.js';

function Text({ text }) {
  return splitLinks(text).map((p, i) => (p.href
    ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
    : <span key={i}>{p.text}</span>));
}

function Message({ m }) {
  if (m.role === 'user') return <div className="msg user"><div className="bubble">{m.text}</div></div>;
  if (m.role === 'note') return <div className="msg note"><div className="bubble">{m.text}</div></div>;
  return (
    <div className="msg agent">
      <div className="bubble"><Text text={m.text} /></div>
      {m.ticketId && <p className="note-line">Passed to our staff (reference {m.ticketId}). A person takes it from here.</p>}
    </div>
  );
}

export default function ChatWidget() {
  const { open, setOpen, messages, busy, send, reset } = useChat();
  const [draft, setDraft] = useState('');
  const logRef = useRef(null);
  const inputRef = useRef(null);
  const launcherRef = useRef(null);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [messages, busy, open]);

  useEffect(() => {
    if (open && !busy) inputRef.current?.focus();
  }, [open, busy, messages.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { setOpen(false); launcherRef.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  function submit(e) {
    e.preventDefault();
    if (!draft.trim() || busy) return;
    const text = draft;
    setDraft('');
    send(text);
  }

  return (
    <>
      {!open && (
        <button ref={launcherRef} type="button" className="launcher" onClick={() => setOpen(true)} aria-label="Open the assistant">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" /></svg>
          <span>Assistant</span>
        </button>
      )}
      {open && (
        <section className="chat-panel" role="dialog" aria-label="Assistant" aria-modal="false">
          <header className="chat-head">
            <div>
              <h2>Assistant</h2>
              <p className="muted small">Maple Street Clinic &amp; Flowers</p>
            </div>
            <div className="btn-row">
              <button type="button" className="btn ghost small" onClick={reset}>New chat</button>
              <button type="button" className="btn ghost small" onClick={() => { setOpen(false); launcherRef.current?.focus(); }} aria-label="Close the assistant">Close</button>
            </div>
          </header>

          <div className="chat-log" ref={logRef} role="log" aria-live="polite" aria-relevant="additions">
            <div className="msg agent"><div className="bubble">Hi, I am the Maple Street assistant. I can book, move or cancel a clinic appointment, and order or cancel flowers. Just tell me what you need.</div></div>
            {messages.map((m) => <Message key={m.id} m={m} />)}
            {busy && <div className="typing" role="status" aria-label="The assistant is typing"><i /><i /><i /></div>}
          </div>

          <form className="composer" onSubmit={submit}>
            <label htmlFor="chat-input" className="sr">Message the assistant</label>
            <textarea
              id="chat-input"
              ref={inputRef}
              rows={1}
              maxLength={1000}
              value={draft}
              placeholder="Type a message…"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(e); } }}
            />
            <button type="submit" className="btn primary" disabled={busy || !draft.trim()}>Send</button>
          </form>
        </section>
      )}
    </>
  );
}
