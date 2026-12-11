import type { ActionConfirmation, ChatMessage, ConversationResponse, Health, SendMessageResponse } from "../types";

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    });
  } catch {
    throw new ApiError("Can't reach the booking server. Check that the backend is running.", 0, "NETWORK_ERROR");
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { code: string; message: string } }) | null;
  if (!res.ok) {
    throw new ApiError(body?.error?.message ?? `Request failed (${res.status})`, res.status, body?.error?.code ?? "HTTP_ERROR");
  }
  return body as T;
}

export const api = {
  health: () => call<Health>("/health"),
  sendMessage: (message: string, conversationId?: string) =>
    call<SendMessageResponse>("/chat/messages", { method: "POST", body: JSON.stringify({ message, conversationId }) }),
  getConversation: (id: string) => call<ConversationResponse>(`/chat/conversations/${id}`),
  confirmAction: (conversationId: string, actionId: string) =>
    call<{ confirmation: ActionConfirmation; alreadyConfirmed: boolean; message: ChatMessage | null }>(
      `/chat/conversations/${conversationId}/actions/${actionId}/confirm`,
      { method: "POST" },
    ),
  discardAction: (conversationId: string, actionId: string) =>
    call<{ message: ChatMessage }>(`/chat/conversations/${conversationId}/actions/${actionId}/discard`, { method: "POST" }),
};
