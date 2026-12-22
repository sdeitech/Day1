import ChatWindow from "./components/ChatWindow.jsx";
import AgentPanel from "./components/AgentPanel.jsx";
import { useChat } from "./hooks/useChat.js";

export default function App() {
  const chat = useChat();
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>◆</span>
          <div>
            <h1>BookBot</h1>
            <p>Agentic booking assistant · clinics &amp; florist</p>
          </div>
        </div>
        <button className="ghost" onClick={chat.reset} disabled={chat.busy}>
          New conversation
        </button>
      </header>
      <main className="layout">
        <ChatWindow messages={chat.messages} busy={chat.busy} onSend={chat.send} />
        <AgentPanel agent={chat.agent} traces={chat.traces} busy={chat.busy} onSend={chat.send} />
      </main>
    </div>
  );
}
