import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api/client";
import { loadConversations, removeConversation, saveConversation } from "../storage";
import type { ChatMessage, ConversationSummary, PendingAction } from "../types";

export type Busy = "idle" | "sending" | "confirming" | "loading";

export interface ChatError {
  message: string;
  retryText?: string;
}

const localMessage = (role: ChatMessage["role"], content: string): ChatMessage => ({
  id: `local-${crypto.randomUUID()}`,
  role,
  content,
  metadata: null,
  createdAt: new Date().toISOString(),
});

export function useChat() {
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState<Busy>("idle");
  const [error, setError] = useState<ChatError | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>(() => loadConversations());
  const activeRef = useRef<string | undefined>(undefined);
  activeRef.current = conversationId;

  const remember = useCallback((id: string, title: string) => {
    setConversations(saveConversation({ id, title: title.slice(0, 60), updatedAt: new Date().toISOString() }));
  }, []);

  const send = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || busy !== "idle") return;
      setError(null);
      setBusy("sending");
      setMessages((m) => [...m, localMessage("USER", trimmed)]);
      try {
        const res = await api.sendMessage(trimmed, activeRef.current);
        setConversationId(res.conversationId);
        setMessages((m) => [...m, res.message]);
        setPendingAction(res.pendingAction);
        const existingTitle = conversations.find((c) => c.id === res.conversationId)?.title;
        remember(res.conversationId, existingTitle ?? trimmed);
      } catch (e) {
        const message = e instanceof ApiError ? e.message : "Something went wrong. Please try again.";
        setError({ message, retryText: trimmed });
      } finally {
        setBusy("idle");
      }
    },
    [busy, conversations, remember],
  );

  const retry = useCallback(() => {
    if (!error?.retryText) return;
    const text = error.retryText;
    // Drop the optimistic copy of the failed message before resending it.
    setMessages((m) => {
      const lastIndex = m.map((x) => x.content).lastIndexOf(text);
      return lastIndex >= 0 && m[lastIndex]?.id.startsWith("local-") ? m.filter((_, i) => i !== lastIndex) : m;
    });
    setError(null);
    void send(text);
  }, [error, send]);

  const resolvePending = useCallback(
    async (kind: "confirm" | "discard") => {
      if (!conversationId || !pendingAction || busy !== "idle") return;
      setError(null);
      setBusy("confirming");
      try {
        if (kind === "confirm") {
          const res = await api.confirmAction(conversationId, pendingAction.id);
          setMessages((m) => [...m, localMessage("USER", "✔ Confirmed"), ...(res.message ? [res.message] : [])]);
        } else {
          const res = await api.discardAction(conversationId, pendingAction.id);
          setMessages((m) => [...m, localMessage("USER", "✖ Cancelled the summary"), res.message]);
        }
        setPendingAction(null);
      } catch (e) {
        setError({ message: e instanceof ApiError ? e.message : "Could not complete that. Please try again." });
        // The server is the source of truth: reload so the transcript shows the recorded outcome.
        try {
          const convo = await api.getConversation(conversationId);
          setMessages(convo.messages);
          setPendingAction(convo.pendingAction);
        } catch {
          /* keep current view */
        }
      } finally {
        setBusy("idle");
      }
    },
    [busy, conversationId, pendingAction],
  );

  const open = useCallback(async (id: string) => {
    setBusy("loading");
    setError(null);
    try {
      const convo = await api.getConversation(id);
      setConversationId(convo.id);
      setMessages(convo.messages);
      setPendingAction(convo.pendingAction);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setConversations(removeConversation(id));
      setError({ message: e instanceof ApiError ? e.message : "Could not load that conversation." });
    } finally {
      setBusy("idle");
    }
  }, []);

  const newChat = useCallback(() => {
    setConversationId(undefined);
    setMessages([]);
    setPendingAction(null);
    setError(null);
  }, []);

  const forget = useCallback(
    (id: string) => {
      setConversations(removeConversation(id));
      if (id === conversationId) newChat();
    },
    [conversationId, newChat],
  );

  // Hide the Confirm button once the summary expires (the server would refuse it anyway).
  useEffect(() => {
    if (!pendingAction) return;
    const ms = new Date(pendingAction.expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => setPendingAction(null), Math.max(0, ms));
    return () => clearTimeout(timer);
  }, [pendingAction]);

  return {
    conversationId,
    messages,
    pendingAction,
    busy,
    error,
    conversations,
    send,
    retry,
    confirm: () => resolvePending("confirm"),
    discard: () => resolvePending("discard"),
    open,
    newChat,
    forget,
    dismissError: () => setError(null),
  };
}
