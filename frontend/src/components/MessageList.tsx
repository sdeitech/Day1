import { useEffect, useRef } from "react";
import type { Busy } from "../hooks/useChat";
import type { ChatMessage, PendingAction } from "../types";
import { ConfirmationCard } from "./ConfirmationCard";
import { SummaryCard } from "./SummaryCard";

interface Props {
  messages: ChatMessage[];
  pendingAction: PendingAction | null;
  busy: Busy;
  onConfirm: () => void;
  onDiscard: () => void;
  onSuggestion: (text: string) => void;
}

const SUGGESTIONS = [
  "Which doctors do you have?",
  "I'd like to book a cardiologist tomorrow",
  "What flowers do you have?",
  "Send 12 red roses to my mum on Friday",
  "Track my order",
];

export function MessageList({ messages, pendingAction, busy, onConfirm, onDiscard, onSuggestion }: Props) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [messages.length, busy]);

  if (messages.length === 0 && busy === "idle") {
    return (
      <div className="empty">
        <h2>How can I help today?</h2>
        <p className="muted">Book a doctor at CareWell Clinic or send flowers with Bloom Florist.</p>
        <div className="chips">
          {SUGGESTIONS.map((s) => (
            <button key={s} className="chip" onClick={() => onSuggestion(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="messages" role="log" aria-live="polite">
      {messages.map((m) => {
        const summary = m.metadata?.pendingAction;
        const isActive = Boolean(summary && pendingAction && summary.id === pendingAction.id);
        return (
          <div key={m.id} className={`message ${m.role === "USER" ? "user" : "assistant"}`}>
            <div className="bubble">{m.content}</div>
            {summary && (
              <SummaryCard summary={summary.summary} active={isActive} busy={busy === "confirming"} onConfirm={onConfirm} onDiscard={onDiscard} />
            )}
            {m.metadata?.confirmation && <ConfirmationCard confirmation={m.metadata.confirmation} />}
          </div>
        );
      })}
      {(busy === "sending" || busy === "loading") && (
        <div className="message assistant">
          <div className="bubble typing" aria-label="Assistant is typing">
            <span />
            <span />
            <span />
          </div>
        </div>
      )}
      <div ref={endRef} />
    </div>
  );
}
