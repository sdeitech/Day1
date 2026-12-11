import { useEffect, useState } from "react";
import { api } from "./api/client";
import { Composer } from "./components/Composer";
import { MessageList } from "./components/MessageList";
import { Sidebar } from "./components/Sidebar";
import { useChat } from "./hooks/useChat";
import type { Health } from "./types";

export function App() {
  const chat = useChat();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setHealthError(true));
  }, []);

  const select = (id: string) => {
    setSidebarOpen(false);
    void chat.open(id);
  };

  return (
    <div className="layout">
      <Sidebar
        conversations={chat.conversations}
        activeId={chat.conversationId}
        open={sidebarOpen}
        onSelect={select}
        onNew={() => {
          chat.newChat();
          setSidebarOpen(false);
        }}
        onForget={chat.forget}
        onClose={() => setSidebarOpen(false)}
      />
      <main className="chat">
        <header className="topbar">
          <button className="btn ghost menu" onClick={() => setSidebarOpen(true)} aria-label="Open history">
            ☰
          </button>
          <div>
            <h1>Booking Assistant</h1>
            <p className="muted small">🩺 CareWell Clinic · 💐 Bloom Florist</p>
          </div>
          <div className="badges">
            {health && (
              <span className={`badge ${health.aiMode === "mock" ? "warn" : "ok"}`} title="AI provider in use">
                {health.aiMode === "mock" ? "Mock AI (local)" : "OpenAI"}
              </span>
            )}
            {health?.demoMode && <span className="badge warn">Demo data</span>}
            {(healthError || health?.database === "down") && <span className="badge err">Backend offline</span>}
          </div>
        </header>

        {health?.aiMode === "mock" && (
          <div className="banner">
            Local mock AI mode: replies come from a rule-based assistant using the real booking tools. Set OPENAI_API_KEY on the backend to use OpenAI.
          </div>
        )}

        <MessageList
          messages={chat.messages}
          pendingAction={chat.pendingAction}
          busy={chat.busy}
          onConfirm={() => void chat.confirm()}
          onDiscard={() => void chat.discard()}
          onSuggestion={(s) => void chat.send(s)}
        />

        {chat.error && (
          <div className="error" role="alert">
            <span>{chat.error.message}</span>
            <span className="error-actions">
              {chat.error.retryText && (
                <button className="btn small" onClick={chat.retry}>
                  Retry
                </button>
              )}
              <button className="btn ghost small" onClick={chat.dismissError} aria-label="Dismiss error">
                ✕
              </button>
            </span>
          </div>
        )}

        <Composer disabled={chat.busy !== "idle"} onSend={(t) => void chat.send(t)} />
      </main>
    </div>
  );
}
