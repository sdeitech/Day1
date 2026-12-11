import type { ConversationSummary } from "./types";

// Conversation ids act as access tokens, so history is kept only in this browser.
const KEY = "booking-assistant.conversations.v1";

export function loadConversations(): ConversationSummary[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]") as ConversationSummary[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveConversation(entry: ConversationSummary): ConversationSummary[] {
  const next = [entry, ...loadConversations().filter((c) => c.id !== entry.id)].slice(0, 30);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function removeConversation(id: string): ConversationSummary[] {
  const next = loadConversations().filter((c) => c.id !== id);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}
