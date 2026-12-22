import { useEffect, useRef, useState } from "react";

const SUGGESTIONS = [
  "I have a skin rash - can I see a dermatologist in Pune this week?",
  "Send a dozen red roses to my mom tomorrow",
  "Book 2 seats in a beginner bouquet workshop",
  "My son has a fever, is a pediatrician free on Saturday in Mumbai?",
];

export default function ChatWindow({ messages, busy, onSend }) {
  const [draft, setDraft] = useState("");
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const submit = (e) => {
    e.preventDefault();
    if (!draft.trim() || busy) return;
    onSend(draft);
    setDraft("");
  };

  return (
    <section className="chat" aria-label="Conversation">
      <div className="messages" role="log" aria-live="polite">
        {messages.length === 0 && (
          <div className="welcome">
            <h2>What would you like to book?</h2>
            <p>Describe it in your own words. I'll check live availability, ask for anything missing, and confirm with you before booking.</p>
            <div className="suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="chip" onClick={() => onSend(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}${m.error ? " error" : ""}`}>
            {m.text}
          </div>
        ))}
        {busy && (
          <div className="bubble assistant thinking" aria-label="Assistant is working">
            <span className="dot" /><span className="dot" /><span className="dot" />
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form className="composer" onSubmit={submit}>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) submit(e);
          }}
          placeholder="Type your request…  (Enter to send, Shift+Enter for a new line)"
          rows={2}
          maxLength={2000}
          aria-label="Message"
        />
        <button type="submit" disabled={busy || !draft.trim()}>
          Send
        </button>
      </form>
    </section>
  );
}
