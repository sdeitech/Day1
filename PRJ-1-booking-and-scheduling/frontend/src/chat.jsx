import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from './api.js';
import { useSession } from './session.jsx';
import { failureText } from './lib/chatHelpers.js';

// The assistant's state lives here, above every page, so a conversation survives moving between screens.
// Everything the person does here is typed. Intent, confirmations and choices are all read from their words
// by the server; nothing in this file turns a click into a request.
// The widget in components/ChatWidget.jsx only draws it.
const Ctx = createContext(null);
export const useChat = () => useContext(Ctx);

export function ChatProvider({ children }) {
  const { token, refresh } = useSession();
  const { pathname } = useLocation();
  const page = pathname.startsWith('/clinic') ? 'clinic' : pathname.startsWith('/flowers') ? 'shop' : 'other';

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [busy, setBusy] = useState(false);

  const session = useRef({ id: null, lastText: '', needsSignIn: false });
  const busyRef = useRef(false);
  const nextId = useRef(1);
  const pageRef = useRef(page);
  pageRef.current = page;
  const sendRef = useRef(null);
  const lastToken = useRef(token);

  const push = useCallback((m) => {
    const id = nextId.current++;
    setMessages((ms) => [...ms, { id, ...m }]);
    return id;
  }, []);

  const reset = useCallback(() => {
    session.current = { id: null, lastText: '', needsSignIn: false };
    busyRef.current = false;
    setMessages([]);
    setBusy(false);
  }, []);

  const send = useCallback(async (text, { replay = false } = {}) => {
    const message = text.trim();
    if (!message || busyRef.current) return;
    session.current.lastText = message;
    busyRef.current = true;
    setBusy(true);
    if (!replay) push({ role: 'user', text: message });
    try {
      const body = { ...(session.current.id && { sessionId: session.current.id }), message, page: pageRef.current };
      const data = await api('/chat', { method: 'POST', body });
      session.current.id = data.sessionId;
      session.current.needsSignIn = data.status === 'signin';
      push({ role: 'agent', text: data.reply, status: data.status, ticketId: data.ticketId ?? null });
      refresh(); // the screens reload, so a booking or order made in chat shows up there
    } catch (err) {
      if (err?.status === 404) session.current.id = null;
      push({ role: 'note', text: failureText(err) });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [push, refresh]);
  sendRef.current = send;

  // A conversation belongs to one person. Signing in or out starts a fresh one, with one exception: if the assistant
  // had just asked the person to sign in, the chat carries on and the last request is repeated for the new person.
  useEffect(() => {
    if (lastToken.current === token) return;
    lastToken.current = token;
    if (token && session.current.needsSignIn && session.current.lastText) {
      const text = session.current.lastText;
      session.current = { id: null, lastText: text, needsSignIn: false };
      sendRef.current(text, { replay: true });
    } else {
      reset();
    }
  }, [token, reset]);

  const value = { open, setOpen, messages, busy, send, reset, page };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
