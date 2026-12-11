// All communication with the backend lives here.
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export interface ChatResponse {
  answer: string;
  usage: { costUsd: number; inputTokens: number; outputTokens: number; durationMs: number };
}

export async function sendMessage(message: string): Promise<ChatResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/chat`, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message }),
    });
  } catch {
    throw new Error("Cannot reach the backend. Is it running?");
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error ?? `Request failed (${response.status}).`);
  }
  return data as ChatResponse;
}
