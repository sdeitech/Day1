import type { ConversationSummary } from "../types";

interface Props {
  conversations: ConversationSummary[];
  activeId?: string;
  open: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onForget: (id: string) => void;
  onClose: () => void;
}

export function Sidebar({ conversations, activeId, open, onSelect, onNew, onForget, onClose }: Props) {
  return (
    <aside className={`sidebar ${open ? "open" : ""}`} aria-label="Conversation history">
      <div className="sidebar-head">
        <button className="btn primary block" onClick={onNew}>
          + New chat
        </button>
        <button className="btn ghost close-sidebar" onClick={onClose} aria-label="Close history">
          ✕
        </button>
      </div>
      <h4 className="muted">History</h4>
      {conversations.length === 0 && <p className="muted small">Your conversations will appear here.</p>}
      <ul>
        {conversations.map((c) => (
          <li key={c.id} className={c.id === activeId ? "active" : ""}>
            <button className="convo" onClick={() => onSelect(c.id)} title={c.title}>
              <span className="title">{c.title}</span>
              <span className="muted small">{new Date(c.updatedAt).toLocaleString()}</span>
            </button>
            <button className="forget" onClick={() => onForget(c.id)} aria-label={`Remove ${c.title} from history`}>
              ×
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
