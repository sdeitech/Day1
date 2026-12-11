// Thin client for the /api/v1 backend. The token lives in sessionStorage (dev login only).

const BASE = "/api/v1";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function getToken(): string | null {
  return sessionStorage.getItem("token");
}

export function setSession(token: string, user: unknown) {
  sessionStorage.setItem("token", token);
  sessionStorage.setItem("user", JSON.stringify(user));
}

export function clearSession() {
  sessionStorage.clear();
}

export function newId(): string {
  return crypto.randomUUID();
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const token = getToken();
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Backend errors look like {status, code, detail}.
    const detail = typeof data?.detail === "string" ? data.detail : `Request failed (${res.status})`;
    throw new ApiError(res.status, data?.code ?? "ERROR", detail);
  }
  return data as T;
}

// ---- types -------------------------------------------------------------
export interface SystemInfo {
  llm_mode: "claude" | "offline";
  llm_model: string | null;
  environment: string;
  domains: { id: string; name: string }[];
  providers: { key: string; name: string; is_mock: boolean }[];
}

export interface OptionItem {
  option_id: string;
  provider_key: string;
  provider_name: string;
  title: string;
  subtitle: string;
  price: string | null;
  starts_at_utc: string | null;
  is_alternative: boolean;
  alternative_reason: string | null;
}

export interface Payload {
  type: "text" | "options" | "confirmation" | "booking_status";
  text: string;
  booking_id?: string;
  option_set_id?: string;
  options?: OptionItem[];
  confirmation_id?: string;
  operation?: string;
  details_hash?: string;
  title?: string;
  rows?: [string, string][];
  terms?: string[];
  total?: string | null;
  is_mock?: boolean;
  expires_at?: string;
  status?: string;
  payment_status?: string;
  provider_reference?: string | null;
  domain?: string;
}

export interface Message {
  seq: number;
  role: "user" | "assistant";
  content: string;
  payload: Payload;
  created_at: string;
}

export interface Booking {
  id: string;
  domain_id: string;
  status: string;
  payment_status: string;
  title: string | null;
  provider_reference: string | null;
  provider_key: string | null;
  scheduled_start_utc: string | null;
  total_amount_minor: number | null;
  currency: string | null;
  created_at: string;
}

export interface Fault {
  provider_key: string;
  mode: string;
  remaining: number;
}

// ---- endpoints -----------------------------------------------------------
export const api = {
  systemInfo: () => call<SystemInfo>("GET", "/system/info"),
  login: (display_name: string, timezone: string) =>
    call<{ token: string; user: { id: string; display_name: string; timezone: string } }>("POST", "/dev/login", {
      display_name,
      timezone,
    }),
  newConversation: () => call<{ conversation_id: string }>("POST", "/conversations"),
  messages: (cid: string, afterSeq: number) =>
    call<{ messages: Message[]; processing: boolean }>("GET", `/conversations/${cid}/messages?after_seq=${afterSeq}`),
  send: (cid: string, text: string) =>
    call<{ run_id: string }>("POST", `/conversations/${cid}/messages`, { client_message_id: newId(), text }),
  select: (cid: string, booking_id: string, option_set_id: string, option_id: string) =>
    call<{ run_id: string }>("POST", `/conversations/${cid}/selections`, { booking_id, option_set_id, option_id }),
  approve: (confirmationId: string, details_hash: string, idempotencyKey: string) =>
    call<{ run_id: string }>("POST", `/confirmations/${confirmationId}/approve`, { details_hash }, {
      "Idempotency-Key": idempotencyKey,
    }),
  reject: (confirmationId: string) => call<{ run_id: string }>("POST", `/confirmations/${confirmationId}/reject`),
  bookings: () => call<{ bookings: Booking[] }>("GET", "/bookings"),
  action: (bookingId: string, conversation_id: string, action: string) =>
    call<{ run_id: string }>("POST", `/bookings/${bookingId}/actions`, { conversation_id, action, fields: {} }),
  faults: () => call<{ faults: Fault[]; modes: string[]; providers: string[] }>("GET", "/dev/faults"),
  setFault: (provider_key: string, mode: string) => call("POST", "/dev/faults", { provider_key, mode, count: 1 }),
  clearFaults: () => call("DELETE", "/dev/faults"),
};
