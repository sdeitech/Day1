import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, fetchSession, sendChatMessage } from "../api.js";

const STORAGE_KEY = "bookbot.sessionId";

const EMPTY_AGENT = {
  task_state: { intent: "unknown", collected_fields: [], missing_fields: [], next_step: "" },
  pending_confirmations: [],
  bookings: [],
};

/** Conversation state + actions. The server is the source of truth for agent state. */
export function useChat() {
  const [sessionId, setSessionId] = useState(() => localStorage.getItem(STORAGE_KEY));
  const [messages, setMessages] = useState([]);
  const [agent, setAgent] = useState(EMPTY_AGENT);
  const [traces, setTraces] = useState([]); // one entry per assistant turn
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  // Restore an existing conversation after a page reload.
  useEffect(() => {
    if (!sessionId) return;
    fetchSession(sessionId)
      .then((data) => {
        setMessages(data.transcript.map((m) => ({ role: m.role, text: m.text, error: m.error })));
        setAgent(pickAgent(data));
      })
      .catch(() => {
        localStorage.removeItem(STORAGE_KEY);
        setSessionId(null);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback(
    async (text) => {
      const message = text.trim();
      if (!message || inFlight.current) return;
      inFlight.current = true;
      setBusy(true);
      setMessages((m) => [...m, { role: "user", text: message }]);
      try {
        const data = await sendChatMessage(sessionId, message);
        applyTurn(data);
      } catch (err) {
        if (err instanceof ApiError && err.body?.session_id) {
          applyTurn(err.body, true); // agent-level error with a valid body (503 / 422)
        } else {
          setMessages((m) => [...m, { role: "assistant", text: err.message, error: true }]);
        }
      } finally {
        inFlight.current = false;
        setBusy(false);
      }

      function applyTurn(data, isError = false) {
        if (data.session_id && data.session_id !== sessionId) {
          localStorage.setItem(STORAGE_KEY, data.session_id);
          setSessionId(data.session_id);
        }
        setMessages((m) => [...m, { role: "assistant", text: data.reply, error: isError || !!data.error }]);
        setAgent(pickAgent(data));
        setTraces((t) => [...t, { userText: message, steps: data.steps || [], usage: data.usage }]);
      }
    },
    [sessionId],
  );

  const reset = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setSessionId(null);
    setMessages([]);
    setAgent(EMPTY_AGENT);
    setTraces([]);
  }, []);

  return { sessionId, messages, agent, traces, busy, send, reset };
}

function pickAgent(data) {
  return {
    task_state: data.task_state || EMPTY_AGENT.task_state,
    pending_confirmations: data.pending_confirmations || [],
    bookings: data.bookings || [],
  };
}
