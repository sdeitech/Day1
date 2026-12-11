import type { ChatView } from "./types";

async function request(path: string, init?: RequestInit): Promise<ChatView> {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail ?? `Request failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  get: (threadId: string) => request(`/chat/${threadId}`),
  send: (threadId: string | null, message: string) =>
    request("/chat/message", { method: "POST", body: JSON.stringify({ thread_id: threadId, message }) }),
  resume: (threadId: string, value: Record<string, unknown>) =>
    request("/chat/resume", { method: "POST", body: JSON.stringify({ thread_id: threadId, value }) }),
};

export const formatSlot = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  });
export const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
